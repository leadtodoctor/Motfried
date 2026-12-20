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
  /// The first call of the day starting, and the last one ending (its ring and its talk included).
  DateTime? workStartAt, workEndAt;
  /// Time actually spent working: every call from its dial (or its first ring) to its end, plus the pauses between the end
  /// of one call and the start of the next when they are 15 minutes or less. A single call counts its whole ring and talk.
  int activeWorkSeconds = 0;
  /// Time on the line (ring + talk) with overlapping calls counted once, and the ring alone over every call it was measured on.
  int lineSeconds = 0, ringAllSeconds = 0;
  /// Ring + talk per direction: calls the rep placed, and calls that came in (missed ones included).
  int outgoingLineSeconds = 0, incomingLineSeconds = 0;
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

  /// A pause between the end of one call and the start of the next longer than this ends a work stretch.
  static const sessionGap = Duration(minutes: 15);
  /// The longest ring believed: an end heard later than this after the connected time belongs to another call.
  static const maxRing = Duration(minutes: 5);

  /// When each call really ended, ring included, as epoch ms (same order as [sorted]). The call log has the start (the
  /// dial, or the first ring of an incoming call) and the seconds connected, not the end: the end is the moment the phone
  /// went idle (CallEndReceiver), each one given to a single call. A call with no end heard (an app too old to record it,
  /// the phone restarted) ends at start + talk: its ring is then unknown and counts as 0.
  static List<int> callEndsFor(List<CallLogEntry> sorted, List<int> callEnds) {
    final ends = [...callEnds]..sort();
    final used = <int>{};
    final out = <int>[];
    for (var i = 0; i < sorted.length; i++) {
      final t = sorted[i].timestamp ?? 0, connectedEnd = t + (sorted[i].duration ?? 0) * 1000;
      final next = i + 1 < sorted.length ? sorted[i + 1].timestamp ?? 0 : null;
      int? end;
      for (var k = 0; k < ends.length; k++) {
        final x = ends[k];
        if (used.contains(k) || x < t || x < connectedEnd - 3000) continue;
        if (x > connectedEnd + maxRing.inMilliseconds) break;
        // an end after the next call started belongs to that one (or to both, on call waiting: the next one takes it)
        if (next != null && x > next + 3000) break;
        end = x;
        used.add(k);
        break;
      }
      out.add(end != null && end > connectedEnd ? end : connectedEnd);
    }
    return out;
  }

  /// [leads]: when given, only calls with these numbers (callKey) count. The ends are still matched over every call, so
  /// the end of a call with someone else never lengthens a lead's call.
  static DayStats statsFor(List<CallLogEntry> rows, {List<int> callEnds = const [], Set<String>? leads}) {
    final s = DayStats();
    var sorted = [...rows]..sort((a, b) => (a.timestamp ?? 0).compareTo(b.timestamp ?? 0));
    var ends = callEndsFor(sorted, callEnds);
    if (leads != null) {
      final keep = [for (var i = 0; i < sorted.length; i++) if (leads.contains(callKey(sorted[i].number))) i];
      sorted = [for (final i in keep) sorted[i]];
      ends = [for (final i in keep) ends[i]];
    }
    if (sorted.isNotEmpty) {
      s.workStartAt = DateTime.fromMillisecondsSinceEpoch(sorted.first.timestamp ?? 0);
      s.workEndAt = DateTime.fromMillisecondsSinceEpoch(ends.reduce((a, b) => a > b ? a : b));
      // Work stretches: calls joined while the next one starts 15 minutes or less after the latest end so far.
      // On-line time: the same calls with no pause allowed, so overlapping calls count once.
      var stretchStart = sorted.first.timestamp ?? 0, stretchEnd = ends.first;
      var lineStart = stretchStart, lineEnd = stretchEnd;
      for (var i = 1; i < sorted.length; i++) {
        final t = sorted[i].timestamp ?? 0, e = ends[i];
        if (t - stretchEnd > sessionGap.inMilliseconds) {
          s.activeWorkSeconds += (stretchEnd - stretchStart) ~/ 1000;
          stretchStart = t;
          stretchEnd = e;
        } else if (e > stretchEnd) {
          stretchEnd = e;
        }
        if (t > lineEnd) {
          s.lineSeconds += (lineEnd - lineStart) ~/ 1000;
          lineStart = t;
          lineEnd = e;
        } else if (e > lineEnd) {
          lineEnd = e;
        }
      }
      s.activeWorkSeconds += (stretchEnd - stretchStart) ~/ 1000;
      s.lineSeconds += (lineEnd - lineStart) ~/ 1000;
    }
    for (var i = 0; i < sorted.length; i++) {
      final e = sorted[i];
      final t = e.timestamp ?? 0, talk = e.duration ?? 0;
      final onLine = (ends[i] - t) ~/ 1000;
      final ring = onLine - talk > 0 ? onLine - talk : 0;
      s.ringAllSeconds += ring;
      if (direction(e.callType) == 'outbound') {
        s.outgoingLineSeconds += onLine;
      } else {
        s.incomingLineSeconds += onLine;
      }
      // The ring average: answered outgoing calls only, from the dial to the answer (what the manager compares reps on).
      if (direction(e.callType) == 'outbound' && talk > 0 && ring > 0 && ring <= 120) {
        s.ringSecondsTotal += ring;
        s.ringSamples++;
      }
    }
    for (final e in sorted) {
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
  /// Overlap with the previous upload when the phone cannot say whether a call was going on then (an older build of
  /// CallEndReceiver, no phone-state permission): a call is written to the log when it ends, stamped with its start time.
  static const _overlap = Duration(hours: 6);
  /// The overlap otherwise: a row is written a moment after the call ends, so a couple of minutes is enough.
  static const _shortOverlap = Duration(minutes: 2);

  /// Where the next upload must start reading, decided when this one starts ([now]): now, unless a call is going on or
  /// has just ended (its row may not be written yet), then that call's start (CallEndReceiver writes when the phone left
  /// idle). The next upload sends again only the two minutes before it. It used to send the last six hours again every
  /// time: a Call Center rep on 300 calls a day sent well over a hundred calls after every single call, from the app and
  /// the background both. Null when the phone has not said (an older build, no phone-state permission): six hours then.
  static Future<int?> _syncPoint(DateTime now) async {
    final p = await SharedPreferences.getInstance();
    // CallEndReceiver writes these from Android; the cache in Dart does not see them without a reload
    await p.reload();
    final state = p.getString('phoneState');
    final busySince = p.getInt('callBusySince');
    if (state == null || busySince == null) return null;
    final ms = now.millisecondsSinceEpoch;
    final justEnded = ms - (p.getInt('callIdleAt') ?? 0) < const Duration(minutes: 1).inMilliseconds;
    return (state != 'IDLE' || justEnded) && busySince < ms ? busySince : ms;
  }

  /// The upload running now, and the one asked for while it runs (every caller meanwhile shares that single next run,
  /// so a call that ended during the first one is still sent).
  static Future<int>? _syncing, _syncNext;

  /// Uploads the work line's calls since the last successful upload (the first time: the last two days). The server
  /// keeps one row per call and drops duplicates, so the overlap is harmless. Calls on any other SIM never leave the
  /// phone, and neither do the names saved in the phone's contacts.
  /// Returns how many rows the server stored, or -1 when there was nothing to send / no permission.
  static Future<int> sync() {
    final running = _syncing;
    if (running == null) {
      final run = _sync();
      _syncing = run;
      run.whenComplete(() {
        if (identical(_syncing, run)) _syncing = null;
      }).catchError((_) => 0);
      return run;
    }
    return _syncNext ??= running.then((_) => 0, onError: (_) => 0).then((_) {
      _syncNext = null;
      return sync();
    });
  }

  static Future<int> _sync() async {
    if (!await hasPermission()) return -1;
    final startedAt = DateTime.now();
    final point = await _syncPoint(startedAt);
    final savedPoint = Session.callSyncPoint, saved = Session.callSyncFrom;
    var from = savedPoint != null
        ? DateTime.fromMillisecondsSinceEpoch(savedPoint).subtract(_shortOverlap)
        : saved != null
            ? DateTime.fromMillisecondsSinceEpoch(saved).subtract(_overlap)
            : startedAt.subtract(const Duration(days: 2));
    final floor = startedAt.subtract(_maxBack);
    if (from.isBefore(floor)) from = floor;
    // calls the rep marked private never leave the phone
    final privateNumbers = await CallPrivacy.numbers();
    final privateCalls = await CallPrivacy.calls();
    final rows = (await since(from))
        .where((e) => !privateCalls.contains(e.timestamp) && !privateNumbers.contains(CallPrivacy.key(e.number)))
        .toList();
    if (rows.isEmpty) {
      await Session.setCallSyncFrom(startedAt.millisecondsSinceEpoch, point);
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
    await Session.setCallSyncFrom(startedAt.millisecondsSinceEpoch, point);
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

  /// Which numbers are leads of the company (callKey -> yes/no and when the server said so). A number can become a lead
  /// any time (a new client who rang the line is added), so a "no" is asked again after a few minutes.
  static final Map<String, (bool, DateTime)> _leadCache = {};
  static const _leadYes = Duration(minutes: 30), _leadNo = Duration(minutes: 3);

  /// The numbers among [numbers] (callKey) that belong to a lead of the company. Only calls with them count in the day's
  /// figures: a call with anyone else is no work for the company. [strict]: throws when the server cannot be asked
  /// (the day's report is then not sent rather than sent short); otherwise the last answers are used.
  static Future<Set<String>> leadNumbers(Iterable<String?> numbers, {bool strict = false}) async {
    final now = DateTime.now();
    // the number as the phone wrote it is what the server matches (the key is only its last nine digits)
    final byKey = <String, String>{};
    for (final n in numbers) {
      final k = callKey(n);
      if (k.isNotEmpty) byKey.putIfAbsent(k, () => n!);
    }
    final keys = byKey.keys.toSet();
    final ask = [
      for (final k in keys)
        if (_leadCache[k] == null || now.difference(_leadCache[k]!.$2) > (_leadCache[k]!.$1 ? _leadYes : _leadNo)) k
    ];
    for (var i = 0; i < ask.length; i += 500) {
      final part = ask.skip(i).take(500).toList();
      try {
        final res = await Api.post('/call-log/lead-numbers', {'numbers': [for (final k in part) byKey[k]]});
        final yes = {for (final n in (res['leads'] as List? ?? const [])) callKey('$n')};
        for (final k in part) _leadCache[k] = (yes.contains(k), now);
      } catch (_) {
        if (strict) rethrow;
        break;
      }
    }
    return {for (final k in keys) if (_leadCache[k]?.$1 == true) k};
  }

  /// Today's figures from the work line, calls with leads only, with the work hours and the ring.
  static Future<DayStats> today({bool strict = false}) async {
    final rows = await since(startOfToday());
    return statsFor(rows, callEnds: await callEnds(), leads: await leadNumbers(rows.map((e) => e.number), strict: strict));
  }

  /// One day's figures, calls with leads only (a call belongs to the day it started on).
  static Future<DayStats> dayOf(DateTime day, {bool strict = false}) async {
    final from = DateTime(day.year, day.month, day.day), to = DateTime(day.year, day.month, day.day + 1);
    final rows = (await since(from)).where((e) => (e.timestamp ?? 0) < to.millisecondsSinceEpoch).toList();
    return statsFor(rows, callEnds: await callEnds(), leads: await leadNumbers(rows.map((e) => e.number), strict: strict));
  }

  static bool _yesterdaySent = false;

  /// Sends yesterday's figures once per app run: calls made after the app was last opened yesterday would otherwise never
  /// reach that day (the server keeps the larger of each figure, so sending it again never lowers anything).
  static Future<void> pushYesterdayOnce() async {
    if (_yesterdaySent) return;
    _yesterdaySent = true;
    final n = DateTime.now();
    try {
      await pushDailyStats(day: DateTime(n.year, n.month, n.day - 1));
    } catch (_) {
      _yesterdaySent = false;
    }
  }

  /// Sends a day's own count (default today) so the daily target is judged on it.
  static Future<void> pushDailyStats({DateTime? day}) async {
    if (!await hasPermission()) return;
    final d = day ?? DateTime.now();
    // only calls with leads count; when the server cannot say which numbers are leads, nothing is sent
    final s = day == null ? await today(strict: true) : await dayOf(d, strict: true);
    if (day != null && s.total == 0) return;
    final date = '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
    await Api.post('/daily-stats', {
      'date': date,
      // the server takes a day's figures from the phone only when they count calls with leads alone
      'leadsOnly': true,
      'answeredCount': s.answered,
      'noAnswerCount': s.noAnswer,
      'talkSeconds': s.talkSeconds,
      'activeWorkSeconds': s.activeWorkSeconds,
      'lineSeconds': s.lineSeconds,
      'ringAllSeconds': s.ringAllSeconds,
      'outgoingLineSeconds': s.outgoingLineSeconds,
      'incomingLineSeconds': s.incomingLineSeconds,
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
