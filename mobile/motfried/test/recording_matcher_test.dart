import 'package:flutter_test/flutter_test.dart';
import 'package:motfried/core/recording_matcher.dart';
import 'package:motfried/core/recording_queue.dart';

void main() {
  // a 2-minute outgoing call to the lead, 10:00:00 → 10:02:00
  final start = DateTime(2026, 11, 26, 10).millisecondsSinceEpoch;
  final call = CallWindow(startMs: start, endMs: start + 120000, durationSec: 120, number: '01012345678', fromCallLog: true);

  RecordingFile file(String name, {int writtenAfterEnd = 5000, int durationMs = 119000, String path = 'Recordings/Call/', int size = 500000, bool rec = false, String? uri}) =>
      RecordingFile(uri: uri ?? 'content://media/$name', name: name, path: path, size: size, durationMs: durationMs, mime: 'audio/mp4', addedMs: start, modifiedMs: start + 120000 + writtenAfterEnd, isRecording: rec);

  test('outgoing call: the dialer recording is matched', () {
    final r = RecordingMatcher.match(call, [file('Call recording 01012345678_100000.m4a')]);
    expect(r.status, MatchStatus.matched);
    expect(r.best!.file.name, contains('01012345678'));
  });

  test('incoming call is matched the same way', () {
    final incoming = CallWindow(startMs: start, endMs: start + 120000, durationSec: 120, number: '+201012345678', direction: 'inbound', fromCallLog: true);
    expect(RecordingMatcher.match(incoming, [file('rec_201012345678.m4a')]).status, MatchStatus.matched);
  });

  test('an old recording is never offered for a new call', () {
    final old = RecordingFile(uri: 'content://media/old', name: 'Call 0101.m4a', size: 400000, durationMs: 120000, addedMs: start - 3600000, modifiedMs: start - 3500000);
    expect(RecordingMatcher.match(call, [old]).status, MatchStatus.noMatch);
  });

  test('voice notes and music are ignored', () {
    final note = file('PTT-20261126-WA0001.opus', path: 'Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Voice Notes/');
    final song = file('song.mp3', path: 'Music/');
    expect(RecordingMatcher.match(call, [note, song]).status, isNot(MatchStatus.matched));
    expect(RecordingMatcher.score(note, call), isNull);
  });

  test('a file far longer than the call is refused', () {
    expect(RecordingMatcher.score(file('Call.m4a', durationMs: 600000), call), isNull);
  });

  test('two close candidates need the rep to choose', () {
    final a = file('Call A.m4a', uri: 'content://a');
    final b = file('Call B.m4a', uri: 'content://b', writtenAfterEnd: 8000);
    final r = RecordingMatcher.match(call, [a, b]);
    expect(r.status, MatchStatus.multipleMatches);
    expect(r.candidates.length, 2);
  });

  test('nothing found', () {
    expect(RecordingMatcher.match(call, []).status, MatchStatus.noMatch);
  });

  test('without the call log the rep always confirms', () {
    final guess = CallWindow(startMs: start, endMs: start + 300000, number: '01012345678');
    expect(RecordingMatcher.match(guess, [file('Call 01012345678.m4a')]).status, MatchStatus.manualSelectionRequired);
  });

  test('a file already sent is not offered again', () {
    final f = file('Call 01012345678.m4a');
    expect(RecordingMatcher.match(call, [f], sent: {f.uri}).status, MatchStatus.noMatch);
  });

  test('a file picked by hand must not predate the call', () {
    expect(RecordingMatcher.pickedFits(RecordingFile(uri: 'u', name: 'x.m4a', size: 1, modifiedMs: start - 3600000), call), isFalse);
    expect(RecordingMatcher.pickedFits(RecordingFile(uri: 'u', name: 'x.m4a', size: 1, modifiedMs: start + 1000), call), isTrue);
  });

  test('extension falls back to the MIME type', () {
    expect(RecordingFile(uri: 'u', name: 'recording', size: 1, mime: 'audio/amr').ext, 'amr');
  });

  test('retries wait 1, 2, 4… minutes, at most 6 hours', () {
    expect(backoff(1), const Duration(minutes: 1));
    expect(backoff(3), const Duration(minutes: 4));
    expect(backoff(20), const Duration(minutes: 360));
  });

  test('a queued task survives a restart (JSON round trip)', () {
    final t = RecordingTask(localId: '1', leadId: 7, deviceCallId: start, phone: '01012345678', direction: 'outbound', durationSec: 120, occurredAt: start, uri: 'content://a', name: 'a.m4a', mime: 'audio/mp4', ext: 'm4a', size: 10, discoveredAt: start, status: UploadStatus.failed, retries: 2);
    final back = RecordingTask.fromJson(t.toJson());
    expect(back.leadId, 7);
    expect(back.status, UploadStatus.failed);
    expect(back.retries, 2);
  });
}
