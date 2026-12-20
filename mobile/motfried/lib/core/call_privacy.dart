import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';
import 'device_calls.dart';
import 'helpers.dart';
import 'session.dart';

/// Why marking a call or a number private did not go through.
class PrivacyRefused implements Exception {
  PrivacyRefused(this.message);
  final String message;
  @override
  String toString() => message;
}

/// Calls the rep marked private. They never leave the phone again, and the ones already sent are removed from the
/// company's log, but only when they matched no lead: a call with a lead is part of the work and always stays.
class CallPrivacy {
  static const _numbersKey = 'private_numbers_v1';
  static const _callsKey = 'private_calls_v1';
  static Set<String>? _numbers;
  static Set<int>? _calls;

  /// The last nine digits identify a number however it was dialled (+20, 0 or nothing in front).
  static String key(String? phone) => callKey(phone);

  /// Another account signed in on this phone (Session.claimFor): the lists are read again from storage.
  static void reset() {
    _numbers = null;
    _calls = null;
  }

  static Future<void> _load() async {
    if (_numbers != null && _calls != null) return;
    final p = await SharedPreferences.getInstance();
    _numbers = (p.getStringList(_numbersKey) ?? const []).toSet();
    final cutoff = DateTime.now().subtract(const Duration(days: 30)).millisecondsSinceEpoch;
    // the phone only ever sends the last two days, so ids older than a month can go
    _calls = (p.getStringList(_callsKey) ?? const []).map(int.tryParse).whereType<int>().where((t) => t > cutoff).toSet();
    await _mirror(p);
  }

  /// The same two lists as plain comma-separated text, which the background upload (SyncWorker.kt) reads.
  static Future<void> _mirror(SharedPreferences p) async {
    await p.setString('private_numbers_csv', _numbers!.join(','));
    await p.setString('private_calls_csv', _calls!.join(','));
  }

  static Future<void> _save() async {
    final p = await SharedPreferences.getInstance();
    await p.setStringList(_numbersKey, _numbers!.toList());
    await p.setStringList(_callsKey, _calls!.map((e) => '$e').toList());
    await _mirror(p);
  }

  static Future<bool> isPrivate(int? callId, String? phone) async {
    await _load();
    return (callId != null && _calls!.contains(callId)) || _numbers!.contains(key(phone));
  }

  static Future<Set<String>> numbers() async {
    await _load();
    return {..._numbers!};
  }

  static Future<Set<int>> calls() async {
    await _load();
    return {..._calls!};
  }

  /// Sends what is not yet sent first, so a call with a lead is found on the server and refused here rather than
  /// hidden and lost as evidence. Needs the internet for that reason.
  static Future<int> _untrack(List<int> ids) async {
    try {
      await DeviceCalls.sync();
    } catch (_) {
      throw PrivacyRefused('يلزم اتصال بالإنترنت لتحديد المكالمة كخاصة');
    }
    final res = await Api.post('/call-log/untrack', {'deviceCallIds': ids});
    return (res['kept'] as num?)?.toInt() ?? 0;
  }

  static Future<void> markCall(int callId) async {
    await _load();
    if (await _untrack([callId]) > 0) throw PrivacyRefused('هذه المكالمة مع ليد أو لها تسجيل، فتبقى في سجل الشركة');
    _calls!.add(callId);
    await _save();
  }

  /// Every call with this number in the last two weeks, and every later one.
  static Future<void> markNumber(String phone) async {
    await _load();
    final k = key(phone);
    if (k.length < 6) throw PrivacyRefused('الرقم غير صالح');
    final rows = await DeviceCalls.since(DateTime.now().subtract(const Duration(days: 14)), onlyWorkLine: false);
    final ids = [for (final e in rows) if (key(e.number) == k && e.timestamp != null) e.timestamp!];
    var kept = 0;
    for (var i = 0; i < ids.length; i += 200) {
      kept += await _untrack(ids.skip(i).take(200).toList());
    }
    if (kept > 0) throw PrivacyRefused('هذا الرقم لديه مكالمات مع ليد، فلا يمكن اعتباره خاصًا');
    _numbers!.add(k);
    await _save();
  }

  static Future<void> unmarkNumber(String phone) async {
    await _load();
    _numbers!.remove(key(phone));
    await _save();
    // its calls of the last two weeks go up with the next upload
    await Session.rewindCallSync(DateTime.now().subtract(const Duration(days: 14)).millisecondsSinceEpoch);
  }

  static Future<void> unmarkCall(int callId) async {
    await _load();
    _calls!.remove(callId);
    await _save();
    await Session.rewindCallSync(callId - 60 * 1000);
  }
}
