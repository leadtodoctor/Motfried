import 'dart:io';
import 'package:call_log/call_log.dart';
import 'package:http/http.dart' as http;
import 'package:permission_handler/permission_handler.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'api.dart';
import 'device_calls.dart';

/// What the last upload run found, so the home screen can say why nothing reached the company.
class RecordingReport {
  RecordingReport({required this.at, required this.allowed, required this.folders, required this.files, required this.matched, required this.sent, required this.failed});
  final DateTime at;
  /// Permission to read the phone's audio files.
  final bool allowed;
  /// How many of the known recording folders exist on this phone.
  final int folders;
  /// Audio files from the last week found in them.
  final int files;
  /// Files paired with a call in the call log.
  final int matched;
  final int sent;
  final int failed;

  /// One line for the rep, in plain words.
  String get summary {
    if (!allowed) return 'التطبيق مش مسموح له يقرا الملفات الصوتية - اسمح له عشان التسجيلات تترفع';
    if (folders == 0) return 'مفيش فولدر تسجيلات على الموبايل - شغّل «تسجيل المكالمات تلقائياً» من إعدادات تطبيق الاتصال';
    if (files == 0) return 'مفيش تسجيلات مكالمات في آخر أسبوع - اتأكد إن التسجيل التلقائي شغّال';
    if (failed > 0) return 'اترفع $sent، و$failed مستني النت أو حصلت فيه مشكلة - هيتحاول تاني لوحده';
    if (sent > 0) return 'اترفع $sent تسجيل دلوقتي';
    if (matched == 0) return 'لقينا $files ملف بس مش متطابقين مع مكالمات من سجل المكالمات';
    return 'كل التسجيلات مرفوعة';
  }
}

