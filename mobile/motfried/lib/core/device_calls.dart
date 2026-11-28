import 'package:call_log/call_log.dart';
import 'package:permission_handler/permission_handler.dart';
import 'api.dart';
import 'call_privacy.dart';
import 'session.dart';

class DayStats {
  int outgoing = 0, incoming = 0, missed = 0, answered = 0, noAnswer = 0;
  int talkSeconds = 0;
  int get total => outgoing + incoming + missed;
}

/// The phone's own call log: the source of the daily report and of the "real call" evidence the server asks for.
class DeviceCalls {
  static Future<bool> hasPermission() async => (await Permission.phone.status).isGranted;
  static Future<bool> request() async => (await Permission.phone.request()).isGranted;

  static String direction(CallType? t) => switch (t) {
        CallType.outgoing || CallType.wifiOutgoing => 'outbound',
        CallType.incoming || CallType.wifiIncoming => 'inbound',
        _ => 'missed',
      };

  static Future<List<CallLogEntry>> since(DateTime from, {bool onlyWorkLine = true}) async {
    if (!await hasPermission()) return [];
    final rows = await CallLog.query(dateFrom: from.millisecondsSinceEpoch);
    final line = Session.workLine;
    return rows.where((e) => !onlyWorkLine || line == null || e.phoneAccountId == line).toList();
  }

  /// The SIM lines seen in the log, with how many calls each placed in the last 30 days.
  static Future<Map<String, int>> lines() async {
    if (!await hasPermission()) return {};
    final rows = await CallLog.query(dateFrom: DateTime.now().subtract(const Duration(days: 30)).millisecondsSinceEpoch);
    final out = <String, int>{};
    for (final e in rows) {
      final id = e.phoneAccountId;
      if (id == null || id.isEmpty) continue;
      out[id] = (out[id] ?? 0) + 1;
    }
    return out;
  }

  static DayStats statsFor(List<CallLogEntry> rows) {
    final s = DayStats();
    for (final e in rows) {
      final d = direction(e.callType);
      final dur = e.duration ?? 0;
      if (d == 'outbound') {
        s.outgoing++;
        if (dur > 0) {
          s.answered++;
          s.talkSeconds += dur;
        } else {
          s.noAnswer++;
        }
      } else if (d == 'inbound') {
        s.incoming++;
        s.talkSeconds += dur;
      } else {
        s.missed++;
      }
    }
    return s;
  }

  static DateTime startOfToday() {
    final n = DateTime.now();
    return DateTime(n.year, n.month, n.day);
  }

  /// When the log last reached the server, how many calls it carried, and the error if it did not.
  static DateTime? lastSyncAt;
  static int lastSyncSent = 0;
  static String? lastSyncError;

  /// Uploads the last two days of the log (the server keeps one row per call and drops duplicates).
  /// Returns how many rows the server stored, or -1 when there was nothing to send / no permission.
  static Future<int> sync() async {
    if (!await hasPermission()) return -1;
    // calls the rep marked private never leave the phone
    final privateNumbers = await CallPrivacy.numbers();
    final privateCalls = await CallPrivacy.calls();
    final rows = (await since(DateTime.now().subtract(const Duration(days: 2)), onlyWorkLine: false))
        .where((e) => !privateCalls.contains(e.timestamp) && !privateNumbers.contains(CallPrivacy.key(e.number)))
        .toList();
    if (rows.isEmpty) {
      lastSyncAt = DateTime.now();
      lastSyncSent = 0;
      lastSyncError = null;
      return 0;
    }
    var stored = 0;
    try {
    for (var i = 0; i < rows.length; i += 100) {
      final chunk = rows.skip(i).take(100).toList();
      final res = await Api.post('/call-log/sync', {
        'entries': [
          for (final e in chunk)
            {
              'deviceCallId': e.timestamp ?? 0,
              'phoneNumber': e.number ?? '',
              'direction': direction(e.callType),
              'durationSeconds': e.duration ?? 0,
              'occurredAt': e.timestamp ?? 0,
              'cachedName': e.name,
              'phoneAccountId': e.phoneAccountId,
            }
        ],
      });
      stored += (res['synced'] is num) ? (res['synced'] as num).toInt() : 0;
    }
    } catch (e) {
      lastSyncError = e is ApiException ? e.message : 'لا يوجد اتصال بالإنترنت أو الخادم لا يستجيب';
      rethrow;
    }
    lastSyncAt = DateTime.now();
    lastSyncSent = rows.length;
    lastSyncError = null;
    return stored;
  }

  /// Sends today's own count so the daily target is judged on it.
  static Future<void> pushDailyStats() async {
    if (!await hasPermission()) return;
    final rows = await since(startOfToday());
    final s = statsFor(rows);
    final now = DateTime.now().toUtc();
    final d = DateTime.now();
    final date = '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
    await Api.post('/daily-stats', {
      'date': date,
      'answeredCount': s.answered,
      'noAnswerCount': s.noAnswer,
      'talkSeconds': s.talkSeconds,
      'activeWorkSeconds': 0,
      'incomingCount': s.incoming,
      'outgoingCount': s.outgoing,
      'missedCount': s.missed,
      'incomingTalkSeconds': 0,
      'workEndAt': now.toIso8601String(),
    });
  }
}
