import 'dart:async';
import 'dart:ui' show FontFeature;
import 'package:flutter/material.dart';
import 'shell.dart';
import '../core/api.dart';
import '../core/app_update.dart';
import '../core/device_calls.dart';
import '../core/device_status.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/motion.dart';
import '../widgets/work_end_banner.dart';
import '../core/recording_uploader.dart';
import '../core/result_outbox.dart';
import '../core/phone_setup.dart';
import 'phone_setup_screen.dart';
import 'feedback_screen.dart';
import 'lead_work_screen.dart';
import '../core/auto_recordings.dart';
import '../core/recording_consent.dart';
import '../widgets/auto_record_help.dart';

/// Home: the shift at a glance. A ring for today's target, the phone's own call numbers, the way into the work, and
/// anything that needs fixing before the calls can count.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.onGoLeads, this.onOpenProfile, this.onLeadCount, this.workListOpen});
  final VoidCallback onGoLeads;
  /// True once the work tab is built: it fetches /leads itself and hands the count over, so home does not fetch it too.
  final bool Function()? workListOpen;
  final VoidCallback? onOpenProfile;
  final ValueChanged<int>? onLeadCount;
  @override
  State<HomeScreen> createState() => HomeScreenState();
}

class HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  /// Back from a lead opened here, the screen is where the rep left it.
  final _place = ListPlace();
  DayStats _stats = DayStats();
  Target? _target;
  int _bookings = 0;
  int _leads = 0;
  /// The last leads worked today («آخر نشاط»).
  List<Lead> _recent = [];
  bool _perm = true;
  bool _loading = true;
  String? _error;
  final List<int> _week = List.filled(7, 0);
  /// Call results saved offline: waiting to be sent, and ones the server refused.
  int _queued = 0;
  int _queueFailed = 0;
  /// Phone settings still missing for the background work (0 when ready or unknown).
  int _setupMissing = 0;
  /// The CRM Admin's notes on the rep's calls not opened yet.
  int _notes = 0;
  /// A second look for the last call's recording, once the dialer has finished writing it.
  Timer? _again;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  @override
  void dispose() {
    _again?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    _place.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      // back from every call: the whole home (the call log, the upload, the recordings) at most once in 20 s
      if (DateTime.now().difference(_loadedAt) > const Duration(seconds: 20)) _load(resumed: true);
      // back from a call: the dialer may still be writing its recording, so look again shortly and upload it
      _again?.cancel();
      _again = Timer(const Duration(seconds: 30), () => RecordingUploader.run().catchError((_) => 0).then((_) {
            if (mounted) setState(() {});
          }));
    }
  }

  Future<void> _flushOutbox() async {
    await ResultOutbox.flush().catchError((_) => 0);
    final p = await ResultOutbox.pendingCount();
    final f = await ResultOutbox.failedCount();
    if (mounted) setState(() {
          _queued = p;
          _queueFailed = f;
        });
  }

  Future<void> _showFailed() async {
    final items = (await ResultOutbox.all()).where((i) => i.error != null).toList();
    if (!mounted) return;
    await showModalBottomSheet<void>(
      context: context,
      backgroundColor: Pal.card,
      builder: (c) => SafeArea(
        child: ListView(shrinkWrap: true, padding: const EdgeInsets.all(16), children: [
          const Text('نتائج لم يقبلها الخادم', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
          const SizedBox(height: 4),
          Text('سجّلها من جديد من صفحة ${Terms.al(Session.terms.client)}، ثم احذفها من هنا.', style: TextStyle(color: Pal.muted, fontSize: 13)),
          const SizedBox(height: 8),
          for (final i in items)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(i.leadName.isEmpty ? '${Session.terms.lead} ${i.leadId}' : i.leadName),
              subtitle: Text(i.error ?? '', style: TextStyle(color: Pal.error, fontSize: 12)),
              onTap: () {
                Navigator.pop(c);
                Navigator.push(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: i.leadId)));
              },
              trailing: IconButton(
                tooltip: 'حذف',
                icon: const Icon(Icons.delete_outline),
                onPressed: () async {
                  await ResultOutbox.dismiss(i.id);
                  if (c.mounted) Navigator.pop(c);
                  _flushOutbox();
                },
              ),
            ),
        ]),
      ),
    );
  }

  Future<void> _loadSetup() async {
    final s = await PhoneSetup.state();
    if (mounted) setState(() => _setupMissing = s?.missing ?? 0);
  }

  /// When home last loaded in full, and whether a load is running (a second one waits for the next time).
  DateTime _loadedAt = DateTime.fromMillisecondsSinceEpoch(0);
  bool _loadRunning = false;

  Future<void> _load({bool resumed = false}) async {
    if (_loadRunning) return;
    _loadRunning = true;
    _loadedAt = DateTime.now();
    try {
      await _loadAll(resumed: resumed);
    } finally {
      _loadRunning = false;
    }
  }

  /// When today's numbers were last sent for the dashboard: at most once in two minutes from here.
  DateTime _statsPushedAt = DateTime.fromMillisecondsSinceEpoch(0);

  /// [resumed]: back in the app (usually from a call). The recordings are looked for 30 s later (the dialer is still
  /// writing the file), not now as well, and the lead list is not fetched when the work tab already holds it.
  Future<void> _loadAll({bool resumed = false}) async {
    final withLeads = !(widget.workListOpen?.call() ?? false);
    _flushOutbox();
    _loadSetup();
    unreadCallNotes().then((n) { if (mounted) setState(() => _notes = n); });
    try {
      final perm = await DeviceCalls.hasPermission();
      DayStats stats = DayStats();
      final week = List.filled(7, 0);
      if (perm) {
        final today = DeviceCalls.startOfToday();
        final rows = await DeviceCalls.since(today.subtract(const Duration(days: 6)));
        // only calls with leads count (a call with anyone else is no work for the company)
        final leads = await DeviceCalls.leadNumbers(rows.map((e) => e.number));
        stats = DeviceCalls.statsFor(rows.where((e) => (e.timestamp ?? 0) >= today.millisecondsSinceEpoch).toList(), leads: leads);
        for (final e in rows) {
          if (!leads.contains(callKey(e.number))) continue;
          final d = DateTime.fromMillisecondsSinceEpoch(e.timestamp ?? 0);
          final diff = today.difference(DateTime(d.year, d.month, d.day)).inDays;
          if (diff >= 0 && diff < 7 && DeviceCalls.direction(e.callType) == 'outbound') week[6 - diff]++;
        }
      }
      final results = await Future.wait([
        Api.get('/my/target'),
        Api.get('/my/bookings-made'),
        Api.get('/leads/history?pageSize=3').catchError((_) => <String, dynamic>{}),
        if (withLeads) Api.get('/leads'),
      ]);
      if (perm) {
        if (DateTime.now().difference(_statsPushedAt) > const Duration(minutes: 2)) {
          _statsPushedAt = DateTime.now();
          DeviceCalls.pushDailyStats().catchError((_) {});
          DeviceCalls.pushYesterdayOnce();
        }
        // both run in the background; the card below shows how they went once they finish
        DeviceCalls.sync().catchError((_) => 0).then((_) { if (mounted) setState(() {}); });
        // the one-time notice before recordings leave the phone; without it nothing is uploaded automatically
        if (!Session.recordingConsent && mounted) await RecordingConsent.ensure(context);
        if (!resumed) {
          RecordingUploader.run().catchError((_) => 0).then((_) {
            DeviceStatus.report();
            if (mounted) setState(() {});
          });
        }
      }
      if (!mounted) return;
      final leads = withLeads ? (results[3]['leads'] as List?) ?? const [] : null;
      // the work tab may not be built yet: the background check still learns which leads the rep has seen
      if (leads != null) Session.saveKnownLeads(_ids(leads));
      setState(() {
        _perm = perm;
        _stats = stats;
        for (var i = 0; i < 7; i++) {
          _week[i] = week[i];
        }
        _target = Target(results[0]);
        _bookings = (results[1]['count'] as num?)?.toInt() ?? 0;
        if (leads != null) _leads = leads.length;
        _recent = Session.inOrder('home', ((results[2]['leads'] as List?) ?? const []).map((e) => Lead(Map<String, dynamic>.from(e as Map))).toList().reversed);
        _loading = false;
        _error = null;
      });
      if (leads != null) widget.onLeadCount?.call(_leads);
    } catch (e) {
      if (mounted) setState(() {
            _loading = false;
            _error = errorText(e);
          });
    }
  }

  /// Only the lead numbers (in hand, today's bookings, the last worked), not the whole home: after a pull on the work tab,
  /// or when the server says the leads changed (a status set in the dashboard, a lead taken back to the pool).
  /// [withLeads] false: the work tab is fetching the list already and hands the count over ([showLeadCount]).
  Future<void> refreshLeads({bool withLeads = true}) async {
    try {
      final r = await Future.wait([
        Api.get('/my/bookings-made'),
        Api.get('/leads/history?pageSize=3').catchError((_) => <String, dynamic>{}),
        if (withLeads) Api.get('/leads'),
      ]);
      if (!mounted) return;
      final leads = withLeads ? (r[2]['leads'] as List?) ?? const [] : null;
      if (leads != null) Session.saveKnownLeads(_ids(leads));
      setState(() {
        if (leads != null) _leads = leads.length;
        _bookings = (r[0]['count'] as num?)?.toInt() ?? _bookings;
        _recent = Session.inOrder('home', ((r[1]['leads'] as List?) ?? const []).map((e) => Lead(Map<String, dynamic>.from(e as Map))).toList().reversed);
      });
      if (leads != null) widget.onLeadCount?.call(_leads);
    } catch (_) {}
  }

  /// The number of leads in hand, as the work tab just fetched it.
  void showLeadCount(int n) {
    if (mounted && n != _leads) setState(() => _leads = n);
  }

  /// The ids of a /leads list, for the background check's «new leads» notice (Session.saveKnownLeads).
  static Iterable<int> _ids(List<dynamic> leads) => leads.whereType<Map>().map((l) => (l['id'] as num?)?.toInt()).whereType<int>();

  Future<void> _askPermission() async {
    final ok = await DeviceCalls.request();
    if (!ok && mounted) toast(context, 'بدون إذن سجل المكالمات لا يمكننا احتساب عملك');
    _load();
  }

  bool _syncing = false;

  /// Sends the call log and the recordings now, and shows what happened.
  Future<void> _syncNow() async {
    setState(() => _syncing = true);
    try {
      await DeviceCalls.sync();
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    await RecordingUploader.run().catchError((_) => 0);
    if (mounted) setState(() => _syncing = false);
  }

  String _hm(DateTime t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';

  /// Whether the calls and their recordings reached the company: what the rep (and whoever helps them) checks first.
  Widget _syncCard() {
    final rec = RecordingUploader.last;
    final logLine = DeviceCalls.lastSyncError != null
        ? 'سجل المكالمات: تعذّر الرفع - ${DeviceCalls.lastSyncError}'
        : DeviceCalls.lastSyncAt == null
            ? 'سجل المكالمات: جارٍ الرفع…'
            : 'سجل المكالمات: رُفع ${_hm(DeviceCalls.lastSyncAt!)} (${DeviceCalls.lastSyncSent} مكالمة)';
    final recLine = rec == null ? 'التسجيلات: جارٍ البحث…' : 'التسجيلات: ${rec.summary}';
    final skipLine = DeviceCalls.lastSkipNote;
    final recBad = rec != null && (!rec.allowed || rec.folders == 0 || rec.files == 0 || rec.failed > 0);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            const Expanded(child: Text('رفع المكالمات للشركة', style: TextStyle(fontWeight: FontWeight.w700))),
            TextButton.icon(onPressed: _syncing ? null : _syncNow, icon: const Icon(Icons.sync, size: 18), label: Text(_syncing ? 'جارٍ الرفع…' : 'ارفع الآن')),
          ]),
          Text(logLine, style: TextStyle(color: DeviceCalls.lastSyncError != null ? Pal.error : Pal.muted, fontSize: 13)),
          if (skipLine != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(skipLine, style: TextStyle(color: Pal.warn, fontSize: 12.5, height: 1.5))),
          const SizedBox(height: 4),
          Text(recLine, style: TextStyle(color: recBad || AutoRecordings.missing > 0 ? Pal.warn : Pal.muted, fontSize: 13)),
          if (AutoRecordings.missing > 0 || (rec != null && rec.folders == 0))
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton.icon(
                onPressed: () => AutoRecordHelp.show(context),
                icon: const Icon(Icons.mic_none, size: 18),
                label: const Text('كيف أفعّل التسجيل التلقائي؟'),
              ),
            ),
        ]),
      ),
    );
  }

  /// A span of seconds as large numbers with small unit letters: «1 س 05 د 09 ث», «12 د 34 ث», «40 ث».
  /// With a minutes [target], a thin bar under it shows how far the talk time has come.
  Widget _clock(int seconds, {int? target, double size = 18}) {
    final h = seconds ~/ 3600, m = (seconds % 3600) ~/ 60, sec = seconds % 60;
    final big = TextStyle(fontSize: size, fontWeight: FontWeight.w800, color: Pal.heading, fontFeatures: const [FontFeature.tabularFigures()]);
    final unit = TextStyle(fontSize: size * 0.62, fontWeight: FontWeight.w700, color: Pal.muted);
    String two(int v) => v.toString().padLeft(2, '0');
    final parts = <InlineSpan>[
      if (h > 0) ...[TextSpan(text: '$h', style: big), TextSpan(text: ' س  ', style: unit)],
      if (h > 0 || m > 0) ...[TextSpan(text: h > 0 ? two(m) : '$m', style: big), TextSpan(text: ' د  ', style: unit)],
      TextSpan(text: (h > 0 || m > 0) ? two(sec) : '$sec', style: big),
      TextSpan(text: ' ث', style: unit),
    ];
    final text = Text.rich(TextSpan(children: parts), maxLines: 1, softWrap: false);
    if (target == null || target <= 0) return FittedBox(fit: BoxFit.scaleDown, alignment: AlignmentDirectional.centerStart, child: text);
    final p = (seconds / (target * 60)).clamp(0.0, 1.0);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
      FittedBox(fit: BoxFit.scaleDown, alignment: AlignmentDirectional.centerStart, child: text),
      const SizedBox(height: 4),
      ClipRRect(
        borderRadius: BorderRadius.circular(99),
        child: LinearProgressIndicator(value: p, minHeight: 4, backgroundColor: Pal.high, color: p >= 1 ? Pal.teal : Pal.accent),
      ),
    ]);
  }

  /// A count, and under it a thin bar toward its [target] when one is set.
  Widget _countBar(int value, int? target) {
    if (target == null || target <= 0) return CountUp(value);
    final p = (value / target).clamp(0.0, 1.0);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
      CountUp(value),
      const SizedBox(height: 4),
      ClipRRect(
        borderRadius: BorderRadius.circular(99),
        child: LinearProgressIndicator(value: p, minHeight: 4, backgroundColor: Pal.high, color: p >= 1 ? Pal.teal : Pal.accent),
      ),
    ]);
  }

  /// The day's time, beside the counts: time on the line (ring + talk), actual work time, and the average answered call.
  /// Built from the same lead-only day as every other number on the card.
  Widget _timeStrip() {
    final picked = _stats.answered + _stats.incoming;
    final avg = picked == 0 ? 0 : (_stats.talkSeconds / picked).round();
    Widget tile(IconData icon, String label, int seconds, Color color) => Expanded(
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
            decoration: BoxDecoration(color: Pal.card, borderRadius: BorderRadius.circular(14), border: Border.all(color: Pal.border)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Icon(icon, size: 14, color: color),
                const SizedBox(width: 4),
                Expanded(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: Pal.muted, fontSize: 11, fontWeight: FontWeight.w600))),
              ]),
              const SizedBox(height: 6),
              _clock(seconds, size: 15),
            ]),
          ),
        );
    return Row(children: [
      tile(Icons.phone_in_talk_rounded, 'على الخط', _stats.lineSeconds, Pal.teal),
      const SizedBox(width: 8),
      tile(Icons.schedule_rounded, 'وقت العمل', _stats.activeWorkSeconds, Pal.primary),
      const SizedBox(width: 8),
      tile(Icons.av_timer_rounded, 'متوسط المكالمة', avg, Pal.accent),
    ]);
  }

  /// «تفاصيل»: the day's time on the line, actual work time and average call, in a sheet over the home screen.
  void _showTimes() {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (_) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 20),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('تفاصيل وقت اليوم', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16, color: Pal.heading)),
            const SizedBox(height: 4),
            Text('من مكالماتك مع ${Terms.al(Session.terms.leads)} اليوم', style: TextStyle(color: Pal.muted, fontSize: 12)),
            const SizedBox(height: 14),
            _timeStrip(),
          ]),
        ),
      ),
    );
  }

  String get _greeting {
    final h = DateTime.now().hour;
    return h < 12 ? 'صباح الخير' : 'مساء الخير';
  }

  Widget _miniStat(IconData icon, String label, Widget value, Color color) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 7),
        child: Row(children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(color: color.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(10)),
            child: Icon(icon, size: 18, color: color),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(label, style: TextStyle(color: Pal.muted, fontSize: 12)),
              DefaultTextStyle.merge(style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: Pal.heading, fontFeatures: [FontFeature.tabularFigures()]), child: value),
            ]),
          ),
        ]),
      );

  Widget _alert({required IconData icon, required Color color, required String title, String? sub, required String action, required VoidCallback onTap}) => Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.fromLTRB(14, 12, 8, 12),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.10),
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: color.withValues(alpha: 0.35)),
        ),
        child: Row(children: [
          Icon(icon, color: color),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: const TextStyle(fontWeight: FontWeight.w800)),
              if (sub != null) Text(sub, style: TextStyle(color: Pal.muted, fontSize: 12)),
            ]),
          ),
          TextButton(onPressed: onTap, child: Text(action, style: TextStyle(color: color))),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final t = _target;
    final callsT = t?.callsTarget;
    final minsT = t?.minutesTarget;
    final callsP = (callsT == null || callsT == 0) ? null : (_stats.outgoing / callsT).clamp(0.0, 1.0);
    final minsP = (minsT == null || minsT == 0) ? null : (_stats.talkSeconds / (minsT * 60)).clamp(0.0, 1.0);
    // the ring follows the talk time with leads; the day is done only when every target set is met (calls and talk
    // minutes), as on the server
    final progress = minsP ?? 0.0;
    final hasTarget = callsP != null || minsP != null;
    final reached = hasTarget && (callsP == null || callsP >= 1) && (minsP == null || minsP >= 1);
    final dayP = [if (callsP != null) callsP, if (minsP != null) minsP].fold<double>(1, (a, b) => b < a ? b : a);
    final maxWeek = _week.fold<int>(1, (a, b) => b > a ? b : a);
    final name = Session.name.isEmpty ? 'أهلاً' : Session.name;
    final reduce = MediaQuery.of(context).disableAnimations;
    return SafeArea(
      child: RefreshIndicator(
        onRefresh: () async {
          // also pick up any word the company renamed in its dashboard
          context.findAncestorStateOfType<ShellState>()?.refreshCompany();
          await _load();
        },
        child: ListView(controller: _place.scroll, padding: const EdgeInsets.fromLTRB(16, 16, 16, 24), children: staggered([
          // who and when
          Row(children: [
            GestureDetector(onTap: widget.onOpenProfile, child: Avatar(name, size: 48)),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(_greeting, style: TextStyle(color: Pal.muted, fontSize: 13)),
                Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: Pal.heading)),
              ]),
            ),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(
                color: (Session.callOpen ? Pal.teal : Pal.warn).withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(99),
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                _LiveDot(color: Session.callOpen ? Pal.teal : Pal.warn, pulse: Session.callOpen && !reduce),
                const SizedBox(width: 6),
                Text(Session.callOpen ? 'وقت العمل' : 'خارج أوقات العمل',
                    style: TextStyle(color: Session.callOpen ? Pal.teal : Pal.warn, fontSize: 12, fontWeight: FontWeight.w700)),
              ]),
            ),
          ]),
          // the countdown to closing time (nothing outside the last minutes)
          const WorkEndBanner(padding: EdgeInsets.only(top: 12)),
          const SizedBox(height: 18),
          if (_error != null) ErrorBox(_error!, _load),
          if (_queued > 0)
            _alert(icon: Icons.cloud_upload_outlined, color: Pal.warn, title: '$_queued نتيجة محفوظة على الهاتف', sub: 'تُرسل تلقائيًا عند عودة الاتصال بالإنترنت', action: 'أرسل الآن', onTap: _flushOutbox),
          if (_queueFailed > 0)
            _alert(icon: Icons.error_outline, color: Pal.error, title: '$_queueFailed نتيجة رفضها الخادم', sub: 'سجّلها مرة أخرى من صفحة ${Terms.al(Session.terms.client)}', action: 'عرض', onTap: _showFailed),
          if (_setupMissing > 0)
            _alert(
              icon: Icons.settings_suggest_outlined,
              color: Pal.warn,
              title: 'أكمل تجهيز هاتفك',
              sub: 'متبقٍّ $_setupMissing ${_setupMissing == 1 ? 'خطوة' : 'خطوات'} ليستمر العمل والتطبيق مغلق',
              action: 'إكمال',
              onTap: () async {
                await Navigator.push(context, MaterialPageRoute(builder: (_) => const PhoneSetupScreen()));
                _loadSetup();
              },
            ),
          if (_notes > 0)
            _alert(
              icon: Icons.rate_review_outlined,
              color: Pal.primary,
              title: _notes == 1 ? 'ملاحظة جديدة من الإدارة' : '$_notes ملاحظات جديدة من الإدارة',
              sub: 'على مكالماتك المسجّلة',
              action: 'عرض',
              onTap: () async {
                await Navigator.push(context, MaterialPageRoute(builder: (_) => const FeedbackScreen()));
                _load();
              },
            ),
          if (!_perm)
            _alert(icon: Icons.phone_locked, color: Pal.warn, title: 'نحتاج إلى إذن سجل المكالمات', sub: 'لاحتساب مكالماتك وتثبيت نتائجها', action: 'اسمح', onTap: _askPermission),
          // the shift: target ring + the day's numbers
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(26),
              gradient: LinearGradient(begin: AlignmentDirectional.topStart, end: AlignmentDirectional.bottomEnd, colors: [Pal.heroTop, Pal.card]),
              border: Border.all(color: Pal.border),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(child: Text('حصيلة اليوم', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16, color: Pal.heading))),
                if (_loading) const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
                if (reached) Chip2('تحقّق الهدف', color: Pal.teal),
                // the day's other times (on the line, work time, average call) open in a sheet, not on the card
                TextButton.icon(
                  onPressed: _showTimes,
                  style: TextButton.styleFrom(visualDensity: VisualDensity.compact, padding: const EdgeInsets.symmetric(horizontal: 8)),
                  icon: const Icon(Icons.insights_rounded, size: 18),
                  label: const Text('تفاصيل'),
                ),
              ]),
              const SizedBox(height: 14),
              Row(children: [
                RingGauge(
                  value: progress,
                  size: 148,
                  color: reached ? Pal.teal : Pal.primaryFill,
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    // minutes large, seconds under them: «12 د» / «34 ث»
                    Text.rich(
                      TextSpan(children: [
                        TextSpan(text: '${_stats.talkSeconds ~/ 60}', style: TextStyle(fontSize: 38, fontWeight: FontWeight.w800, color: Pal.heading, height: 1, fontFeatures: const [FontFeature.tabularFigures()])),
                        TextSpan(text: ' د', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Pal.muted)),
                      ]),
                      maxLines: 1,
                    ),
                    const SizedBox(height: 2),
                    Text.rich(
                      TextSpan(children: [
                        TextSpan(text: (_stats.talkSeconds % 60).toString().padLeft(2, '0'), style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: Pal.accent, fontFeatures: const [FontFeature.tabularFigures()])),
                        TextSpan(text: ' ث', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Pal.muted)),
                      ]),
                      maxLines: 1,
                    ),
                    const SizedBox(height: 4),
                    Text(minsT == null ? 'وقت الكلام' : 'من $minsT دقيقة', style: TextStyle(color: Pal.muted, fontSize: 12)),
                  ]),
                ),
                const SizedBox(width: 16),
                Expanded(
                  child: Column(children: [
                    _miniStat(Icons.call_received_rounded, 'تم الرد', CountUp(_stats.answered), Pal.teal),
                    _miniStat(Icons.call_made_rounded, callsT == null ? 'مكالمة صادرة' : 'مكالمة من $callsT', _countBar(_stats.outgoing, callsT), Pal.accent),
                    _miniStat(Icons.event_available_rounded, Session.terms.bookings, CountUp(_bookings), Pal.primary),
                    _miniStat(Icons.trending_up_rounded, 'نسبة الرد', Text('${_stats.outgoing == 0 ? 0 : (_stats.answered * 100 / _stats.outgoing).round()}%'), Pal.teal),
                  ]),
                ),
              ]),
              if (hasTarget) ...[
                const SizedBox(height: 10),
                Text(_cheer(dayP, reached, callsDone: callsP == null ? null : callsP >= 1, minutesDone: minsP == null ? null : minsP >= 1), style: TextStyle(color: Pal.muted, fontSize: 13, fontWeight: FontWeight.w600)),
              ],
            ]),
          ),
          const SizedBox(height: 12),
          // the way into the work
          PressScale(
            child: Material(
              color: Pal.primaryFill,
              borderRadius: BorderRadius.circular(22),
              child: InkWell(
                borderRadius: BorderRadius.circular(22),
                onTap: widget.onGoLeads,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
                  child: Row(children: [
                    Container(
                      width: 44,
                      height: 44,
                      decoration: BoxDecoration(color: Pal.onPrimary.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(14)),
                      child: Icon(Icons.play_arrow_rounded, color: Pal.onPrimary, size: 28),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text('ابدأ العمل', style: TextStyle(color: Pal.onPrimary, fontWeight: FontWeight.w800, fontSize: 18)),
                        Text(_leads == 0 ? 'استلم ${Session.terms.leads} جديدة وابدأ الاتصال' : 'لديك $_leads ${Session.terms.lead} بانتظار اتصالك',
                            style: TextStyle(color: Pal.onPrimary.withValues(alpha: 0.75), fontSize: 13, fontWeight: FontWeight.w600)),
                      ]),
                    ),
                    Icon(Icons.arrow_back_rounded, color: Pal.onPrimary),
                  ]),
                ),
              ),
            ),
          ),
          const SectionTitle('آخر ٧ أيام'),
          Card(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 16, 12, 12),
              child: SizedBox(
                height: 120,
                child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  for (var i = 0; i < 7; i++)
                    Expanded(
                      child: Column(mainAxisAlignment: MainAxisAlignment.end, children: [
                        Text('${_week[i]}', style: TextStyle(fontSize: 11, color: i == 6 ? Pal.primary : Pal.muted, fontWeight: FontWeight.w700)),
                        const SizedBox(height: 4),
                        TweenAnimationBuilder<double>(
                          tween: Tween<double>(begin: 0, end: _week[i] / maxWeek),
                          duration: reduce ? Duration.zero : Duration(milliseconds: 700 + i * 70),
                          curve: kEaseOut,
                          builder: (context, v, _) => Container(
                            margin: const EdgeInsets.symmetric(horizontal: 6),
                            height: 6 + 66 * v,
                            decoration: BoxDecoration(
                              borderRadius: BorderRadius.circular(8),
                              gradient: i == 6
                                  ? LinearGradient(begin: Alignment.bottomCenter, end: Alignment.topCenter, colors: [Pal.primaryFill.withValues(alpha: 0.55), Pal.primaryFill])
                                  : null,
                              color: i == 6 ? null : Pal.high,
                            ),
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(_dayLetter(6 - i), style: TextStyle(fontSize: 11, color: Pal.muted)),
                      ]),
                    ),
                ]),
              ),
            ),
          ),
          const SectionTitle('آخر نشاط'),
          if (_recent.isEmpty)
            Padding(padding: const EdgeInsets.only(bottom: 4), child: Text('لا يوجد نشاط اليوم بعد', style: TextStyle(color: Pal.muted, fontSize: 13)))
          else
            Card(
              child: Column(children: [
                for (final (i, l) in _recent.indexed) ...[
                  if (i > 0) const Divider(height: 1, indent: 16, endIndent: 16),
                  ListTile(
                    dense: true,
                    onTap: l.mine
                        ? () async {
                            await _place.open(context, LeadWorkScreen(leadId: l.id), reload: _load);
                          }
                        : null,
                    leading: Icon(
                      l.status == 'no_answer' || l.status == 'new' ? Icons.call_made_rounded : (l.status == 'not_interested' || l.status == 'unreachable' ? Icons.call_missed_rounded : Icons.call_received_rounded),
                      color: statusColor(l.status),
                      size: 20,
                    ),
                    title: Text(l.displayName, style: const TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Align(alignment: AlignmentDirectional.centerStart, child: CopyPhone(l.phone, style: mono.copyWith(color: Pal.muted, fontSize: 12))),
                    trailing: Text(l.statusLabel, style: TextStyle(color: statusColor(l.status), fontSize: 12, fontWeight: FontWeight.w700)),
                  ),
                ],
              ]),
            ),
          if (_perm) ...[const SizedBox(height: 12), _syncCard()],
          const SizedBox(height: 16),
          // the build in hand, and a way to ask for a newer one after «لاحقًا»
          Center(child: Text('نسخة التطبيق $appVersionName', style: TextStyle(color: Pal.muted, fontSize: 12))),
          Center(child: TextButton(onPressed: () => AppUpdate.checkNow(context), child: const Text('تحقق من التحديث'))),
        ])),
      ),
    );
  }

  /// A calm word on the day's target, by how far along it is.
  String _cheer(double p, bool reached, {bool? callsDone, bool? minutesDone}) {
    if (reached) return 'أنهيت هدف اليوم، أحسنت 🎉';
    // one target met and the other not: say which is left, so the day does not look finished
    if (callsDone == true && minutesDone == false) return 'أتممت عدد المكالمات، بقيت دقائق الكلام ⏱️';
    if (minutesDone == true && callsDone == false) return 'أتممت دقائق الكلام، بقي عدد المكالمات 📞';
    if (p <= 0) return 'لنبدأ بهدوء، مكالمة بعد مكالمة ☕';
    if (p < 0.34) return 'بداية جيدة، استمر بالهدوء نفسه';
    if (p < 0.67) return 'قطعت نصف الطريق تقريبًا 👌';
    if (p < 0.9) return 'اقتربت كثيرًا، قليلًا وتنتهي ✨';
    return 'على بُعد مكالمات قليلة من الهدف 🏅';
  }

  /// The weekday's name, [ago] days back from today (اليوم for today).
  String _dayLetter(int ago) {
    if (ago == 0) return 'اليوم';
    const names = ['الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'];
    return names[DateTime.now().subtract(Duration(days: ago)).weekday - 1];
  }
}

/// A small status dot that breathes while calls are allowed.
class _LiveDot extends StatefulWidget {
  const _LiveDot({required this.color, required this.pulse});
  final Color color;
  final bool pulse;
  @override
  State<_LiveDot> createState() => _LiveDotState();
}

class _LiveDotState extends State<_LiveDot> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1400));

  @override
  void initState() {
    super.initState();
    if (widget.pulse) _c.repeat();
  }

  @override
  void didUpdateWidget(_LiveDot old) {
    super.didUpdateWidget(old);
    if (widget.pulse && !_c.isAnimating) _c.repeat();
    if (!widget.pulse && _c.isAnimating) _c.stop();
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => SizedBox(
        width: 14,
        height: 14,
        child: AnimatedBuilder(
          animation: _c,
          builder: (context, _) => Stack(alignment: Alignment.center, children: [
            if (widget.pulse)
              Container(
                width: 6 + 8 * _c.value,
                height: 6 + 8 * _c.value,
                decoration: BoxDecoration(shape: BoxShape.circle, color: widget.color.withValues(alpha: 0.4 * (1 - _c.value))),
              ),
            Container(width: 7, height: 7, decoration: BoxDecoration(shape: BoxShape.circle, color: widget.color)),
          ]),
        ),
      );
}
