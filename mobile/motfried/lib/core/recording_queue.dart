import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/services.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';
import 'recording_matcher.dart';

/// The Android side (MainActivity.kt / RecordingFinder.kt): MediaStore search, the file picker and streaming uploads.
class RecordingChannel {
  static const _ch = MethodChannel('motfried/recordings');

  static Future<Map<String, dynamic>> device() async {
    if (!Platform.isAndroid) return {};
    try {
      return Map<String, dynamic>.from(await _ch.invokeMethod<Map>('device') ?? const {});
    } catch (_) {
      return {};
    }
  }

  /// Audio files MediaStore lists between the two times. Empty when it cannot be read.
  static Future<List<RecordingFile>> find(DateTime from, DateTime to, {int limit = 60}) async {
    if (!Platform.isAndroid) return [];
    try {
      final rows = await _ch.invokeMethod<List>('find', {'from': from.millisecondsSinceEpoch, 'to': to.millisecondsSinceEpoch, 'limit': limit}) ?? const [];
      return rows.whereType<Map>().map(RecordingFile.fromMap).toList();
    } catch (_) {
      return [];
    }
  }

  /// The system file picker, audio only. Null when the rep backs out or there is no picker.
  static Future<RecordingFile?> pick() async {
    if (!Platform.isAndroid) return null;
    final m = await _ch.invokeMethod<Map>('pick');
    return m == null ? null : RecordingFile.fromMap(m);
  }

  /// Whether the file can still be read (an upload queued before a restart).
  static Future<bool> readable(String uri) async {
    if (uri.startsWith('file://')) return File(Uri.parse(uri).toFilePath()).existsSync();
    try {
      return await _ch.invokeMethod<Map>('stat', {'uri': uri}) != null;
    } catch (_) {
      return false;
    }
  }

  /// PUTs the file to the signed link; the HTTP status, or -1.
  static Future<int> upload(String uri, String url, String mime) async {
    try {
      return await _ch.invokeMethod<int>('upload', {'uri': uri, 'url': url, 'mime': mime}) ?? -1;
    } catch (_) {
      return -1;
    }
  }
}

/// Where a device stands for call recordings.
enum RecordingSupport { fullySupported, partiallySupported, manualSelectionRequired, unsupported }

class DeviceRecordingCompatibility {
  static RecordingSupport? last;

  static Future<bool> audioAllowed({bool ask = false}) async {
    if (!Platform.isAndroid) return false;
    if ((await Permission.audio.status).isGranted || (await Permission.storage.status).isGranted) return true;
    if (!ask) return false;
    return (await Permission.audio.request()).isGranted || (await Permission.storage.request()).isGranted;
  }

  /// Fully supported once a call recording from the last month was found; manual when the files are readable but none
  /// came from a dialer; partial without the permission to read audio (the picker still works).
  static DateTime _checkedAt = DateTime.fromMillisecondsSinceEpoch(0);

  /// [force]: look again now. Otherwise «fully supported» stands for six hours: the 30-day scan of the phone's audio
  /// files ran 30 seconds after every call.
  static Future<RecordingSupport> check({bool force = false}) async {
    final known = last;
    if (!force && known == RecordingSupport.fullySupported && DateTime.now().difference(_checkedAt) < const Duration(hours: 6)) return known!;
    _checkedAt = DateTime.now();
    if (!Platform.isAndroid) return last = RecordingSupport.unsupported;
    final dev = await RecordingChannel.device();
    if (((dev['sdk'] as num?) ?? 0) < 26) return last = RecordingSupport.unsupported;
    if (!await audioAllowed()) return last = RecordingSupport.partiallySupported;
    final files = await RecordingChannel.find(DateTime.now().subtract(const Duration(days: 30)), DateTime.now());
    final calls = RegExp(r'call|rec', caseSensitive: false);
    final any = files.any((f) => f.isRecording || calls.hasMatch(f.path) || calls.hasMatch(f.name));
    return last = any ? RecordingSupport.fullySupported : RecordingSupport.manualSelectionRequired;
  }
}

enum UploadStatus { discovered, matched, pendingUpload, uploading, uploaded, failed, cancelled }

