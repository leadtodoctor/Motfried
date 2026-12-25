import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:motfried/core/api.dart';
import 'package:motfried/core/call_privacy.dart';
import 'package:motfried/core/recording_queue.dart';
import 'package:motfried/core/result_outbox.dart';
import 'package:motfried/core/session.dart';
import 'package:shared_preferences/shared_preferences.dart';

Map<String, dynamic> _result(String id) => {'leadId': 7, 'outcome': 'no_answer', 'clientRequestId': id};

Future<void> _signIn(String owner) async {
  await Session.claimFor(owner);
  await Session.save(token: 'tok-$owner', name: 'Rep');
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    await Session.init();
    RecordingQueue.reset();
    CallPrivacy.reset();
  });

  group('signing out', () {
    test('keeps the results and recordings not yet sent, and the private lists', () async {
      await _signIn('1:c');
      await ResultOutbox.add(_result('a1'), leadName: 'Lead');
      final p = await SharedPreferences.getInstance();
      await p.setString('recording_queue_v1', '[]');
      await p.setStringList('private_numbers_v1', ['123456789']);
      await p.setString('private_numbers_csv', '123456789');
      await p.setString('workLine', 'sim-1');
      await p.setString('name', 'Rep');

      await Session.clear();

      expect(Api.token, isNull);
      expect(Session.signedIn, isFalse);
      expect(await ResultOutbox.pendingCount(), 1);
      expect(p.getString('recording_queue_v1'), '[]');
      expect(p.getStringList('private_numbers_v1'), ['123456789']);
      expect(p.getString('private_numbers_csv'), '123456789');
      expect(p.getString('workLine'), 'sim-1');
      expect(p.getString('name'), isNull);
    });

    test('the same account signing in again finds its unsent work', () async {
      await _signIn('1:c');
      await ResultOutbox.add(_result('a1'), leadName: 'Lead');
      await Session.clear();
      await _signIn('1:c');
      expect(await ResultOutbox.pendingCount(), 1);
    });

    test('another account signing in on the phone never inherits it', () async {
      await _signIn('1:c');
      await ResultOutbox.add(_result('a1'), leadName: 'Lead');
      final p = await SharedPreferences.getInstance();
      await p.setStringList('private_numbers_v1', ['123456789']);
      await Session.setWorkLines(['sim-1']);
      await Session.clear();
      await _signIn('2:c');
      // the lines are the other rep's choice: this one is asked for their own
      expect(Session.workLineChosen, isFalse);
      expect(await ResultOutbox.pendingCount(), 0);
      expect(p.getStringList('private_numbers_v1'), isNull);
      expect(await CallPrivacy.numbers(), isEmpty);
    });
  });

  group('expired session', () {
    test('only the first 401 of a session signs the rep out', () async {
      await _signIn('1:c');
      var expired = 0;
      Api.onExpired = () => expired++;
      Api.client = MockClient((_) async => http.Response('{}', 401));
      final calls = await Future.wait([
        for (var i = 0; i < 4; i++) Api.get('/leads').then<Object?>((_) => null, onError: (Object e) => e),
      ]);
      expect(calls, everyElement(isA<SessionExpired>()));
      expect(expired, 1);
      expect(Api.token, isNull);
    });
  });

  group('the offline results', () {
    test('a server that is busy or restarting leaves them waiting', () async {
      await _signIn('1:c');
      await ResultOutbox.add(_result('a1'), leadName: 'Lead');
      for (final code in [500, 502, 503, 429, 408]) {
        Api.client = MockClient((_) async => http.Response('{}', code));
        expect(await ResultOutbox.flush(), 0);
        expect(await ResultOutbox.pendingCount(), 1, reason: 'status $code');
        expect(await ResultOutbox.failedCount(), 0, reason: 'status $code');
      }
    });

    test('a real refusal is kept with its reason', () async {
      await _signIn('1:c');
      await ResultOutbox.add(_result('a1'), leadName: 'Lead');
      Api.client = MockClient((_) async => http.Response(jsonEncode({'message': 'too old'}), 422));
      await ResultOutbox.flush();
      expect(await ResultOutbox.failedCount(), 1);
      expect((await ResultOutbox.all()).single.error, 'too old');
    });

    test('a result added while sending is not written over', () async {
      await _signIn('1:c');
      await ResultOutbox.add(_result('a1'), leadName: 'Lead');
      Api.client = MockClient((req) async {
        // the rep records another result offline while the first is on its way
        await ResultOutbox.add(_result('b2'), leadName: 'Other');
        return http.Response('{}', 200);
      });
      expect(await ResultOutbox.flush(), 1);
      final left = await ResultOutbox.all();
      expect(left.map((i) => i.id), ['b2']);
    });

    test('nothing is sent while signed out', () async {
      await _signIn('1:c');
      await ResultOutbox.add(_result('a1'), leadName: 'Lead');
      await Session.clear();
      var sent = 0;
      Api.client = MockClient((_) async {
        sent++;
        return http.Response('{}', 200);
      });
      expect(await ResultOutbox.flush(), 0);
      expect(sent, 0);
    });
  });

  group('the recording queue', () {
    RecordingTask task() => RecordingTask(
          localId: 'r1', leadId: 7, deviceCallId: 1000, phone: '01012345678', direction: 'outbound', durationSec: 30,
          occurredAt: 1000, uri: 'content://media/1', name: 'call.m4a', mime: 'audio/mp4', ext: 'm4a', size: 5000, discoveredAt: 0,
        );

    test('one task is never sent twice at once', () async {
      await _signIn('1:c');
      final t = await RecordingQueue.add(task());
      var presigns = 0;
      Api.client = MockClient((req) async {
        if (req.url.path.endsWith('/recordings/presign')) presigns++;
        await Future<void>.delayed(const Duration(milliseconds: 20));
        return http.Response(jsonEncode({'duplicate': true, 'id': 5}), 200);
      });
      // no native side in tests: the file reads as missing unless stat answers, so mock it as readable
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
        const MethodChannel('motfried/recordings'),
        (call) async => call.method == 'stat' ? <String, dynamic>{'uri': t.uri} : null,
      );
      final both = await Future.wait([RecordingQueue.send(t), RecordingQueue.send(t)]);
      expect(presigns, 1);
      expect(both.where((ok) => ok).length, 1);
      expect(t.status, UploadStatus.uploaded);
    });

    test('an expired session stops the run and the task waits', () async {
      await _signIn('1:c');
      final t = await RecordingQueue.add(task());
      Api.onExpired = () {};
      Api.client = MockClient((_) async => http.Response('{}', 401));
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
        const MethodChannel('motfried/recordings'),
        (call) async => call.method == 'stat' ? <String, dynamic>{'uri': t.uri} : null,
      );
      expect(await RecordingQueue.send(t), isFalse);
      expect(t.status, UploadStatus.pendingUpload);
      expect(t.retries, 0);
    });
  });
}
