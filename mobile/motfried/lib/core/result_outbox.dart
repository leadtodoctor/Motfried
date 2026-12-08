import 'dart:convert';
import 'dart:math';

import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';
import 'device_calls.dart';

/// A call result saved while the phone had no internet, waiting to be sent.
class QueuedResult {
  QueuedResult(this.raw);
  final Map<String, dynamic> raw;
  String get id => '${raw['id']}';
  Map<String, dynamic> get body => Map<String, dynamic>.from(raw['body'] as Map);
  String get leadName => '${raw['leadName'] ?? ''}';
  int get leadId => (body['leadId'] as num?)?.toInt() ?? 0;
  DateTime get savedAt => DateTime.fromMillisecondsSinceEpoch((raw['savedAt'] as num?)?.toInt() ?? 0);
  /// Set when the server refused it (it then stays in the list, for the rep to record again by hand).
  String? get error => raw['error'] as String?;
}

/// Results recorded with no internet go here and are sent, in order, as soon as the server answers again. Each
/// carries the app's own request id, so a result whose reply got lost is stored once on the server. A result the
/// server refuses (the lead moved on, the call is too old to count) is kept with the reason, never silently dropped.
class ResultOutbox {
  static const _key = 'resultOutbox';
  static bool _flushing = false;
  /// Every change to the stored list runs one after another, so a result added while [flush] runs is never written over.
  static Future<void> _tail = Future.value();
  static Future<T> _locked<T>(Future<T> Function() f) {
    final run = _tail.then((_) => f());
    _tail = run.then((_) {}, onError: (_) {});
    return run;
  }

  /// A refusal worth trying again later rather than showing the rep: the server busy, restarting or briefly down.
  static bool passing(int status) => status == 0 || status == 408 || status == 425 || status == 429 || status >= 500;

  /// A fresh id for one submission (letters and digits, as the server expects).
  static String newRequestId() {
    final r = Random.secure();
    return List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
  }

  static Future<List<QueuedResult>> all() async {
    final p = await SharedPreferences.getInstance();
    final s = p.getString(_key);
    if (s == null) return [];
    try {
      return [for (final e in jsonDecode(s) as List) QueuedResult(Map<String, dynamic>.from(e as Map))];
    } catch (_) {
      return [];
    }
  }

  static Future<void> _save(List<QueuedResult> items) async {
    final p = await SharedPreferences.getInstance();
    await p.setString(_key, jsonEncode([for (final i in items) i.raw]));
  }

  static Future<int> pendingCount() async => (await all()).where((i) => i.error == null).length;
  static Future<int> failedCount() async => (await all()).where((i) => i.error != null).length;

  /// Keeps a result to send later. [body] already carries its `clientRequestId`.
  static Future<void> add(Map<String, dynamic> body, {required String leadName}) => _locked(() async {
        final items = await all();
        items.removeWhere((i) => i.id == '${body['clientRequestId']}');
        items.add(QueuedResult({'id': body['clientRequestId'], 'body': body, 'leadName': leadName, 'savedAt': DateTime.now().millisecondsSinceEpoch}));
        await _save(items);
      });

  static Future<void> dismiss(String id) => _locked(() async {
        final items = await all();
        items.removeWhere((i) => i.id == id);
        await _save(items);
      });

  static Future<void> _markRefused(String id, String reason) => _locked(() async {
        final items = await all();
        for (final r in items) {
          if (r.id == id) r.raw['error'] = reason;
        }
        await _save(items);
      });

  /// Sends what is waiting. Stops at the first network failure (the rest wait for the next try).
  /// Returns how many were stored on the server.
  static Future<int> flush() async {
    if (_flushing || Api.token == null) return 0;
    _flushing = true;
    var sent = 0;
    try {
      final items = await all();
      if (!items.any((i) => i.error == null)) return 0;
      // the server checks each result against the synced call log, so the log goes first
      try {
        await DeviceCalls.sync();
      } catch (_) {}
      for (final item in items.where((i) => i.error == null).toList()) {
        try {
          await Api.post('/call-results', item.body);
          sent++;
          await dismiss(item.id);
        } on ApiException catch (e) {
          // offline, or the server busy or restarting: everything waits for the next try
          if (passing(e.status)) break;
          await _markRefused(item.id, e.message);
        } catch (_) {
          break; // the session ended or the subscription stopped: the results wait
        }
      }
    } finally {
      _flushing = false;
    }
    return sent;
  }
}