/// One recording on its way to the company: the lead, the call, the file, and where the upload stands.
class RecordingTask {
  RecordingTask({
    required this.localId,
    required this.leadId,
    required this.deviceCallId,
    required this.phone,
    required this.direction,
    required this.durationSec,
    required this.occurredAt,
    required this.uri,
    required this.name,
    required this.mime,
    required this.ext,
    required this.size,
    required this.discoveredAt,
    this.status = UploadStatus.pendingUpload,
    this.retries = 0,
    this.nextAttemptAt = 0,
    this.serverId,
    this.error,
  });

  final String localId;
  final int leadId;
  final int deviceCallId;
  final String phone;
  final String direction;
  final int durationSec;
  final int occurredAt;
  final String uri;
  final String name;
  final String mime;
  final String ext;
  final int size;
  final int discoveredAt;
  UploadStatus status;
  int retries;
  int nextAttemptAt;
  int? serverId;
  String? error;

  Map<String, dynamic> toJson() => {
        'localId': localId, 'leadId': leadId, 'deviceCallId': deviceCallId, 'phone': phone, 'direction': direction,
        'durationSec': durationSec, 'occurredAt': occurredAt, 'uri': uri, 'name': name, 'mime': mime, 'ext': ext, 'size': size,
        'discoveredAt': discoveredAt, 'status': status.name, 'retries': retries, 'nextAttemptAt': nextAttemptAt, 'serverId': serverId, 'error': error,
      };

  static RecordingTask fromJson(Map<String, dynamic> j) => RecordingTask(
        localId: '${j['localId']}',
        leadId: (j['leadId'] as num?)?.toInt() ?? 0,
        deviceCallId: (j['deviceCallId'] as num?)?.toInt() ?? 0,
        phone: '${j['phone'] ?? ''}',
        direction: '${j['direction'] ?? 'outbound'}',
        durationSec: (j['durationSec'] as num?)?.toInt() ?? 0,
        occurredAt: (j['occurredAt'] as num?)?.toInt() ?? 0,
        uri: '${j['uri']}',
        name: '${j['name'] ?? ''}',
        mime: '${j['mime'] ?? ''}',
        ext: '${j['ext'] ?? 'm4a'}',
        size: (j['size'] as num?)?.toInt() ?? -1,
        discoveredAt: (j['discoveredAt'] as num?)?.toInt() ?? 0,
        status: UploadStatus.values.firstWhere((s) => s.name == j['status'], orElse: () => UploadStatus.pendingUpload),
        retries: (j['retries'] as num?)?.toInt() ?? 0,
        nextAttemptAt: (j['nextAttemptAt'] as num?)?.toInt() ?? 0,
        serverId: (j['serverId'] as num?)?.toInt(),
        error: j['error'] as String?,
      );
}

/// The wait before the next try after [retries] failures: 1, 2, 4… minutes, at most 6 hours.
Duration backoff(int retries) => Duration(minutes: min(360, pow(2, max(0, retries - 1)).toInt()));

/// Uploads that survive restarts and lost connections. Stored in shared_preferences (already in the app). A file is
/// queued once (by its uri and by its call), sent once, and the original recording on the phone is never touched.
class RecordingQueue {
  static const _key = 'recording_queue_v1';
  static const maxRetries = 10;
  static bool _processing = false;
  static List<RecordingTask>? _tasks;
  /// Tasks being sent right now (by [process], the auto-upload or the sheet): a task is never sent twice at once.
  static final Set<String> _inFlight = {};
  /// Set by [send] when the session ended mid-way: [process] stops, the tasks wait for the rep to sign in again.
  static bool _sessionEnded = false;

  /// Another account signed in on this phone (Session.claimFor): the list is read again from storage.
  static void reset() {
    _tasks = null;
    _inFlight.clear();
  }

  static Future<List<RecordingTask>> tasks() async {
    if (_tasks != null) return _tasks!;
    final raw = (await SharedPreferences.getInstance()).getString(_key);
    try {
      final list = raw == null ? const [] : jsonDecode(raw) as List;
      _tasks = list.whereType<Map>().map((m) => RecordingTask.fromJson(Map<String, dynamic>.from(m))).toList();
    } catch (_) {
      _tasks = [];
    }
    return _tasks!;
  }

  static Future<void> _save() async {
    final list = await tasks();
    // keep what is still on its way, and the last 300 done so their files are never offered again
    final open = list.where((t) => t.status != UploadStatus.uploaded && t.status != UploadStatus.cancelled).toList();
    final done = list.where((t) => t.status == UploadStatus.uploaded || t.status == UploadStatus.cancelled).toList();
    final keep = [...open, ...done.skip(max(0, done.length - 300))];
    _tasks = keep;
    await (await SharedPreferences.getInstance()).setString(_key, jsonEncode(keep.map((t) => t.toJson()).toList()));
  }

