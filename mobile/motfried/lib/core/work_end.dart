import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'session.dart';

/// How many minutes before the end of the working hours the rep is warned: the countdown at the top of the screens
/// and one system notification. Change it here only; every text is worked out from it.
const int workEndLeadMinutes = 15;

/// The end of the working hours, as the server sends it with every lead read (callWindow.closesAt). At closing time
/// the server returns the rep's «لم يرد» leads to the pool, so the rep is told [workEndLeadMinutes] before it: a live
/// countdown in the app ([WorkEndBanner]) and a notification from an Android alarm, which rings even with the app
/// closed (WorkEndAlarm.kt). An unrestricted account has no close and hears nothing.
class WorkEnd {
  static const _ch = MethodChannel('motfried/setup');

  /// Today's closing instant (UTC), or null (unrestricted, or an older server).
  static DateTime? _closesAt;

  /// The server's clock minus the phone's, so a phone set a few minutes off still counts down to the real close.
  static Duration _skew = Duration.zero;

  /// The alarm last asked of Android (phone-clock ms; 0 = none), so it is set again only when the close moves.
  static int? _alarmAt;

  /// Whether this run of the app saw the countdown, so «انتهى وقت العمل» shows only after it, not on every late open.
  static bool sawCountdown = false;

  /// Bumped when the window changes, so a banner already on screen picks it up.
  static final changes = ValueNotifier<int>(0);

  static Duration get lead => const Duration(minutes: workEndLeadMinutes);

  /// The moment by the server's clock.
  static DateTime get now => DateTime.now().toUtc().add(_skew);

  /// Time left until the close, or null when there is none to count down to.
  static Duration? get remaining {
    final c = _closesAt;
    return c == null ? null : c.difference(now);
  }

  /// Reads `closesAt` and `serverNow` from a callWindow (Session.setCallWindow) and keeps the alarm in step.
  static void update(Map j) {
    final DateTime? closes = j['unrestricted'] == true ? null : DateTime.tryParse('${j['closesAt'] ?? ''}')?.toUtc();
    final server = DateTime.tryParse('${j['serverNow'] ?? ''}')?.toUtc();
    if (server != null) {
      final skew = server.difference(DateTime.now().toUtc());
      // a slow answer is not a wrong clock: only a real gap is corrected
      _skew = skew.abs() > const Duration(seconds: 20) ? skew : Duration.zero;
    }
    final changed = closes != _closesAt;
    _closesAt = closes;
    if (changed) changes.value++;
    _scheduleAlarm();
  }

  /// Signing out: the next account starts clean (the native alarm is removed with the background work).
  static void forget() {
    _closesAt = null;
    _alarmAt = null;
    sawCountdown = false;
    changes.value++;
  }

  /// "١٥ دقيقة", "١٠ دقائق", "دقيقتان"… in Arabic-Indic digits, as a phrase after «تبقّت».
  static String minutesPhrase(int n) {
    String digits(int v) => v.toString().split('').map((d) => '٠١٢٣٤٥٦٧٨٩'[int.parse(d)]).join();
    if (n == 1) return 'دقيقة واحدة';
    if (n == 2) return 'دقيقتان';
    if (n >= 3 && n <= 10) return '${digits(n)} دقائق';
    return '${digits(n)} دقيقة';
  }

  static String get _clients => Session.terms.clients;

  static const title = 'اقترب انتهاء وقت العمل';

  /// The countdown's text, [left] being "mm:ss".
  static String countdownText(String left) =>
      'يتبقى $left على انتهاء وقت العمل. بعد انتهائه يعود $_clients الذين لم يردّوا إلى النظام تلقائيًا، فأنهِ مكالماتك وسجّل نتائجها الآن.';

  static String get endedText => 'انتهى وقت العمل؛ سيعود $_clients الذين لم يردّوا إلى النظام.';

  static String get notificationText =>
      'تبقّت ${minutesPhrase(workEndLeadMinutes)} على انتهاء وقت العمل، وبعدها يعود $_clients الذين لم يردّوا إلى النظام. أنهِ مكالماتك وسجّل نتائجها.';

  /// One alarm, today at close − lead (phone clock). None when there is no close or that moment has passed; Android
  /// replaces the one before, so at most one is ever set.
  static Future<void> _scheduleAlarm() async {
    if (!Platform.isAndroid) return;
    final c = _closesAt;
    final closeMs = c == null ? 0 : c.subtract(_skew).millisecondsSinceEpoch;
    final atMs = c == null ? 0 : closeMs - lead.inMilliseconds;
    final want = atMs > DateTime.now().millisecondsSinceEpoch ? atMs : 0;
    if (want == _alarmAt) return;
    _alarmAt = want;
    try {
      await _ch.invokeMethod('workEndAlarm', {
        'at': want,
        'close': closeMs,
        'title': title,
        'body': notificationText,
      });
    } catch (_) {
      _alarmAt = null; // an older native side: tried again at the next read
    }
  }
}
