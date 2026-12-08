import 'package:call_log/call_log.dart';
import 'package:flutter/services.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'api.dart';
import 'call_privacy.dart';
import 'helpers.dart';
import 'session.dart';

/// One call from the phone's log, as the lead screen needs it after the rep comes back from the call.
class LastCall {
  LastCall({required this.outgoing, required this.seconds, required this.at});
  final bool outgoing;
  final int seconds;
  final DateTime at;
  bool get answered => seconds > 0;
}

class DayStats {
  int outgoing = 0, incoming = 0, missed = 0, answered = 0, noAnswer = 0;
  int talkSeconds = 0;
  /// Talk on the calls the client placed and the rep picked up.
  int incomingTalkSeconds = 0;
  /// The first call of the day starting, and the last one ending.
  DateTime? workStartAt, workEndAt;
  /// Time actually spent working: runs of calls less than 15 minutes apart, so one stray call hours later adds nothing.
  int activeWorkSeconds = 0;
  /// How long answered outgoing calls rang before the client picked up, over the calls it could be measured on.
  int ringSecondsTotal = 0, ringSamples = 0;
  int get total => outgoing + incoming + missed;
  int? get ringAverage => ringSamples == 0 ? null : (ringSecondsTotal / ringSamples).round();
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

  /// The phone's calls from [from] on, never from before the rep joined this company (Session.callsFloor): what the
  /// phone dialled for another account or company stays out of every screen, count and upload.
  static Future<List<CallLogEntry>> since(DateTime from, {bool onlyWorkLine = true}) async {
    if (!await hasPermission()) return [];
    final floor = Session.callsFloor;
    final start = floor != null && from.isBefore(floor) ? floor : from;
    final line = Session.workLine;
    // Only the work SIM counts: the Call Center's personal line never reaches a count, a report or the company.
    if (onlyWorkLine && line == null) return [];
    final rows = await _query(start.millisecondsSinceEpoch, line: onlyWorkLine ? line : null);
    return rows.where((e) => !onlyWorkLine || e.phoneAccountId == line).toList();
  }

  static const _native = MethodChannel('motfried/calls');

  /// The log read by the app's own Android code, off the main thread (CallLogReader.kt). The call_log plugin reads it on
  /// Android's main thread: a few of those at once, back from a call, froze the app until Android closed it.
  static Future<List<CallLogEntry>> _query(int from, {String? line}) async {
    try {
      final rows = await _native.invokeListMethod<dynamic>('callLog', {'from': from, if (line != null) 'line': line}) ?? const [];
      return [for (final m in rows) CallLogEntry.fromMap(m as Map)];
    } on MissingPluginException {
      // an older Android side without the method
      return (await CallLog.query(dateFrom: from)).where((e) => line == null || e.phoneAccountId == line).toList();
    }
  }

  /// The phone's SIMs (id and name), for choosing the work line even before any call was made on it.
  static Future<List<(String, String)>> sims() async {
    try {
      final list = await const MethodChannel('motfried/calls').invokeMethod<List<dynamic>>('sims') ?? const [];
      return [for (final m in list.whereType<Map>()) ('${m['id']}', '${m['label']}')];
    } catch (_) {
      return const [];
    }
  }

  /// The SIM lines seen in the log, with how many calls each placed in the last 30 days.
  static Future<Map<String, int>> lines() async {
    if (!await hasPermission()) return {};
    final rows = await _query(DateTime.now().subtract(const Duration(days: 30)).millisecondsSinceEpoch);
    final out = <String, int>{};
    for (final e in rows) {
      final id = e.phoneAccountId;
      if (id == null || id.isEmpty) continue;
      out[id] = (out[id] ?? 0) + 1;
    }
    return out;
  }

  static const _sessionGap = Duration(minutes: 15);

