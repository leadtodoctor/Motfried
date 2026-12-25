import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'dart:convert';
import 'dart:math';
import 'api.dart';
import 'models.dart';
import 'terms.dart';
import 'work_end.dart';

/// What the phone remembers between launches: the token, the rep's name, and the chosen work line.
class Session {
  static late SharedPreferences _p;
  static const _secure = MethodChannel('motfried/secure');

  static Future<void> init() async {
    _p = await SharedPreferences.getInstance();
    Api.token = await _readToken();
    // a build from before the encrypted store kept the token in plain preferences: moved once, then removed
    final legacy = _p.getString('token');
    if (legacy != null) {
      Api.token ??= legacy;
      if (await _writeToken(Api.token)) await _p.remove('token');
    }
    // the background upload (SyncWorker.kt) calls the same server
    await _p.setString('apiBase', apiBase);
    _entitlement = _loadEntitlement();
    _terms = Terms.fromJson(_p.getString('terms'));
  }

  // The working hours (سياسة المكالمات) ---------------
  // Sent with every lead read; outside them the call buttons are locked and results are refused by the server.
  static bool _callOpen = true;
  static String _callFrom = '';
  static String _callTo = '';
  static bool get callOpen => _callOpen;
  /// The calling hours ("HH:mm"), empty until the server sent them.
  static String get callFrom => _callFrom;
  static String get callTo => _callTo;
  static String get closedHoursText =>
      _callFrom.isEmpty ? 'خارج مواعيد العمل' : 'خارج مواعيد العمل؛ الاتصال من $_callFrom إلى $_callTo';
  static void setCallWindow(dynamic j) {
    if (j is! Map) return;
    _callOpen = j['open'] != false;
    _callFrom = '${j['from'] ?? ''}';
    _callTo = '${j['to'] ?? ''}';
    WorkEnd.update(j); // the countdown and the alarm before closing time
  }

  // The company's words ---------------
  static Terms _terms = Terms();
  static Terms get terms => _terms;
  static Future<void> saveTerms(Map<String, dynamic>? raw) async {
    if (raw == null) return;
    _terms = Terms(raw);
    await _p.setString('terms', _terms.toJson());
  }

  // The company's own lead statuses (the end-of-call buttons) ---------------
  static List<CompanyStatus>? _statuses;
  static List<CompanyStatus> get statuses => _statuses ??= _loadStatuses();
  static List<CompanyStatus> _loadStatuses() {
    final s = _p.getString('statuses');
    if (s == null) return const [];
    try {
      return [for (final e in jsonDecode(s) as List) CompanyStatus(Map<String, dynamic>.from(e as Map))];
    } catch (_) {
      return const [];
    }
  }
  static Future<void> saveStatuses(dynamic raw) async {
    if (raw is! List) return;
    _statuses = [for (final e in raw) if (e is Map) CompanyStatus(Map<String, dynamic>.from(e))];
    await _p.setString('statuses', jsonEncode(raw));
  }

  /// The session token lives encrypted on the Android side (TokenStore.kt); [Api.token] is its copy in memory.
  static String? get token => Api.token;

  static Future<String?> _readToken() async {
    try {
      return await _secure.invokeMethod<String>('getToken');
    } catch (_) {
      return null; // no native side (tests): only the legacy key can hold one
    }
  }

  static Future<bool> _writeToken(String? token) async {
    try {
      await _secure.invokeMethod('setToken', {'token': token});
      return true;
    } catch (_) {
      return false;
    }
  }
  static String get name => _p.getString('name') ?? '';
  static String get companyName => _p.getString('company') ?? '';
  static bool get signedIn => token != null;
  /// The rep chose which SIM lines the app may read: one of them, or both. Until then no call is read.
  static bool get workLineChosen => (_p.getBool('workLineChosen') ?? false) && workLines.isNotEmpty;
  /// The allowed lines, kept as comma-separated text, which the Android side reads too (WorkLines.kt).
  static List<String> get workLines => (_p.getString('workLine') ?? '').split(',').where((s) => s.isNotEmpty).toList();
  /// The line the app calls from; null when both are allowed (the phone then uses its own default, or asks).
  static String? get dialLine => workLines.length == 1 ? workLines.first : null;

  // Entitlement ---------------
  static Entitlement? _entitlement;
  static Entitlement? get entitlement => _entitlement;
  static bool get canWork => _entitlement?.canWork ?? true;
  static bool get isReadOnly => _entitlement?.readOnly ?? false;
  static bool get canRead => _entitlement?.canRead ?? true;
  static String? get subState => _entitlement?.state;
  static String? get planName => _entitlement?.planName;
  static DateTime? get graceUntil => DateTime.tryParse(_entitlement?.graceUntil ?? '');
  static DateTime? get trialEndsAt => DateTime.tryParse(_entitlement?.trialEndsAt ?? '');

