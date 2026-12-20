import 'dart:io';
import 'dart:isolate';

import 'auto_recordings.dart';
import 'recording_matcher.dart';
import 'recording_queue.dart';
import 'session.dart';

/// What the last run found, for the home screen's line about recordings.
class RecordingReport {
  RecordingReport({required this.at, required this.allowed, required this.folders, required this.files, required this.matched, required this.sent, required this.failed, this.support});
  final DateTime at;
  /// Permission to read the phone's audio files.
  final bool allowed;
  /// 1 when this phone's dialer recordings were found (fully supported), else 0.
  final int folders;
  final int files;
  final int matched;
  final int sent;
  /// Recordings still waiting to be sent.
  final int failed;
  final RecordingSupport? support;

  /// One line for the rep, in plain words.
  String get summary {
    if (support == RecordingSupport.unsupported) return 'التسجيل غير مدعوم على هذا الجهاز';
    if (!allowed) return 'اسمح للتطبيق بقراءة الملفات الصوتية لإرفاق التسجيلات تلقائيًا';
    if (failed > 0) return 'بانتظار الرفع: $failed تسجيل، وستُعاد المحاولة تلقائيًا';
    if (AutoRecordings.missing > 0) {
      return '${AutoRecordings.missing} مكالمة مع ليدز بدون تسجيل على الهاتف؛ فعّل «تسجيل المكالمات تلقائيًا» في تطبيق الاتصال';
    }
    if (sent > 0) return 'رُفع $sent تسجيل الآن';
    if (folders == 0) return 'لم يُعثر على تسجيلات مكالمات؛ فعّل «تسجيل المكالمات تلقائيًا» في تطبيق الاتصال، أو اختر الملف يدويًا بعد المكالمة';
    return 'كل التسجيلات مرفوعة';
  }
}

/// Call recordings for leads only.
///
/// Android does not let an app record the other side of a call, so the app records nothing: after the rep records a
/// call's result, a sheet finds the recording the phone's own dialer made (MediaStore, then the dialers' usual folders),
/// asks the rep to confirm it, and queues it for upload to that lead (see RecordingQueue). Calls that are not a lead's
/// call are never uploaded. [run] retries the queue when the app opens or comes back.
class RecordingUploader {
  static RecordingReport? last;

  /// Where common dialers save recordings, for phones whose files MediaStore does not list (two levels deep).
  static const _dirs = [
    '/storage/emulated/0/Recordings',
    '/storage/emulated/0/Call',
    '/storage/emulated/0/CallRecordings',
    '/storage/emulated/0/Call Recordings',
    '/storage/emulated/0/Music/Recordings',
    '/storage/emulated/0/MIUI/sound_recorder',
    '/storage/emulated/0/Sounds',
    '/storage/emulated/0/Record',
    '/storage/emulated/0/record',
    '/storage/emulated/0/PhoneRecord',
    '/storage/emulated/0/Recorder',
  ];
  static const _exts = {'mp3', 'm4a', 'aac', 'amr', 'wav', 'ogg', '3gp', 'opus'};

  /// Retries the queued uploads and refreshes the report.
  static Future<int> run() async {
    if (!Platform.isAndroid) return 0;
    // the company switched «تسجيل المكالمات» off: nothing is looked for or uploaded
    if (!Session.callRecording) {
      last = null;
      return 0;
    }
    var sent = 0;
    try {
      sent = await RecordingQueue.process();
    } catch (_) {}
    // the recordings of answered lead calls, found and sent without the rep pressing anything
    sent += await AutoRecordings.run().catchError((_) => 0);
    final support = await DeviceRecordingCompatibility.check().catchError((_) => RecordingSupport.partiallySupported);
    final pending = await RecordingQueue.pendingCount();
    final full = support == RecordingSupport.fullySupported;
    last = RecordingReport(
      at: DateTime.now(),
      allowed: support != RecordingSupport.partiallySupported,
      folders: full ? 1 : 0,
      files: full ? 1 : 0,
      matched: 0,
      sent: sent,
      failed: pending,
      support: support,
    );
    return sent;
  }

  /// Every audio file written between the two times: MediaStore first, then the known folders.
  static Future<List<RecordingFile>> candidates(DateTime from, DateTime to, {int limit = 60}) async {
    final out = <String, RecordingFile>{};
    for (final f in await RecordingChannel.find(from, to, limit: limit)) {
      out[f.uri] = f;
    }
    for (final f in await _folderFiles(from, to)) {
      // a file MediaStore already listed under the same name and time is not offered twice
      final dup = out.values.any((o) => o.name == f.name && (o.writtenMs - f.writtenMs).abs() < 3000);
      if (!dup) out[f.uri] = f;
    }
    return out.values.toList();
  }

  /// The dialers' folders are walked on a background isolate with plain file reads: a folder of thousands of old
  /// recordings, each one stat-ed on the app's own thread, made the screen stutter on every return from a call.
  static Future<List<RecordingFile>> _folderFiles(DateTime from, DateTime to) {
    final fromMs = from.millisecondsSinceEpoch, toMs = to.millisecondsSinceEpoch;
    return Isolate.run(() => _scanFolders(fromMs, toMs)).catchError((_) => <RecordingFile>[]);
  }

  static List<RecordingFile> _scanFolders(int fromMs, int toMs) {
    final out = <RecordingFile>[];
    void scan(Directory dir, int depth) {
      final List<FileSystemEntity> entries;
      try {
        entries = dir.listSync(followLinks: false);
      } catch (_) {
        return;
      }
      for (final e in entries) {
        if (e is Directory) {
          if (depth > 0) scan(e, depth - 1);
          continue;
        }
        if (e is! File) continue;
        final name = e.uri.pathSegments.isEmpty ? e.path : e.uri.pathSegments.last;
        final ext = name.split('.').last.toLowerCase();
        if (!_exts.contains(ext)) continue;
        try {
          final stat = e.statSync();
          final modified = stat.modified.millisecondsSinceEpoch;
          if (modified < fromMs || modified > toMs) continue;
          out.add(RecordingFile(
            uri: Uri.file(e.path).toString(),
            name: name,
            path: dir.path.replaceFirst('/storage/emulated/0/', ''),
            size: stat.size,
            modifiedMs: modified,
          ));
        } catch (_) {}
      }
    }
    for (final d in _dirs) {
      final dir = Directory(d);
      try {
        if (!dir.existsSync()) continue;
      } catch (_) {
        continue;
      }
      scan(dir, 2);
    }
    return out;
  }
}
