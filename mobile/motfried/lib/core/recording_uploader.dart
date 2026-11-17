import 'dart:io';
import 'package:call_log/call_log.dart';
import 'package:http/http.dart' as http;
import 'package:permission_handler/permission_handler.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'api.dart';
import 'device_calls.dart';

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
  static const _dirs = [
    '/storage/emulated/0/Recordings/Call',
    '/storage/emulated/0/Recordings/Voice Recorder',
    '/storage/emulated/0/Call',
    '/storage/emulated/0/Music/Recordings/Call Recordings',
    '/storage/emulated/0/MIUI/sound_recorder/call_rec',
    '/storage/emulated/0/Sounds/CallRecordings',
    '/storage/emulated/0/CallRecordings',
  ];
  static const _exts = {'mp3', 'm4a', 'aac', 'amr', 'wav', 'ogg', '3gp'};
  static const _maxBytes = 60 * 1024 * 1024;
  static bool _running = false;
  static const _doneKey = 'recordings_sent';
  static const _lookBack = Duration(days: 7);
  static Set<String>? _done;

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

  static Future<bool> _allowed() async {
    if ((await Permission.audio.status).isGranted || (await Permission.storage.status).isGranted) return true;
    return (await Permission.audio.request()).isGranted || (await Permission.storage.request()).isGranted;
  }

  /// Sends every recording from the last week that matches a call and has not been sent yet. Returns how many were sent.
  static Future<int> run() async {
    if (_running || !Platform.isAndroid || !await DeviceCalls.hasPermission() || !await _allowed()) return 0;
    _running = true;
    try {
      final from = DateTime.now().subtract(_lookBack);
      final calls = await DeviceCalls.since(from, onlyWorkLine: false);
      if (calls.isEmpty) return 0;
      final done = await _sent();
      var sent = 0;
      for (final f in await _files(from)) {
        if (done.contains(f.path)) continue;
        final call = _match(f, calls);
        if (call == null) continue;
        if (await _upload(f, call)) {
          await _remember(f.path);
          sent++;
        }
      }
      return sent;
    } catch (_) {
      return 0;
    } finally {
      _running = false;
    }
  }

  static Future<List<File>> _files(DateTime from) async {
    final out = <File>[];
    for (final d in _dirs) {
      final dir = Directory(d);
      try {
        if (!await dir.exists()) continue;
        await for (final e in dir.list(followLinks: false)) {
          if (e is! File) continue;
          final ext = e.path.split('.').last.toLowerCase();
          if (!_exts.contains(ext)) continue;
          final stat = await e.stat();
          if (stat.modified.isBefore(from) || stat.size < 2048 || stat.size > _maxBytes) continue;
          out.add(e);
        }
      } catch (_) {}
    }
    return out;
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
  static Future<bool> _upload(File f, CallLogEntry c) async {
    try {
      final id = c.timestamp ?? 0;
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
        'phoneNumber': c.number ?? '',
        'direction': DeviceCalls.direction(c.callType),
        'durationSeconds': c.duration ?? 0,
        'occurredAt': id,
      });
      return true;
    } catch (_) {
      return false;
    }
  }
}
