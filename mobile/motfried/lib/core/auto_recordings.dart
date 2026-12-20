import 'dart:io';

import 'api.dart';
import 'device_calls.dart';
import 'helpers.dart';
import 'recording_matcher.dart';
import 'recording_queue.dart';
import 'recording_uploader.dart';
import 'session.dart';

/// Finds and uploads the recordings of the rep's answered calls with leads, with nobody pressing anything.
///
/// Android lets only the phone's own dialer record calls, so the dialer's «record calls automatically» setting must be
/// on. Each run looks at the last two days of the call log: every answered call to a number of the rep's leads that has
/// no recording queued yet is matched against the audio files the dialer wrote around it, and a file that clearly
/// belongs to the call is queued and sent. A call with no file at all is counted, so the app can tell the rep the
/// dialer is not recording. Runs when the app opens or comes back, and after each call (RecordingSheet).
class AutoRecordings {
  /// Answered calls with leads, older than a few minutes, that have no recording on the phone (the last run).
  static int missing = 0;
  static DateTime? lastRun;
  static bool _running = false;

  static const _lookBack = Duration(days: 2);
  /// The dialer may still be writing the file right after the call: a short wait, then the upload (the home screen
  /// looks again 30 seconds after the rep comes back to the app).
  static const _settle = Duration(seconds: 20);

  static String _key(String phone) => callKey(phone);

  /// [_leadNumbers]' last answer and when: it fetched the whole list and 200 of the history after every call.
  static Map<String, int>? _leadsMap;
  static DateTime _leadsAt = DateTime.fromMillisecondsSinceEpoch(0);

  /// The lead ids for these call numbers (callKey): the last list while it is under ten minutes old and knows every number
  /// the server counts as a lead; fetched again otherwise.
  static Future<Map<String, int>> _leadsFor(Iterable<String?> numbers) async {
    final cached = _leadsMap;
    if (cached != null && DateTime.now().difference(_leadsAt) < const Duration(minutes: 10)) {
      final leads = await DeviceCalls.leadNumbers(numbers);
      if (leads.every(cached.containsKey)) return cached;
    }
    final fresh = await _leadNumbers();
    _leadsMap = fresh;
    _leadsAt = DateTime.now();
    return fresh;
  }

  /// Lead id by the last digits of each of its numbers: the leads in hand and today's called leads.
  static Future<Map<String, int>> _leadNumbers() async {
    final out = <String, int>{};
    void add(dynamic list) {
      for (final raw in (list as List?) ?? const []) {
        final l = Map<String, dynamic>.from(raw as Map);
        final id = (l['id'] as num?)?.toInt();
        if (id == null) continue;
        for (final p in [l['phone'], l['whatsappPhone'], l['altPhone']]) {
          final k = _key('${p ?? ''}');
          if (k.length >= 7) out[k] = id;
        }
      }
    }
    final r = await Future.wait([
      Api.get('/leads').catchError((_) => <String, dynamic>{}),
      Api.get('/leads/history?pageSize=200').catchError((_) => <String, dynamic>{}),
    ]);
    add(r[0]['leads']);
    add(r[1]['leads']);
    return out;
  }

  static Future<int> run() async {
    if (!Platform.isAndroid || _running || !Session.signedIn || !Session.recordingConsent) return 0;
    if (!await DeviceCalls.hasPermission() || !await DeviceRecordingCompatibility.audioAllowed()) return 0;
    _running = true;
    var sent = 0;
    try {
      final now = DateTime.now();
      // the work SIM only: nothing from the personal line is uploaded
      final tasks = await RecordingQueue.tasks();
      final queued = {for (final t in tasks) t.deviceCallId};
      final calls = (await DeviceCalls.since(now.subtract(_lookBack)))
          .where((e) => (e.duration ?? 0) > 0 && (e.timestamp ?? 0) > 0)
          .where((e) => DeviceCalls.direction(e.callType) != 'missed')
          // a call whose recording is already queued or sent needs nothing more
          .where((e) => !queued.contains(e.timestamp))
          .toList();
      if (calls.isEmpty) {
        missing = 0;
        return 0;
      }
      final leads = await _leadsFor(calls.map((e) => e.number));
      // calls that already have a recording queued or sent (by the call's start time and lead)
      final done = {for (final t in tasks) '${t.leadId}:${t.occurredAt ~/ 60000}'};
      var noFile = 0;
      // the phone's audio files are read once for the whole span (MediaStore and the dialers' folders), not once per call
      final earliest = calls.map((e) => e.timestamp!).reduce((a, b) => a < b ? a : b);
      final allFiles = await RecordingUploader.candidates(DateTime.fromMillisecondsSinceEpoch(earliest).subtract(const Duration(minutes: 2)), now.add(const Duration(minutes: 5)), limit: 500);
      final sentUris = await RecordingQueue.knownUris();
      for (final e in calls) {
        final leadId = leads[_key(e.number ?? '')];
        if (leadId == null) continue;
        final start = e.timestamp!;
        final dur = e.duration!;
        if (done.contains('$leadId:${start ~/ 60000}')) continue;
        final end = start + dur * 1000;
        if (now.millisecondsSinceEpoch - end < _settle.inMilliseconds) continue;
        final call = CallWindow(startMs: start, endMs: end, durationSec: dur, number: e.number ?? '', direction: DeviceCalls.direction(e.callType), fromCallLog: true);
        final from = start - const Duration(minutes: 2).inMilliseconds, to = end + const Duration(minutes: 5).inMilliseconds;
        final files = allFiles.where((f) => f.writtenMs >= from && f.writtenMs <= to).toList();
        final m = RecordingMatcher.match(call, files, sent: sentUris);
        if (m.status != MatchStatus.matched) {
          if (m.candidates.isEmpty) noFile++;
          continue; // an unclear match waits for the rep (the sheet after the call) rather than risk the wrong file
        }
        final f = m.best!.file;
        final task = await RecordingQueue.add(RecordingTask(
          localId: '${DateTime.now().microsecondsSinceEpoch}',
          leadId: leadId,
          deviceCallId: start,
          phone: e.number ?? '',
          direction: call.direction,
          durationSec: dur,
          occurredAt: start,
          uri: f.uri,
          name: f.name,
          mime: f.mime,
          ext: f.ext,
          size: f.size,
          discoveredAt: DateTime.now().millisecondsSinceEpoch,
        ));
        done.add('$leadId:${start ~/ 60000}');
        sentUris.add(f.uri);
        if (await RecordingQueue.send(task)) sent++;
      }
      missing = noFile;
      lastRun = now;
    } catch (_) {
      // a failed run is tried again on the next one
    } finally {
      _running = false;
    }
    return sent;
  }
}