  static DayStats statsFor(List<CallLogEntry> rows, {List<int> callEnds = const []}) {
    final s = DayStats();
    final sorted = [...rows]..sort((a, b) => (a.timestamp ?? 0).compareTo(b.timestamp ?? 0));
    if (sorted.isNotEmpty) {
      s.workStartAt = DateTime.fromMillisecondsSinceEpoch(sorted.first.timestamp ?? 0);
      var end = 0;
      for (final e in sorted) {
        final ends = (e.timestamp ?? 0) + (e.duration ?? 0) * 1000;
        if (ends > end) end = ends;
      }
      s.workEndAt = DateTime.fromMillisecondsSinceEpoch(end);
      var start = sorted.first.timestamp ?? 0, last = start;
      for (final e in sorted.skip(1)) {
        final t = e.timestamp ?? 0;
        if (t - last > _sessionGap.inMilliseconds) {
          s.activeWorkSeconds += (last - start) ~/ 1000;
          start = t;
        }
        last = t;
      }
      s.activeWorkSeconds += (last - start) ~/ 1000;
    }
    for (final e in rows) {
      // The ring: from the dial (the log's start) to the moment the call ended, less the time connected. The end comes
      // from the phone going idle (CallEndReceiver), so a call the app did not see end is simply not counted.
      if (direction(e.callType) == 'outbound' && (e.duration ?? 0) > 0 && callEnds.isNotEmpty) {
        final t = e.timestamp ?? 0, connectedEnd = t + (e.duration ?? 0) * 1000;
        final end = callEnds.where((x) => x >= connectedEnd - 3000 && x <= connectedEnd + 180000).fold<int?>(null, (m, x) => m == null || x < m ? x : m);
        if (end != null) {
          final ring = ((end - t) ~/ 1000) - (e.duration ?? 0);
          if (ring > 0 && ring <= 120) {
            s.ringSecondsTotal += ring;
            s.ringSamples++;
          }
        }
      }
    }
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
        s.incomingTalkSeconds += dur;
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
  /// Why the server turned calls away on the last upload, in words the rep can act on (null when none were).
  static String? lastSkipNote;

  static String? _skipNote(List<dynamic> detail) {
    final counts = <String, int>{};
    for (final d in detail) {
      final r = d is Map ? '${d['reason']}' : '';
      // calls the server keeps out on purpose (another SIM, before joining, past retention) are not a problem
      if (['other_line', 'before_joined', 'retention', ''].contains(r)) continue;
      counts[r] = (counts[r] ?? 0) + 1;
    }
    if (counts.isEmpty) return null;
    final top = counts.entries.reduce((a, b) => a.value >= b.value ? a : b).key;
    return switch (top) {
      'future' => 'ساعة الهاتف متقدمة عن الوقت الحقيقي، لذلك رُفضت مكالمات. افتح إعدادات الهاتف ← التاريخ والوقت وفعّل «الوقت التلقائي»، ثم أعد الرفع.',
      'too_old' => 'توجد مكالمات أقدم من أسبوعين لا يقبلها الخادم؛ المكالمات الجديدة تُرفع عاديًا.',
      _ => 'رفض الخادم بعض المكالمات. أعد المحاولة، وإن تكرر ذلك فأبلغ الإدارة.',
    };
  }

  /// The latest call to [phone] since [since], from the phone's own log. Android writes the row when the call ends,
  /// so it looks again a few times over about five seconds before giving up.
  static Future<LastCall?> lastCallTo(String phone, DateTime since) async {
    if (!await hasPermission()) return null;
    final key = callKey(phone);
    if (key.isEmpty) return null;
    const waits = [0, 800, 1500, 2500];
    for (final w in waits) {
      if (w > 0) await Future.delayed(Duration(milliseconds: w));
      // every SIM: the call just placed is looked for whatever line it went out on
      // the work SIM only: a call to the lead from the personal line is not counted
      final rows = await DeviceCalls.since(since.subtract(const Duration(minutes: 1)));
      final mine = rows.where((e) => callKey(e.number) == key).toList()
        ..sort((a, b) => (b.timestamp ?? 0).compareTo(a.timestamp ?? 0));
      if (mine.isNotEmpty) {
        final e = mine.first;
        return LastCall(
          outgoing: direction(e.callType) == 'outbound',
          seconds: e.duration ?? 0,
          at: DateTime.fromMillisecondsSinceEpoch(e.timestamp ?? 0),
        );
      }
    }
    return null;
  }

  /// The server keeps calls up to 14 days old; the phone never reaches back further than this.
  static const _maxBack = Duration(days: 13);
  /// Overlap with the previous upload: a call is written to the log when it ends, stamped with its start time.
  static const _overlap = Duration(hours: 6);

  /// Uploads the work line's calls since the last successful upload (the first time: the last two days). The server
  /// keeps one row per call and drops duplicates, so the overlap is harmless. Calls on any other SIM never leave the
  /// phone, and neither do the names saved in the phone's contacts.
  /// Returns how many rows the server stored, or -1 when there was nothing to send / no permission.
  static Future<int> sync() async {
    if (!await hasPermission()) return -1;
    final startedAt = DateTime.now();
    final saved = Session.callSyncFrom;
    var from = saved == null
        ? startedAt.subtract(const Duration(days: 2))
        : DateTime.fromMillisecondsSinceEpoch(saved).subtract(_overlap);
    final floor = startedAt.subtract(_maxBack);
    if (from.isBefore(floor)) from = floor;
    // calls the rep marked private never leave the phone
    final privateNumbers = await CallPrivacy.numbers();
    final privateCalls = await CallPrivacy.calls();
    final rows = (await since(from))
        .where((e) => !privateCalls.contains(e.timestamp) && !privateNumbers.contains(CallPrivacy.key(e.number)))
        .toList();
    if (rows.isEmpty) {
      await Session.setCallSyncFrom(startedAt.millisecondsSinceEpoch);
      lastSyncAt = DateTime.now();
      lastSyncSent = 0;
      lastSyncError = null;
      return 0;
    }
    var stored = 0;
    final skipped = <dynamic>[];
    try {
    for (var i = 0; i < rows.length; i += 100) {
      final chunk = rows.skip(i).take(100).toList();
      final res = await Api.post('/call-log/sync', {
        if (Session.workLine != null) 'workLine': Session.workLine,
        'entries': [
          for (final e in chunk)
            {
              'deviceCallId': e.timestamp ?? 0,
              'phoneNumber': e.number ?? '',
              'direction': direction(e.callType),
              'durationSeconds': e.duration ?? 0,
              'occurredAt': e.timestamp ?? 0,
              'phoneAccountId': e.phoneAccountId,
            }
        ],
      });
      stored += (res['synced'] is num) ? (res['synced'] as num).toInt() : 0;
      skipped.addAll((res['skippedDetail'] as List?) ?? const []);
    }
    } catch (e) {
      lastSyncError = e is ApiException ? e.message : 'لا يوجد اتصال بالإنترنت أو الخادم لا يستجيب';
      rethrow;
    }
    await Session.setCallSyncFrom(startedAt.millisecondsSinceEpoch);
    lastSyncAt = DateTime.now();
    lastSyncSent = rows.length;
    lastSyncError = null;
    lastSkipNote = _skipNote(skipped);
    return stored;
  }

  /// When the phone went idle after each recent call, written by CallEndReceiver (Android) into the app's preferences.
  static Future<List<int>> callEnds() async {
    final p = await SharedPreferences.getInstance();
    await p.reload();
    return (p.getString('call_ends_csv') ?? '').split(',').map((x) => int.tryParse(x.trim())).whereType<int>().toList();
  }

  /// Today's figures from the work line, with the work hours and the ring.
  static Future<DayStats> today() async => statsFor(await since(startOfToday()), callEnds: await callEnds());

  /// Sends today's own count so the daily target is judged on it.
  static Future<void> pushDailyStats() async {
    if (!await hasPermission()) return;
    final s = await today();
    final d = DateTime.now();
    final date = '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
    await Api.post('/daily-stats', {
      'date': date,
      'answeredCount': s.answered,
      'noAnswerCount': s.noAnswer,
      'talkSeconds': s.talkSeconds,
      'activeWorkSeconds': s.activeWorkSeconds,
      'incomingCount': s.incoming,
      'outgoingCount': s.outgoing,
      'missedCount': s.missed,
      'incomingTalkSeconds': s.incomingTalkSeconds,
      if (s.ringSamples > 0) 'ringSecondsTotal': s.ringSecondsTotal,
      if (s.ringSamples > 0) 'ringSampleCount': s.ringSamples,
      if (s.workStartAt != null) 'workStartAt': s.workStartAt!.toUtc().toIso8601String(),
      if (s.workEndAt != null) 'workEndAt': s.workEndAt!.toUtc().toIso8601String(),
    });
  }
}
