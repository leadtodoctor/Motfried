import 'package:call_log/call_log.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:motfried/core/device_calls.dart';
import 'package:motfried/core/helpers.dart';

/// 10:00 on a fixed day, in epoch ms; [m] minutes and [s] seconds later.
int at(int m, [int s = 0]) => DateTime(2026, 12, 13, 10).millisecondsSinceEpoch + m * 60000 + s * 1000;

CallLogEntry call(CallType type, int start, int talkSeconds) => CallLogEntry(callType: type, timestamp: start, duration: talkSeconds);

void main() {
  test('an isolated call counts its whole ring and talk', () {
    // dialled 10:00, rang 40 s, talked 20 min, line idle at 10:20:40
    final s = DeviceCalls.statsFor([call(CallType.outgoing, at(0), 1200)], callEnds: [at(20, 40)]);
    expect(s.activeWorkSeconds, 1240);
    expect(s.lineSeconds, 1240);
    expect(s.ringAllSeconds, 40);
    expect(s.talkSeconds, 1200);
    expect(s.outgoingLineSeconds, 1240);
    expect(s.ringSamples, 1);
    expect(s.ringSecondsTotal, 40);
  });

  test('a call longer than 15 minutes never breaks the stretch', () {
    // 10:00 talk 20 min (ends 10:20:30), next call 10:25 talk 1 min (ends 10:26:20)
    final s = DeviceCalls.statsFor([
      call(CallType.outgoing, at(0), 1200),
      call(CallType.outgoing, at(25), 60),
    ], callEnds: [at(20, 30), at(26, 20)]);
    expect(s.activeWorkSeconds, 26 * 60 + 20);
    expect(s.lineSeconds, 1230 + 80);
  });

  test('a pause over 15 minutes after the end splits the stretches', () {
    final s = DeviceCalls.statsFor([
      call(CallType.outgoing, at(0), 60), // ends 10:01:10
      call(CallType.outgoing, at(30), 60), // ends 10:31:10
    ], callEnds: [at(1, 10), at(31, 10)]);
    expect(s.activeWorkSeconds, 70 + 70);
  });

  test('overlapping calls are counted once on the line', () {
    // an incoming call taken while on an outgoing one (call waiting): one idle at the end of both
    final s = DeviceCalls.statsFor([
      call(CallType.outgoing, at(0), 300),
      call(CallType.incoming, at(2), 240),
    ], callEnds: [at(6, 5)]);
    expect(s.lineSeconds, 6 * 60 + 5);
    expect(s.activeWorkSeconds, 6 * 60 + 5);
  });

  test('a missed incoming call and an unanswered outgoing call count their ring', () {
    final s = DeviceCalls.statsFor([
      call(CallType.missed, at(0), 0), // rang 25 s
      call(CallType.outgoing, at(5), 0), // rang 45 s, nobody answered
    ], callEnds: [at(0, 25), at(5, 45)]);
    expect(s.ringAllSeconds, 70);
    expect(s.incomingLineSeconds, 25);
    expect(s.outgoingLineSeconds, 45);
    expect(s.activeWorkSeconds, 5 * 60 + 45);
    expect(s.ringSamples, 0); // the average stays on answered outgoing calls
  });

  test('a ring over two minutes stays in the totals', () {
    final s = DeviceCalls.statsFor([call(CallType.outgoing, at(0), 30)], callEnds: [at(3, 30)]);
    expect(s.ringAllSeconds, 180);
    expect(s.lineSeconds, 210);
    expect(s.ringSamples, 0);
  });

  test('a call with no end heard falls back to its talk and does not steal the next end', () {
    final s = DeviceCalls.statsFor([
      call(CallType.outgoing, at(0), 0), // its idle was never heard
      call(CallType.outgoing, at(1), 60), // ends 10:02:10
    ], callEnds: [at(2, 10)]);
    expect(s.ringAllSeconds, 10);
    expect(s.lineSeconds, 70);
    expect(s.activeWorkSeconds, 2 * 60 + 10);
  });

  test('duration shows hours, minutes and seconds', () {
    expect(duration(0), '٠');
    expect(duration(45), '45 ث');
    expect(duration(125), '2 د 5 ث');
    expect(duration(3725), '1 س 2 د 5 ث');
  });

  test('only calls with leads count, and the end of a call with someone else never lengthens a lead call', () {
    CallLogEntry to(String n, CallType t, int start, int talk) => CallLogEntry(number: n, callType: t, timestamp: start, duration: talk);
    final rows = [
      to('01012345678', CallType.outgoing, at(0), 60), // a lead: ends 10:01:10
      to('01099999999', CallType.incoming, at(2), 600), // someone else: 10:02 to 10:12:05
      to('+201012345678', CallType.outgoing, at(30), 0), // the lead again, no answer, written another way
    ];
    final s = DeviceCalls.statsFor(rows, callEnds: [at(1, 10), at(12, 5), at(30, 20)], leads: {callKey('01012345678')});
    expect(s.outgoing, 2);
    expect(s.incoming, 0);
    expect(s.talkSeconds, 60);
    expect(s.activeWorkSeconds, 70 + 20); // the other call's 10 minutes are not work, and do not bridge the two
    expect(s.lineSeconds, 70 + 20);
    expect(s.incomingLineSeconds, 0);
  });
}