  static Entitlement? _loadEntitlement() {
    final raw = _p.getString('entitlement');
    if (raw == null) return null;
    try {
      return Entitlement(Map<String, dynamic>.from(jsonDecode(raw) as Map));
    } catch (_) {
      return null;
    }
  }

  static Future<void> updateEntitlement(Entitlement ent) async {
    _entitlement = ent;
    await _p.setString('entitlement', jsonEncode(ent.toJson()));
  }

  static Future<void> saveEntitlement(Map<String, dynamic>? j) async {
    if (j == null) {
      _entitlement = null;
      await _p.remove('entitlement');
    } else {
      await updateEntitlement(Entitlement(Map<String, dynamic>.from(j)));
    }
  }

  static Future<void> save({required String token, required String name, String? company}) async {
    Api.token = token;
    // where the encrypted store cannot be reached (an old native side), the token is kept as before
    if (!await _writeToken(token)) await _p.setString('token', token);
    await _p.setString('apiBase', apiBase);
    await _p.setString('name', name);
    if (company != null) await _p.setString('company', company);
  }

  /// The rep's own choice of order, kept apart for each page: oldest first or newest first. Turning it on one page
  /// leaves the others as they were. A page not turned yet starts in its own order: the logs, the bookings and
  /// «تم الكشف» newest first, the rest (the follow-ups due later among them) oldest first.
  static bool newestFirstIn(String page) => _p.getBool('newestFirst.$page') ?? _newestByDefault(page);
  static bool _newestByDefault(String page) =>
      const {'leads-log', 'leads-today', 'lead-log', 'calls', 'followups-bookings', 'followups-examined'}.contains(page) || page.startsWith('examined-');
  static Future<void> setNewestFirstIn(String page, bool v) => _p.setBool('newestFirst.$page', v);
  /// A list given oldest first, in the order the rep chose on that page.
  static List<T> inOrder<T>(String page, Iterable<T> oldestFirst) => newestFirstIn(page) ? oldestFirst.toList().reversed.toList() : oldestFirst.toList();

  static Future<void> setWorkLines(Iterable<String> ids) async {
    final added = ids.any((id) => !workLines.contains(id));
    await _p.setBool('workLineChosen', true);
    await _p.setString('workLine', ids.join(','));
    // calls already on a newly chosen line go up with the next upload
    if (added) await rewindCallSync(DateTime.now().subtract(const Duration(days: 2)).millisecondsSinceEpoch);
  }

  /// Work recorded on this phone that has not reached the server yet, and the rep's own privacy choices. They belong to
  /// the account that made them ([_ownerKey]), so signing out or an expired session never throws them away: the same
  /// account signing in again sends them. Another account signing in on the phone drops them ([claimFor]).
  static const accountData = [
    'resultOutbox', // call results recorded offline (ResultOutbox)
    'recording_queue_v1', // recordings waiting to upload (RecordingQueue)
    'private_numbers_v1', 'private_calls_v1', 'private_numbers_csv', 'private_calls_csv', // CallPrivacy, and SyncWorker.kt's copy
    'callSyncFrom', 'callSyncPoint', // where the call-log upload stopped: kept so private calls are not re-read from two days back
  ];
  static const _ownerKey = 'dataOwner';
  /// The phone's own settings, kept for whoever signs in next.
  static const _phoneKeys = ['workLine', 'workLineChosen', 'lastPhone', 'autostartDone', 'deviceId', 'lookAccent', 'lookDark', 'whatsappPackage', 'updateShownAt'];

  /// Called by the in-memory caches (RecordingQueue, CallPrivacy) so a change of account starts them afresh.
  static final List<void Function()> onAccountChange = [];

  /// Signing in as [owner] ("userId:companyId"): what another account left waiting on this phone is dropped, so it is
  /// never sent under this account's name. The lines the other rep allowed go too: this one is asked for their own.
  static Future<void> claimFor(String owner) async {
    final had = _p.getString(_ownerKey);
    if (had != null && had != owner) {
      for (final k in [...accountData, 'workLine', 'workLineChosen']) {
        await _p.remove(k);
      }
      for (final f in onAccountChange) {
        f();
      }
    }
    await _p.setString(_ownerKey, owner);
  }

  /// Ends the session on this phone: the account's own details go; the phone's settings and the account's unsent work
  /// ([accountData]) stay.
  static Future<void> clear() async {
    Api.token = null;
    await _writeToken(null);
    final keep = {..._phoneKeys, ...accountData, _ownerKey};
    for (final k in _p.getKeys().toList()) {
      if (!keep.contains(k)) await _p.remove(k);
    }
    _entitlement = null;
    _statuses = null;
    _terms = Terms();
  }