  /// The uris already sent or queued: never offered again.
  static Future<Set<String>> knownUris() async => (await tasks()).where((t) => t.status != UploadStatus.cancelled).map((t) => t.uri).toSet();

  static Future<int> pendingCount() async =>
      (await tasks()).where((t) => t.status == UploadStatus.pendingUpload || t.status == UploadStatus.uploading || t.status == UploadStatus.failed).length;

  /// Queues the file for the lead's call; returns the existing task when the same file or call is already queued.
  static Future<RecordingTask> add(RecordingTask t) async {
    final list = await tasks();
    for (final o in list) {
      if (o.status != UploadStatus.cancelled && (o.uri == t.uri || o.deviceCallId == t.deviceCallId)) return o;
    }
    list.add(t);
    await _save();
    return t;
  }

  /// Sends one task now. True only once the server confirmed the file.
  static Future<bool> send(RecordingTask t) async {
    if (t.status == UploadStatus.uploaded) return true;
    if (!_inFlight.add(t.localId)) return false;
    try {
      return await _send(t);
    } finally {
      _inFlight.remove(t.localId);
    }
  }

  static Future<bool> _send(RecordingTask t) async {
    t.status = UploadStatus.uploading;
    t.error = null;
    await _save();
    try {
      if (!await RecordingChannel.readable(t.uri)) {
        t.status = UploadStatus.cancelled;
        t.error = 'الملف لم يعد موجودًا على الهاتف';
        await _save();
        return false;
      }
      final pre = await Api.post('/recordings/presign', {'deviceCallId': t.deviceCallId, 'ext': t.ext, 'size': t.size > 0 ? t.size : 1});
      if (pre['duplicate'] == true) {
        t.status = UploadStatus.uploaded;
        t.serverId = (pre['id'] as num?)?.toInt();
        await _save();
        return true;
      }
      final url = pre['uploadUrl'];
      final key = pre['key'];
      if (url is! String || key is! String) throw Exception('no upload link');
      final code = await RecordingChannel.upload(t.uri, url, t.mime.isEmpty ? 'application/octet-stream' : t.mime);
      if (code < 200 || code > 299) throw Exception('upload status $code');
      final done = await Api.post('/recordings/confirm', {
        'key': key,
        'deviceCallId': t.deviceCallId,
        'phoneNumber': t.phone,
        'direction': t.direction,
        'durationSeconds': t.durationSec,
        'occurredAt': t.occurredAt,
        'leadId': t.leadId,
      });
      t.status = UploadStatus.uploaded;
      t.serverId = (done['id'] as num?)?.toInt();
      await _save();
      return true;
    } on SessionExpired catch (e) {
      // not the file's fault: it waits for the rep to sign in again
      _sessionEnded = true;
      t.status = UploadStatus.pendingUpload;
      t.error = e.toString();
      await _save();
      return false;
    } catch (e) {
      t.retries++;
      t.status = t.retries >= maxRetries ? UploadStatus.cancelled : UploadStatus.failed;
      t.nextAttemptAt = DateTime.now().add(backoff(t.retries)).millisecondsSinceEpoch;
      t.error = e is ApiException ? e.message : 'تعذّر الرفع، ستُعاد المحاولة تلقائيًا';
      await _save();
      return false;
    }
  }

  /// Retries what is due (app opened, brought back, a result recorded). An expired session stops the run; the tasks wait.
  static Future<int> process() async {
    if (_processing || !Platform.isAndroid || Api.token == null) return 0;
    _processing = true;
    _sessionEnded = false;
    var sent = 0;
    try {
      final now = DateTime.now().millisecondsSinceEpoch;
      for (final t in List.of(await tasks())) {
        final due = t.status == UploadStatus.pendingUpload ||
            (t.status == UploadStatus.failed && t.nextAttemptAt <= now) ||
            // an upload cut by the app being closed (one still going is in [_inFlight])
            (t.status == UploadStatus.uploading && !_inFlight.contains(t.localId));
        if (!due) continue;
        if (await send(t)) {
          sent++;
        } else if (_sessionEnded) {
          break;
        }
      }
    } finally {
      _processing = false;
    }
    return sent;
  }
}