/// Uploads the audio of finished calls.
///
/// Android (10+) does not let an app record the other side of a phone call, so the app does not record: it takes the
/// recordings the phone's own dialer makes (turn "record calls automatically" on in the dialer's settings) from the
/// folders those dialers save to, pairs each file with the call it belongs to, and sends it to the server once.
/// The server keeps one recording per call, so a file sent twice is stored once, and files it to the lead whose
/// number was called. No internet is not a loss: a file that fails stays on the phone and is tried again on every
/// later run (app opened or brought back, every recorded result) for a week; what was sent is remembered across restarts.
/// The file goes straight to the company's private bucket (a short-lived signed link), not through the API server.
class RecordingUploader {
  /// Where the common dialers keep their recordings (Samsung, Xiaomi, Oppo/Realme/OnePlus, Huawei/Honor, Vivo, others).
  /// Each is searched two levels deep, so "Recordings/Call" and "Recordings/Call recordings/<sim>" are both found.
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
    '/storage/emulated/0/Android/media/com.android.soundrecorder',
    '/storage/emulated/0/Android/media/com.miui.soundrecorder',
    '/storage/emulated/0/Android/media/com.samsung.android.app.memo',
  ];
  static const _exts = {'mp3', 'm4a', 'aac', 'amr', 'wav', 'ogg', '3gp'};
  static const _maxBytes = 60 * 1024 * 1024;
  static bool _running = false;
  static const _doneKey = 'recordings_sent';
  static const _lookBack = Duration(days: 7);
  static Set<String>? _done;
  static RecordingReport? last;

  static Future<Set<String>> _sent() async {
    if (_done != null) return _done!;
    final p = await SharedPreferences.getInstance();
    return _done = (p.getStringList(_doneKey) ?? const <String>[]).toSet();
  }

  static Future<void> _remember(String path) async {
    final done = await _sent();
    done.add(path);
    final list = done.toList();
    // keep the newest few hundred: older files are outside the look-back anyway
    final keep = list.length > 600 ? list.sublist(list.length - 600) : list;
    _done = keep.toSet();
    (await SharedPreferences.getInstance()).setStringList(_doneKey, keep);
  }

  static Future<bool> _allowed({bool ask = true}) async {
    if ((await Permission.audio.status).isGranted || (await Permission.storage.status).isGranted) return true;
    if (!ask) return false;
    return (await Permission.audio.request()).isGranted || (await Permission.storage.request()).isGranted;
  }

  /// Sends every recording from the last week that matches a call and has not been sent yet. Returns how many were sent.
  static Future<int> run() async {
    if (_running || !Platform.isAndroid || !await DeviceCalls.hasPermission()) return 0;
    final allowed = await _allowed();
    if (!allowed) {
      last = RecordingReport(at: DateTime.now(), allowed: false, folders: 0, files: 0, matched: 0, sent: 0, failed: 0);
      return 0;
    }
    _running = true;
    var folders = 0, files = 0, matched = 0, sent = 0, failed = 0;
    try {
      final from = DateTime.now().subtract(_lookBack);
      final calls = await DeviceCalls.since(from, onlyWorkLine: false);
      final found = await _files(from);
      folders = found.$1;
      files = found.$2.length;
      final done = await _sent();
      for (final f in found.$2) {
        final call = _match(f, calls);
        if (call == null) continue;
        matched++;
        if (done.contains(f.path)) continue;
        if (await _upload(f, call)) {
          await _remember(f.path);
          sent++;
        } else {
          failed++;
        }
      }
      return sent;
    } catch (_) {
      return 0;
    } finally {
      last = RecordingReport(at: DateTime.now(), allowed: true, folders: folders, files: files, matched: matched, sent: sent, failed: failed);
      _running = false;
    }
  }

  /// Right after the rep records a call's result ("تم"): finds the newest recording made since the call started and sends it
  /// in the background, filed to that lead. The dialer may still be writing the file, so it looks a few times, waiting for
  /// the file to stop growing. Nothing found means nothing is lost: the regular run picks it up later by the number.
  static Future<void> uploadLatestFor({required int leadId, required String phone, required DateTime since}) async {
    if (!Platform.isAndroid || !await _allowed(ask: false)) return;
    const waits = [3, 8, 20, 45];
    for (final w in waits) {
      await Future.delayed(Duration(seconds: w));
      try {
        final found = await _files(since.subtract(const Duration(minutes: 1)));
        final fresh = found.$2.where((f) => !f.statSync().modified.isBefore(since.subtract(const Duration(minutes: 1)))).toList()
          ..sort((a, b) => b.statSync().modified.compareTo(a.statSync().modified));
        if (fresh.isEmpty) continue;
        final f = fresh.first;
        if ((await _sent()).contains(f.path)) return;
        // still being written? wait until its size holds still
        final size = await f.length();
        await Future.delayed(const Duration(seconds: 2));
        if (await f.length() != size) continue;
        final calls = await DeviceCalls.since(since.subtract(const Duration(minutes: 2)), onlyWorkLine: false);
        final call = _match(f, calls);
        final ok = await _send(
          f,
          deviceCallId: call?.timestamp ?? f.statSync().modified.millisecondsSinceEpoch,
          phone: (call?.number ?? '').isNotEmpty ? call!.number! : phone,
          direction: call != null ? DeviceCalls.direction(call.callType) : 'outbound',
          duration: call?.duration ?? 0,
          leadId: leadId,
        );
        if (ok) await _remember(f.path);
        return;
      } catch (_) {
        // try again on the next wait
      }
    }
  }

  /// The recording folders that exist here, and the audio files from the look-back window inside them (two levels deep).
  static Future<(int, List<File>)> _files(DateTime from) async {
    final out = <String, File>{};
    var folders = 0;
    Future<void> scan(Directory dir, int depth) async {
      try {
        await for (final e in dir.list(followLinks: false)) {
          if (e is Directory) {
            if (depth > 0) await scan(e, depth - 1);
            continue;
          }
          if (e is! File) continue;
          final ext = e.path.split('.').last.toLowerCase();
          if (!_exts.contains(ext)) continue;
          final stat = await e.stat();
          if (stat.modified.isBefore(from) || stat.size < 2048 || stat.size > _maxBytes) continue;
          out[e.path] = e;
        }
      } catch (_) {}
    }
    for (final d in _dirs) {
      final dir = Directory(d);
      try {
        if (!await dir.exists()) continue;
      } catch (_) {
        continue;
      }
      folders++;
      await scan(dir, 2);
    }
    return (folders, out.values.toList());
  }

  static String _digits(String s) => s.replaceAll(RegExp(r'\D'), '');

  /// The call whose end is closest to the file's last change (within 2 minutes); a number in the file's name settles ties.
  static CallLogEntry? _match(File f, List<CallLogEntry> calls) {
    final modified = f.statSync().modified.millisecondsSinceEpoch;
    final name = _digits(f.path.split(Platform.pathSeparator).last);
    CallLogEntry? best;
    var bestGap = 120000;
    for (final c in calls) {
      final start = c.timestamp ?? 0;
      if (start == 0 || (c.duration ?? 0) == 0) continue;
      var gap = (start + (c.duration ?? 0) * 1000 - modified).abs();
      final n = _digits(c.number ?? '');
      if (n.length >= 7 && name.contains(n.substring(n.length - 7))) gap = gap ~/ 4;
      if (gap < bestGap) {
        bestGap = gap;
        best = c;
      }
    }
    return best;
  }

  /// Two steps, the audio never touches our server: ask for a signed link, PUT the file straight to the bucket with it,
  /// then confirm so the server checks the file and records the call.
  static Future<bool> _upload(File f, CallLogEntry c) => _send(
        f,
        deviceCallId: c.timestamp ?? 0,
        phone: c.number ?? '',
        direction: DeviceCalls.direction(c.callType),
        duration: c.duration ?? 0,
      );

  static Future<bool> _send(File f, {required int deviceCallId, required String phone, required String direction, required int duration, int? leadId}) async {
    try {
      final id = deviceCallId;
      if (id <= 0 || phone.isEmpty) return false;
      final size = await f.length();
      final pre = await Api.post('/recordings/presign', {'deviceCallId': id, 'ext': f.path.split('.').last.toLowerCase(), 'size': size});
      if (pre['duplicate'] == true) return true;
      final url = pre['uploadUrl'];
      final key = pre['key'];
      if (url is! String || key is! String) return false;
      final put = await http.put(Uri.parse(url), body: await f.readAsBytes()).timeout(const Duration(minutes: 5));
      if (put.statusCode < 200 || put.statusCode > 299) return false;
      await Api.post('/recordings/confirm', {
        'key': key,
        'deviceCallId': id,
        'phoneNumber': phone,
        'direction': direction,
        'durationSeconds': duration,
        'occurredAt': id,
        if (leadId != null) 'leadId': leadId,
      });
      return true;
    } catch (_) {
      return false;
    }
  }
}
