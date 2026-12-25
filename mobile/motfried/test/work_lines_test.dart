import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:motfried/core/api.dart';
import 'package:motfried/core/call_privacy.dart';
import 'package:motfried/core/device_calls.dart';
import 'package:motfried/core/session.dart';
import 'package:motfried/screens/work_line_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// The app reads only the lines the rep allowed: one SIM, or both.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  final asked = <Map>[];
  final sent = <Map<String, dynamic>>[];

  setUp(() async {
    asked.clear();
    sent.clear();
    SharedPreferences.setMockInitialValues({});
    await Session.init();
    CallPrivacy.reset();
    messenger.setMockMethodCallHandler(const MethodChannel('flutter.baseflow.com/permissions/methods'), (_) async => 1);
    messenger.setMockMethodCallHandler(const MethodChannel('motfried/calls'), (call) async {
      if (call.method == 'sims') return [{'id': 'work', 'label': 'WE'}, {'id': 'home', 'label': 'Vodafone'}];
      if (call.method == 'callLines') return {'work': 40, 'home': 9};
      asked.add(call.arguments as Map);
      final at = DateTime.now().millisecondsSinceEpoch - 60000;
      // a native side that filtered nothing: the app still drops the other line
      return [
        {'number': '01011112222', 'callType': 1, 'timestamp': at, 'duration': 30, 'phoneAccountId': 'work'},
        {'number': '01200000000', 'callType': 1, 'timestamp': at + 1, 'duration': 30, 'phoneAccountId': 'home'},
      ];
    });
    Api.client = MockClient((req) async {
      sent.add(Map<String, dynamic>.from(jsonDecode(req.body) as Map));
      return http.Response('{"synced":1}', 200);
    });
  });

  List<String> numbers() => [for (final e in sent.single['entries'] as List) '${e['phoneNumber']}'];

  test('no line chosen: nothing is read or sent', () async {
    expect(await DeviceCalls.since(DateTime(2020)), isEmpty);
    await DeviceCalls.sync();
    expect(asked, isEmpty);
    expect(sent, isEmpty);
  });

  test('one line: only its calls are asked for and sent', () async {
    await Session.setWorkLines(['work']);
    await DeviceCalls.sync();
    expect(asked.single['lines'], ['work']);
    expect(numbers(), ['01011112222']);
    expect(sent.single['workLine'], 'work');
    expect(Session.dialLine, 'work');
  });

  test('both lines: the calls of both, and no single line named to the server', () async {
    await Session.setWorkLines(['work', 'home']);
    await DeviceCalls.sync();
    expect(asked.single['lines'], ['work', 'home']);
    expect(numbers(), ['01011112222', '01200000000']);
    expect(sent.single.containsKey('workLine'), isFalse);
    expect(Session.dialLine, isNull);
  });

  test('a line chosen before this version is still the choice', () async {
    SharedPreferences.setMockInitialValues({'workLine': 'work', 'workLineChosen': true});
    await Session.init();
    expect(Session.workLineChosen, isTrue);
    expect(Session.workLines, ['work']);
  });

  testWidgets('the screen offers each line and both together', (t) async {
    t.view.physicalSize = const Size(1080, 3200);
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(
      home: Builder(builder: (c) => TextButton(onPressed: () => Navigator.push(c, MaterialPageRoute(builder: (_) => const WorkLineScreen(pop: true))), child: const Text('open'))),
    ));
    Future<void> choose(String option) async {
      await t.tap(find.text('open'));
      await t.pumpAndSettle();
      await t.tap(find.text(option));
      await t.pumpAndSettle();
      expect(find.text('محدد'), findsOneWidget);
      await t.tap(find.text('تأكيد الاختيار'));
      await t.pumpAndSettle();
    }

    await choose('الخطان معًا');
    expect(Session.workLines, ['work', 'home']);
    await choose('WE');
    expect(Session.workLines, ['work']);
  });
}
