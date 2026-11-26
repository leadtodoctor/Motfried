/// Picks the recording that belongs to the call the rep just made. Pure Dart: no plugins, so it is unit-tested.
///
/// A file is a candidate only when it was written during the call or shortly after it, is not a voice note or music,
/// and was not sent before. Each candidate gets a score (time, duration, the number in its name, a call-recording
/// folder); one clear winner is MATCHED, close scores need the rep to choose, and nothing is attached silently.
library;

/// An audio file the phone holds: from MediaStore, a known recordings folder, or the system file picker.
class RecordingFile {
  RecordingFile({
    required this.uri,
    required this.name,
    this.path = '',
    required this.size,
    this.durationMs = 0,
    this.mime = '',
    this.addedMs = 0,
    this.modifiedMs = 0,
    this.isRecording = false,
  });

  /// content:// (MediaStore or picker) or file:// (folder scan).
  final String uri;
  final String name;
  /// Folder, e.g. "Recordings/Call/".
  final String path;
  final int size;
  final int durationMs;
  final String mime;
  final int addedMs;
  final int modifiedMs;
  /// Android 12+ marks dialer and recorder output as a recording.
  final bool isRecording;

  /// When the file was last written (the end of the call for a dialer's recording).
  int get writtenMs => modifiedMs > 0 ? modifiedMs : addedMs;

  String get ext {
    final dot = name.lastIndexOf('.');
    if (dot >= 0 && dot < name.length - 1) return name.substring(dot + 1).toLowerCase();
    const byMime = {'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr', 'audio/3gpp': '3gp', 'audio/ogg': 'ogg', 'audio/x-wav': 'wav', 'audio/wav': 'wav'};
    return byMime[mime.toLowerCase()] ?? 'm4a';
  }

  static RecordingFile fromMap(Map<dynamic, dynamic> m) => RecordingFile(
        uri: '${m['uri'] ?? ''}',
        name: '${m['name'] ?? ''}',
        path: '${m['path'] ?? ''}',
        size: (m['size'] as num?)?.toInt() ?? -1,
        durationMs: (m['durationMs'] as num?)?.toInt() ?? 0,
        mime: '${m['mime'] ?? ''}',
        addedMs: (m['addedMs'] as num?)?.toInt() ?? 0,
        modifiedMs: (m['modifiedMs'] as num?)?.toInt() ?? 0,
        isRecording: m['isRecording'] == true,
      );
}

/// The call to match: from the phone's call log when it is readable, otherwise the time the rep pressed «اتصال».
class CallWindow {
  CallWindow({required this.startMs, required this.endMs, this.durationSec = 0, this.number = '', this.direction = 'outbound', this.fromCallLog = false});
  final int startMs;
  final int endMs;
  final int durationSec;
  final String number;
  final String direction;
  /// True when the times come from the call log (exact); false when they are only the rep's taps.
  final bool fromCallLog;
}

enum MatchStatus { matched, multipleMatches, noMatch, manualSelectionRequired, unsupportedDevice, permissionRequired }

class Candidate {
  Candidate(this.file, this.score);
  final RecordingFile file;
  final int score;
}

class MatchResult {
  MatchResult(this.status, [this.candidates = const []]);
  final MatchStatus status;
  /// Best first.
  final List<Candidate> candidates;
  Candidate? get best => candidates.isEmpty ? null : candidates.first;
}

/// The thresholds, in one place so they can be tuned and tested.
class MatcherConfig {
  const MatcherConfig({
    this.skewMs = 20000,
    this.afterEndMs = 180000,
    this.minBytes = 2048,
    this.maxBytes = 60 * 1024 * 1024,
    this.matchScore = 60,
    this.leadOver = 20,
  });
  /// Clock difference allowed before the call started.
  final int skewMs;
  /// How long after the call ends the dialer may still be writing the file.
  final int afterEndMs;
  final int minBytes;
  final int maxBytes;
  /// The score a single file needs to be MATCHED.
  final int matchScore;
  /// How far ahead of the second file the winner must be.
  final int leadOver;
}

class RecordingMatcher {
  static final _notCalls = RegExp(r'whatsapp|telegram|voice ?note|ptt|music|ringtone|notification|alarm|podcast|audiobook|messenger', caseSensitive: false);
  static final _callFolder = RegExp(r'call|rec|record|تسجيل', caseSensitive: false);

  static String _digits(String s) => s.replaceAll(RegExp(r'\D'), '');

  /// The score of one file for the call, or null when the file cannot belong to it.
  static int? score(RecordingFile f, CallWindow call, {MatcherConfig config = const MatcherConfig()}) {
    if (f.size >= 0 && (f.size < config.minBytes || f.size > config.maxBytes)) return null;
    if (_notCalls.hasMatch('${f.path}/${f.name}')) return null;
    final written = f.writtenMs;
    if (written <= 0) return null;
    // never a file from before this call
    if (written < call.startMs - config.skewMs) return null;
    if (f.addedMs > 0 && f.addedMs < call.startMs - config.skewMs - 60000) return null;
    if (written > call.endMs + config.afterEndMs) return null;

    var s = 0;
    final gapEnd = (written - call.endMs).abs();
    if (gapEnd <= 30000) {
      s += 40;
    } else if (gapEnd <= 120000) {
      s += 20;
    }
    if (call.durationSec > 0 && f.durationMs > 0) {
      final diff = (f.durationMs / 1000 - call.durationSec).abs();
      if (diff > (call.durationSec * 0.3).clamp(20, 600)) return null;
      if (diff <= 5) {
        s += 30;
      } else if (diff <= 15) {
        s += 15;
      }
    }
    final n = _digits(call.number);
    if (n.length >= 7 && _digits(f.name).contains(n.substring(n.length - 7))) s += 30;
    if (f.isRecording || _callFolder.hasMatch(f.path) || _callFolder.hasMatch(f.name)) s += 20;
    return s;
  }

  /// Ranks the files for the call. [sent] holds the uris already uploaded, which are never offered again.
  static MatchResult match(CallWindow call, List<RecordingFile> files, {Set<String> sent = const {}, MatcherConfig config = const MatcherConfig()}) {
    final seen = <String>{};
    final out = <Candidate>[];
    for (final f in files) {
      if (sent.contains(f.uri) || !seen.add(f.uri)) continue;
      final s = score(f, call, config: config);
      if (s != null) out.add(Candidate(f, s));
    }
    out.sort((a, b) => b.score != a.score ? b.score.compareTo(a.score) : b.file.writtenMs.compareTo(a.file.writtenMs));
    if (out.isEmpty) return MatchResult(MatchStatus.noMatch);
    final top = out.first.score;
    final second = out.length > 1 ? out[1].score : -1000;
    // without the call log the times are only taps: the rep confirms the file
    if (call.fromCallLog && top >= config.matchScore && top - second >= config.leadOver) return MatchResult(MatchStatus.matched, out);
    if (out.length > 1) return MatchResult(MatchStatus.multipleMatches, out.take(5).toList());
    return MatchResult(MatchStatus.manualSelectionRequired, out);
  }

  /// A file the rep picked by hand: refused when it was written before the call (an old recording on a new lead).
  static bool pickedFits(RecordingFile f, CallWindow call, {MatcherConfig config = const MatcherConfig()}) {
    final w = f.writtenMs;
    return w <= 0 || w >= call.startMs - config.skewMs;
  }
}
