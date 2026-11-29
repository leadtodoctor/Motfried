import 'package:flutter/material.dart';
import 'shell.dart';
import '../core/api.dart';
import '../core/device_calls.dart';
import '../core/device_status.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/motion.dart';
import '../core/recording_uploader.dart';
import '../core/result_outbox.dart';
import '../core/phone_setup.dart';
import 'phone_setup_screen.dart';
import 'lead_work_screen.dart';
import 'chat_screen.dart';
import 'call_history_screen.dart';
import '../core/auto_recordings.dart';
import '../core/recording_consent.dart';
import '../widgets/auto_record_help.dart';
import 'daily_report_screen.dart';
import 'login_screen.dart';

/// Home: greeting, today's target, the phone's own call numbers, and the way into the day's work.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.onGoLeads});
  final VoidCallback onGoLeads;
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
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

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _load();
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
          const Text('سجّلها من جديد من صفحة العميل، ثم احذفها من هنا.', style: TextStyle(color: Pal.muted, fontSize: 13)),
          const SizedBox(height: 8),
          for (final i in items)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(i.leadName.isEmpty ? 'ليد ${i.leadId}' : i.leadName),
              subtitle: Text(i.error ?? '', style: const TextStyle(color: Pal.error, fontSize: 12)),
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

  Widget _outboxCard() {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (_queued > 0)
            Row(children: [
              const Icon(Icons.cloud_upload_outlined, color: Pal.warn),
              const SizedBox(width: 10),
              Expanded(child: Text('$_queued نتيجة محفوظة على الهاتف، تُرسل عند عودة الإنترنت')),
              TextButton(onPressed: _flushOutbox, child: const Text('أرسل الآن')),
            ]),
          if (_queueFailed > 0)
            Row(children: [
              const Icon(Icons.error_outline, color: Pal.error),
              const SizedBox(width: 10),
              Expanded(child: Text('$_queueFailed نتيجة لم يقبلها الخادم')),
              TextButton(onPressed: _showFailed, child: const Text('عرض')),
            ]),
        ]),
      ),
    );
  }

  Future<void> _loadSetup() async {
    final s = await PhoneSetup.state();
    if (mounted) setState(() => _setupMissing = s?.missing ?? 0);
  }

  Future<void> _load() async {
    _flushOutbox();
    _loadSetup();
    try {
      final perm = await DeviceCalls.hasPermission();
      DayStats stats = DayStats();
      final week = List.filled(7, 0);
      if (perm) {
        final today = DeviceCalls.startOfToday();
        final rows = await DeviceCalls.since(today.subtract(const Duration(days: 6)));
        stats = DeviceCalls.statsFor(rows.where((e) => (e.timestamp ?? 0) >= today.millisecondsSinceEpoch).toList());
        for (final e in rows) {
          final d = DateTime.fromMillisecondsSinceEpoch(e.timestamp ?? 0);
          final diff = today.difference(DateTime(d.year, d.month, d.day)).inDays;
          if (diff >= 0 && diff < 7 && DeviceCalls.direction(e.callType) == 'outbound') week[6 - diff]++;
        }
      }
      final results = await Future.wait([
        Api.get('/my/target'),
        Api.get('/my/bookings-made'),
        Api.get('/leads'),
      ]);
      if (perm) {
        DeviceCalls.pushDailyStats().catchError((_) {});
        // both run in the background; the card below shows how they went once they finish
        DeviceCalls.sync().catchError((_) => 0).then((_) { if (mounted) setState(() {}); });
        // the one-time notice before recordings leave the phone; without it nothing is uploaded automatically
        if (!Session.recordingConsent && mounted) await RecordingConsent.ensure(context);
        RecordingUploader.run().catchError((_) => 0).then((_) {
          DeviceStatus.report();
          if (mounted) setState(() {});
        });
      }
      if (!mounted) return;
      setState(() {
        _perm = perm;
        _stats = stats;
        for (var i = 0; i < 7; i++) {
          _week[i] = week[i];
        }
        _target = Target(results[0]);
        _bookings = (results[1]['count'] as num?)?.toInt() ?? 0;
        _leads = ((results[2]['leads'] as List?) ?? const []).length;
        _loading = false;
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() {
            _loading = false;
            _error = errorText(e);
          });
    }
  }

  Future<void> _askPermission() async {
    final ok = await DeviceCalls.request();
    if (!ok && mounted) toast(context, 'بدون إذن سجل المكالمات لا يمكننا احتساب عملك');
    _load();
  }

  Future<void> _logout() async {
    if (!await confirm(context, 'تسجيل الخروج', 'هل أنت متأكد من رغبتك في الخروج؟', yes: 'خروج')) return;
    await PhoneSetup.cancel();
    await Session.clear();
    if (!mounted) return;
    Navigator.of(context, rootNavigator: true).pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen()), (_) => false);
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
          const SizedBox(height: 4),
          Text(recLine, style: TextStyle(color: recBad || AutoRecordings.missing > 0 ? Pal.warn : Pal.muted, fontSize: 13)),
          if (AutoRecordings.missing > 0 || (rec != null && rec.folders == 0))
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton.icon(
                onPressed: () => AutoRecordHelp.show(context),
                icon: const Icon(Icons.mic_none, size: 18),
                label: const Text('إزاي أشغّل التسجيل التلقائي؟'),
              ),
            ),
        ]),
      ),
    );
  }

  String get _greeting {
    final h = DateTime.now().hour;
    return h < 12 ? 'صباح الخير' : 'مساء الخير';
  }

  @override
  Widget build(BuildContext context) {
    final t = _target;
    final callsT = t?.callsTarget;
    final minutes = _stats.talkSeconds ~/ 60;
    final progress = (callsT == null || callsT == 0) ? null : (_stats.outgoing / callsT).clamp(0.0, 1.0);
    final maxWeek = _week.fold<int>(1, (a, b) => b > a ? b : a);
    return SafeArea(
      child: RefreshIndicator(
        onRefresh: () async {
          // also pick up any word the company renamed in its dashboard
          context.findAncestorStateOfType<ShellState>()?.refreshCompany();
          await _load();
        },
        child: ListView(padding: const EdgeInsets.all(16), children: staggered([
          Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('$_greeting،', style: const TextStyle(color: Pal.muted)),
                Text(Session.name.isEmpty ? 'أهلاً' : Session.name, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
              ]),
            ),
            IconButton(
              tooltip: 'راسل مسؤول الشركة',
              onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ChatScreen())),
              icon: const Icon(Icons.chat_bubble_outline, color: Pal.primary),
            ),
            IconButton(onPressed: _logout, icon: const Icon(Icons.logout, color: Pal.muted)),
          ]),
          const SizedBox(height: 12),
          if (_error != null) ErrorBox(_error!, _load),
          if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
          if (_queued > 0 || _queueFailed > 0) _outboxCard(),
          if (_setupMissing > 0)
            Card(
              child: ListTile(
                leading: const Icon(Icons.settings_suggest_outlined, color: Pal.warn),
                title: const Text('جهّز هاتفك'),
                subtitle: Text('متبقٍّ $_setupMissing ${_setupMissing == 1 ? 'خطوة' : 'خطوات'} لتعمل المزامنة والتنبيهات والتطبيق مغلق'),
                trailing: const Icon(Icons.chevron_left),
                onTap: () async {
                  await Navigator.push(context, MaterialPageRoute(builder: (_) => const PhoneSetupScreen()));
                  _loadSetup();
                },
              ),
            ),
          if (!_perm)
            Card(
              child: ListTile(
                leading: const Icon(Icons.phone_locked, color: Pal.warn),
                title: const Text('نحتاج إلى إذن سجل المكالمات'),
                subtitle: const Text('لنحتسب مكالماتك ونثبّت نتائجك'),
                trailing: TextButton(onPressed: _askPermission, child: const Text('اسمح')),
              ),
            ),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('هدف اليوم', style: TextStyle(color: Pal.muted)),
                const SizedBox(height: 8),
                Text(callsT == null ? 'لا يوجد هدف محدد' : '${_stats.outgoing} / $callsT مكالمة',
                    style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w800)),
                if (progress != null) ...[
                  const SizedBox(height: 10),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(99),
                    child: TweenAnimationBuilder<double>(
                      tween: Tween<double>(begin: 0, end: progress),
                      duration: const Duration(milliseconds: 900),
                      curve: kEaseOut,
                      builder: (context, v, _) => LinearProgressIndicator(value: v, minHeight: 8, backgroundColor: Pal.high, color: progress >= 1 ? Pal.teal : Pal.primaryFill),
                    ),
                  ),
                ],
                if (t?.minutesTarget != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text('مدة المكالمات: $minutes / ${t!.minutesTarget} دقيقة', style: const TextStyle(color: Pal.muted))),
              ]),
            ),
          ),
          const SizedBox(height: 12),
          GridView.count(
            crossAxisCount: 2,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            crossAxisSpacing: 12,
            mainAxisSpacing: 12,
            childAspectRatio: 1.9,
            children: [
              StatTile('صادرة', '${_stats.outgoing}'),
              StatTile('تم الرد', '${_stats.answered}'),
              StatTile('مدة المكالمات', duration(_stats.talkSeconds)),
              StatTile('حجوزات اليوم', '$_bookings'),
            ],
          ),
          const SizedBox(height: 12),
          GreenButton('ابدأ عمل اليوم ($_leads ليد)', Icons.play_arrow_rounded, widget.onGoLeads),
          const SectionTitle('آخر ٧ أيام (مكالمات صادرة)'),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: SizedBox(
                height: 90,
                child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  for (var i = 0; i < 7; i++)
                    Expanded(
                      child: Column(mainAxisAlignment: MainAxisAlignment.end, children: [
                        Text('${_week[i]}', style: const TextStyle(fontSize: 10, color: Pal.muted)),
                        const SizedBox(height: 2),
                        AnimatedContainer(
                          duration: Duration(milliseconds: 650 + i * 60),
                          curve: kEaseOut,
                          margin: const EdgeInsets.symmetric(horizontal: 5),
                          height: 6 + 56 * (_week[i] / maxWeek),
                          decoration: BoxDecoration(color: i == 6 ? Pal.primaryFill : Pal.high, borderRadius: BorderRadius.circular(4)),
                        ),
                      ]),
                    ),
                ]),
              ),
            ),
          ),
          const SizedBox(height: 12),
          if (_perm) _syncCard(),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const DailyReportScreen())),
            icon: const Icon(Icons.assignment_outlined),
            label: const Text('التقرير اليومي'),
          ),
          const SizedBox(height: 10),
          OutlinedButton.icon(
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const CallHistoryScreen())),
            icon: const Icon(Icons.history),
            label: const Text('سجل مكالماتي'),
          ),
          const SizedBox(height: 16),
          Center(child: Text('متفرّد $appVersionName', style: const TextStyle(color: Pal.muted, fontSize: 12))),
        ])),
      ),
    );
  }
}
