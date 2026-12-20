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

/// Home: the shift at a glance, kept plain (the person's rule, 2026-12-17: no rings, as simple as can be): today's two
/// targets as straight bars, three small counts, the way into the work, and anything that needs fixing before the
/// calls can count. The day's details live on the report tab, not here as well.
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
      if (Session.callRecording) _again = Timer(const Duration(seconds: 30), () => RecordingUploader.run().catchError((_) => 0).then((_) {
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
        if (Session.callRecording && !Session.recordingConsent && mounted) await RecordingConsent.ensure(context);
        if (!resumed) {
          RecordingUploader.run().catchError((_) => 0).then((_) {
            DeviceStatus.report();
            if (mounted) setState(() {});
          });
        }
      }
      if (!mounted) return;
      final leads = withLeads ? (results[2]['leads'] as List?) ?? const [] : null;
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

  /// Only the lead numbers (in hand, today's bookings), not the whole home: after a pull on the work tab,
  /// or when the server says the leads changed (a status set in the dashboard, a lead taken back to the pool).
  /// [withLeads] false: the work tab is fetching the list already and hands the count over ([showLeadCount]).
  Future<void> refreshLeads({bool withLeads = true}) async {
    try {
      final r = await Future.wait([
        Api.get('/my/bookings-made'),
        if (withLeads) Api.get('/leads'),
      ]);
      if (!mounted) return;
      final leads = withLeads ? (r[1]['leads'] as List?) ?? const [] : null;
      if (leads != null) Session.saveKnownLeads(_ids(leads));
      setState(() {
        if (leads != null) _leads = leads.length;
        _bookings = (r[0]['count'] as num?)?.toInt() ?? _bookings;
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
          // a company that records no calls («تسجيل المكالمات» off) has no recordings line
          if (Session.callRecording) Text(recLine, style: TextStyle(color: recBad || AutoRecordings.missing > 0 ? Pal.warn : Pal.muted, fontSize: 13)),
          if (Session.callRecording && (AutoRecordings.missing > 0 || (rec != null && rec.folders == 0)))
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
  Widget _clock(int seconds, {double size = 18}) {
    final h = seconds ~/ 3600, m = (seconds % 3600) ~/ 60, sec = seconds % 60;
    final big = TextStyle(fontSize: size, fontWeight: FontWeight.w800, color: Pal.heading, fontFeatures: const [FontFeature.tabularFigures()]);
    final unit = TextStyle(fontSize: size * 0.62, fontWeight: FontWeight.w700, color: Pal.muted);
    String two(int v) => v.toString().padLeft(2, '0');
    return Text.rich(
      TextSpan(children: [
        if (h > 0) ...[TextSpan(text: '$h', style: big), TextSpan(text: ' س  ', style: unit)],
        if (h > 0 || m > 0) ...[TextSpan(text: h > 0 ? two(m) : '$m', style: big), TextSpan(text: ' د  ', style: unit)],
        TextSpan(text: (h > 0 || m > 0) ? two(sec) : '$sec', style: big),
        TextSpan(text: ' ث', style: unit),
      ]),
      maxLines: 1,
      softWrap: false,
    );
  }

  /// One of the day's targets: its label and value on one line, a straight bar under it when a target is set.
  Widget _goal(IconData icon, Color color, String label, Widget value, double? p) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Container(
              width: 32,
              height: 32,
              decoration: BoxDecoration(color: color.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(10)),
              child: Icon(icon, size: 17, color: color),
            ),
            const SizedBox(width: 10),
            Expanded(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: Pal.muted, fontSize: 13))),
            FittedBox(fit: BoxFit.scaleDown, child: value),
          ]),
          if (p != null) ...[
            const SizedBox(height: 8),
            ClipRRect(
              borderRadius: BorderRadius.circular(99),
              child: LinearProgressIndicator(value: p, minHeight: 6, backgroundColor: Pal.high, color: p >= 1 ? Pal.teal : Pal.primaryFill),
            ),
          ],
        ]),
      );

  String get _greeting {
    final h = DateTime.now().hour;
    return h < 12 ? 'صباح الخير' : 'مساء الخير';
  }

  /// A small count: an icon and its label over the number.
  Widget _tile(IconData icon, String label, Widget value, Color color) => Expanded(
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
          decoration: BoxDecoration(color: Pal.card, borderRadius: BorderRadius.circular(14), border: Border.all(color: Pal.border)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Icon(icon, size: 15, color: color),
              const SizedBox(width: 4),
              Expanded(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: Pal.muted, fontSize: 11.5, fontWeight: FontWeight.w600))),
            ]),
            const SizedBox(height: 4),
            DefaultTextStyle.merge(style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: Pal.heading, fontFeatures: const [FontFeature.tabularFigures()]), child: value),
          ]),
        ),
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
    // the day is done only when every target set is met (calls and talk minutes), as on the server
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
          // the shift: the day's targets as bars, and three counts
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(26),
              color: Pal.card,
              border: Border.all(color: Pal.border),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(child: Text('حصيلة اليوم', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16, color: Pal.heading))),
                if (_loading) const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
                if (reached) Chip2('تحقّق الهدف', color: Pal.teal),
                // the day's details are the report tab's, not repeated here
                TextButton.icon(
                  onPressed: () => context.findAncestorStateOfType<ShellState>()?.openTab(ShellState.reportTab),
                  style: TextButton.styleFrom(visualDensity: VisualDensity.compact, padding: const EdgeInsets.symmetric(horizontal: 8)),
                  icon: const Icon(Icons.insights_rounded, size: 18),
                  label: const Text('تفاصيل'),
                ),
              ]),
              const SizedBox(height: 6),
              _goal(Icons.call_made_rounded, Pal.accent, callsT == null ? 'مكالمات صادرة' : 'مكالمة من $callsT', CountUp(_stats.outgoing, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800, color: Pal.heading, fontFeatures: const [FontFeature.tabularFigures()])), callsP),
              _goal(Icons.timer_outlined, Pal.primary, minsT == null ? 'مدة الكلام' : 'مدة الكلام من $minsT دقيقة', _clock(_stats.talkSeconds, size: 20), minsP),
              const SizedBox(height: 8),
              Row(children: [
                _tile(Icons.event_available_rounded, Session.terms.bookings, CountUp(_bookings), Pal.primary),
                const SizedBox(width: 8),
                _tile(Icons.call_received_rounded, 'تم الرد', CountUp(_stats.answered), Pal.teal),
                const SizedBox(width: 8),
                _tile(Icons.trending_up_rounded, 'نسبة الرد', Text('${_stats.outgoing == 0 ? 0 : (_stats.answered * 100 / _stats.outgoing).round()}%'), Pal.teal),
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