  /// The leads the app has listed, so the background check announces only leads that arrived without the rep drawing
  /// them (SyncWorker.kt reads it). Kept as plain comma-separated text.
  static Future<void> saveKnownLeads(Iterable<int> ids) async {
    final prev = (_p.getString('known_leads_csv') ?? '').split(',').where((s) => s.isNotEmpty).toSet();
    await _p.setString('known_leads_csv', {...ids.map((e) => '$e'), ...prev}.take(2000).join(','));
  }

  /// This phone's id for the one-phone-per-account rule: made once, kept through sign-out (it names the phone, not the
  /// person). Random, so it says nothing about the phone itself.
  static Future<String> deviceId() async {
    final have = _p.getString('deviceId');
    if (have != null && have.length >= 16) return have;
    final r = Random.secure();
    final id = List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
    await _p.setString('deviceId', id);
    return id;
  }

  /// The rep said they turned on the maker's auto-start switch (Android cannot tell). Kept through sign-out: it is the phone's.
  static bool get autostartDone => _p.getBool('autostartDone') ?? false;
  static Future<void> setAutostartDone() => _p.setBool('autostartDone', true);

  /// When the background upload last ran (written by SyncWorker.kt, so read fresh from disk).
  static Future<DateTime?> backgroundSyncAt() async {
    await _p.reload();
    final ms = _p.getInt('backgroundSyncAt');
    return ms == null ? null : DateTime.fromMillisecondsSinceEpoch(ms);
  }

  /// Whether the rep accepted the call-recording notice on this phone (asked again after signing out).
  static bool get recordingConsent => _p.getBool('recordingConsent') ?? false;
  static Future<void> setRecordingConsent() => _p.setBool('recordingConsent', true);

  /// «تسجيل المكالمات» in the company settings (from the login and every terms refresh). Off: the company records no
  /// calls, so the app looks for no recording, uploads none and asks for no recording notice. On until the server says.
  static bool get callRecording => _p.getBool('callRecording') ?? true;
  static Future<void> saveCallRecording(dynamic v) async {
    if (v is bool) await _p.setBool('callRecording', v); // an older server sends nothing: kept as it was
  }

  /// «الخطة العلاجية» in the company settings (from the login and every terms refresh): on, the follow-ups list offers
  /// «بدأ الخطة العلاجية» beside «تم الكشف». Off until the server says.
  static bool get planFollowup => _p.getBool('planFollowup') ?? false;
  static Future<void> savePlanFollowup(dynamic v) async {
    if (v is bool) await _p.setBool('planFollowup', v);
  }

  /// When the last successful call-log upload ran (ms since epoch); the next one starts from a little before it,
  /// so calls made while the app stayed closed for days still reach the server. Cleared on sign-out.
  static int? get callSyncFrom => _p.getInt('callSyncFrom');

  /// When the rep joined this company (ms since epoch), from the server. The phone's call log also holds calls made
  /// before that, for another account or company on the same phone (a reinstall, an earlier employer): the app never
  /// shows, counts or uploads those, and the server refuses them too. Cleared on sign-out.
  static int? get joinedAt => _p.getInt('joinedAt');
  static Future<void> saveJoinedAt(dynamic v) async {
    final n = v is num ? v.toInt() : int.tryParse('${v ?? ''}');
    if (n != null && n > 0) {
      await _p.setInt('joinedAt', n);
    } else {
      await _p.remove('joinedAt');
    }
  }

  /// The earliest call the app reads from the phone's log: the joining time, less ten minutes for a phone clock that
  /// runs a little behind the server's (the same slack the server gives).
  static DateTime? get callsFloor {
    final j = joinedAt;
    return j == null ? null : DateTime.fromMillisecondsSinceEpoch(j - 10 * 60 * 1000);
  }
  /// Where the next upload reads from (see DeviceCalls._syncPoint), written with [callSyncFrom]; when the phone could not
  /// say, it is removed and the next upload reaches six hours back from [callSyncFrom] as before.
  static int? get callSyncPoint => _p.getInt('callSyncPoint');
  /// The next upload reads again from [ms] (a call no longer private, a new work line): with only two minutes of overlap,
  /// nothing older would be sent again by itself.
  static Future<void> rewindCallSync(int ms) async {
    final at = callSyncPoint ?? callSyncFrom;
    if (at != null && at <= ms) return;
    await _p.setInt('callSyncPoint', ms);
  }
  static Future<void> setCallSyncFrom(int ms, [int? point]) async {
    await _p.setInt('callSyncFrom', ms);
    if (point == null) {
      await _p.remove('callSyncPoint');
    } else {
      await _p.setInt('callSyncPoint', point);
    }
  }

  /// The phone number last used to sign in on this device (kept through sign-out and an expired session).
  static String get lastPhone => _p.getString('lastPhone') ?? '';
  static Future<void> saveLastPhone(String phone) async {
    if (phone.trim().isNotEmpty) await _p.setString('lastPhone', phone.trim());
  }
}
