import 'package:call_log/call_log.dart';
import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/call_privacy.dart';
import '../core/device_calls.dart';
import '../core/helpers.dart';
import '../core/recording_queue.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'add_caller_screen.dart';
import 'lead_work_screen.dart';
import 'leads_screen.dart';

enum _Filter { today, yesterday, outbound, inbound, missed, answered, unmatched, notes, private }

/// What the server knows about one of the rep's calls: the lead it matched (with its doctor and campaign) and the rep's note.
class _Server {
  _Server(this.leadName, this.matched, this.note, this.leadId, {this.doctorName, this.campaignName, this.ownerName});
  final String? leadName;
  /// The colleague who holds the call's lead (null when the rep holds it or it is in the pool): it opens only for them.
  final String? ownerName;
  final bool matched;
  final String? note;
  final int? leadId;
  final String? doctorName;
  final String? campaignName;

  /// «د. أحمد · حملة الصيف», in the company's words; empty when the server sent neither (an older server).
  String get whose => [
        if ((doctorName ?? '').trim().isNotEmpty) '${Session.terms.unit}: ${doctorName!.trim()}',
        if ((campaignName ?? '').trim().isNotEmpty) '${Session.terms.campaign}: ${campaignName!.trim()}',
      ].join(' · ');
}

/// «منذ 5 دقائق», for the last day; the time of day after that.
String _ago(DateTime t) {
  final m = DateTime.now().difference(t).inMinutes;
  if (m < 1) return 'الآن';
  if (m < 60) return 'منذ $m دقيقة';
  final h = m ~/ 60;
  if (h < 24) return 'منذ $h ساعة';
  return 'منذ ${h ~/ 24} يوم';
}

/// The Setter's own calls on the work line from the phone's call log, with what the server matched them to, the
/// rep's note and the recording state. A call can get a note or be marked private from here.
class CallHistoryScreen extends StatefulWidget {
  const CallHistoryScreen({super.key});
  @override
  State<CallHistoryScreen> createState() => CallHistoryScreenState();
}

class CallHistoryScreenState extends State<CallHistoryScreen> {
  _Filter _f = _Filter.today;
  List<CallLogEntry> _all = [];
  Map<int, RecordingTask> _rec = {};
  Map<int, _Server> _server = {};
  Set<int> _privCalls = {};
  Set<String> _privNumbers = {};
  bool _perm = true;
  bool _loading = true;
  /// The spinner is for the first fetch only: a fetch again (back from a lead, the tab opened again) kept the calls
  /// on screen, where it used to empty the list and leave the rep at its top.
  bool _loadedOnce = false;
  bool _offline = false;
  final _place = ListPlace();
  String? _error;

  Map<_Filter, String> get _labels => {
        _Filter.today: 'اليوم',
        _Filter.yesterday: 'أمس',
        _Filter.outbound: 'صادرة',
        _Filter.inbound: 'واردة',
        _Filter.missed: 'فائتة',
        _Filter.answered: 'مُجابة',
        _Filter.unmatched: 'دون ${Session.terms.lead}',
        _Filter.notes: 'بملاحظة',
        _Filter.private: 'خاصة',
      };

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> reload() => _load();

  @override
  void dispose() {
    _place.dispose();
    super.dispose();
  }

  /// The server's matches a page at a time (its cursor), newest first: the next page is asked for only when the list
  /// shows a call older than the oldest one read so far ([_needServerBefore]).
  String? _serverNext;
  int? _serverOldest;
  bool _serverLoading = false;
  final Map<String, _Server> _byNumber = {};
  /// Bumped on every [_load]: an older load's pages are dropped.
  int _gen = 0;

  /// The phone's own calls show at once; the upload and the names from the server follow without holding the screen.
  /// (It used to wait up to eight seconds on the upload before showing anything.)
  Future<void> _load() async {
    final gen = ++_gen;
    setState(() {
      _loading = !_loadedOnce;
      _error = null;
    });
    var perm = false;
    try {
      perm = await DeviceCalls.hasPermission();
      final from = DeviceCalls.startOfToday().subtract(const Duration(days: 1));
      final rows = perm ? await DeviceCalls.since(from) : <CallLogEntry>[];
      rows.sort((a, b) => Session.newestFirstIn('calls') ? (b.timestamp ?? 0).compareTo(a.timestamp ?? 0) : (a.timestamp ?? 0).compareTo(b.timestamp ?? 0)); // the rep's chosen order
      final tasks = await RecordingQueue.tasks();
      final pc = await CallPrivacy.calls();
      final pn = await CallPrivacy.numbers();
      if (!mounted || gen != _gen) return;
      setState(() {
        _perm = perm;
        _all = rows;
        _rec = {for (final t in tasks) t.deviceCallId: t};
        _privCalls = pc;
        _privNumbers = pn;
        _loading = false;
        _loadedOnce = true;
      });
    } catch (_) {
      if (mounted) setState(() {
        _loading = false;
        _error = 'تعذّرت قراءة سجل المكالمات';
      });
      return;
    }
    // A call the rep didn't place from the app (a client ringing the work line) reaches the server only with the
    // background sync, every 15 minutes, so it showed here as a bare number. Sending it now brings it back named.
    if (perm) {
      try {
        await DeviceCalls.sync().timeout(const Duration(seconds: 8));
      } catch (_) {}
    }
    if (!mounted || gen != _gen) return;
    _serverNext = null;
    _serverOldest = null;
    await _serverPage('', gen, fresh: true);
  }

  /// One page of the server's matches (the lead each call went to, the rep's note).
  Future<void> _serverPage(String cursor, int gen, {bool fresh = false}) async {
    if (_serverLoading && !fresh) return;
    _serverLoading = true;
    try {
      final res = await Api.get('/call-log/recent?limit=100&cursor=${Uri.encodeQueryComponent(cursor)}');
      if (!mounted || gen != _gen) return;
      final server = fresh ? <int, _Server>{} : {..._server};
      if (fresh) _byNumber.clear();
      final entries = (res['entries'] as List? ?? const []);
      for (final e in entries) {
        final m = e as Map;
        final occurred = (m['occurredAt'] as num?)?.toInt();
        if (occurred != null && (_serverOldest == null || occurred < _serverOldest!)) _serverOldest = occurred;
        final id = (m['deviceCallId'] as num?)?.toInt() ?? occurred;
        if (id == null) continue;
        final leadId = (m['leadId'] as num?)?.toInt();
        final doctor = m['doctorName'] as String?, campaign = m['campaignName'] as String?;
        final owner = (m['leadOwnerName'] as String?)?.trim();
        final holder = owner == null || owner.isEmpty ? null : owner;
        server[id] = _Server(m['leadName'] as String?, leadId != null, m['note'] as String?, leadId, doctorName: doctor, campaignName: campaign, ownerName: holder);
        final k = _numberKey(m['phoneNumber'] as String?);
        if (leadId != null && k != null) _byNumber.putIfAbsent(k, () => _Server(m['leadName'] as String?, true, null, leadId, doctorName: doctor, campaignName: campaign, ownerName: holder));
      }
      // The lead each number belongs to, from the calls the server already matched: the name for a call not synced yet.
      for (final r in _all) {
        final ts = r.timestamp;
        if (ts == null || server.containsKey(ts)) continue;
        final known = _byNumber[_numberKey(r.number)];
        if (known != null) server[ts] = known;
      }
      final next = res['nextCursor'];
      setState(() {
        _server = server;
        _serverNext = next is String && next.isNotEmpty && entries.isNotEmpty ? next : null;
        _offline = false;
      });
    } catch (_) {
      // a failed page is not asked again on every scroll; a pull to refresh starts over
      if (mounted && gen == _gen) setState(() {
        _offline = true;
        _serverNext = null;
      });
    } finally {
      _serverLoading = false;
    }
  }

  /// Building a call older than the server's pages reach: the next page, once.
  void _needServerBefore(int? ts) {
    final next = _serverNext;
    if (ts == null || next == null || _serverLoading || (_serverOldest != null && ts >= _serverOldest!)) return;
    final gen = _gen;
    WidgetsBinding.instance.addPostFrameCallback((_) => _serverPage(next, gen));
  }

  Future<void> _ask() async {
    final ok = await DeviceCalls.request();
    if (!ok && mounted) toast(context, 'لم يُمنح الإذن. فعّله من إعدادات الهاتف');
    _load();
  }

  /// A number's last ten digits, the way the server matches calls to leads: 01228490808, +201228490808 and
  /// 00201228490808 are one number.
  static String? _numberKey(String? n) {
    final d = (n ?? '').replaceAll(RegExp(r'\D'), '');
    if (d.length < 7) return null;
    return d.length > 10 ? d.substring(d.length - 10) : d;
  }

  bool _isPrivate(CallLogEntry e) => _privCalls.contains(e.timestamp) || _privNumbers.contains(CallPrivacy.key(e.number));

  List<CallLogEntry> get _rows {
    final today = DeviceCalls.startOfToday().millisecondsSinceEpoch;
    bool isToday(CallLogEntry e) => (e.timestamp ?? 0) >= today;
    return _all.where((e) {
      final d = DeviceCalls.direction(e.callType);
      final s = _server[e.timestamp];
      if (_f == _Filter.private) return _isPrivate(e);
      if (_f == _Filter.yesterday) return !isToday(e);
      if (!isToday(e)) return false;
      return switch (_f) {
        _Filter.outbound => d == 'outbound',
        _Filter.inbound => d == 'inbound',
        _Filter.missed => d == 'missed',
        _Filter.answered => d != 'missed' && (e.duration ?? 0) > 0,
        _Filter.unmatched => !_isPrivate(e) && s != null && !s.matched,
        _Filter.notes => (s?.note ?? '').isNotEmpty,
        _ => true,
      };
    }).toList();
  }

  Future<void> _run(Future<void> Function() action, String done) async {
    if (!requireWork(context)) return;
    try {
      await action();
      if (mounted) toast(context, done);
    } on PrivacyRefused catch (e) {
      if (mounted) toast(context, e.message);
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    _load();
  }

  Future<void> _note(CallLogEntry e) async {
    final id = e.timestamp;
    if (id == null) return;
    final ctrl = TextEditingController(text: _server[id]?.note ?? '');
    final text = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + MediaQuery.of(ctx).viewInsets.bottom),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const Text('ملاحظة على المكالمة', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
          const SizedBox(height: 4),
          Text('تظهر للإدارة في صفحة المكالمات.', style: TextStyle(color: Pal.muted, fontSize: 12)),
          const SizedBox(height: 12),
          TextField(controller: ctrl, autofocus: true, maxLines: 4, maxLength: 1000, decoration: const InputDecoration(hintText: 'اكتب ما دار في المكالمة')),
          const SizedBox(height: 8),
          FilledButton(onPressed: () => Navigator.pop(ctx, ctrl.text.trim()), child: const Text('حفظ')),
        ]),
      ),
    );
    if (text == null) return;
    await _run(() async {
      // the call has to be on the server before it can carry a note
      await DeviceCalls.sync();
      await Api.post('/call-log/note', {'deviceCallId': id, 'note': text});
    }, text.isEmpty ? 'حُذفت الملاحظة' : 'حُفظت الملاحظة');
  }

  Future<bool> _confirm(String title, String body) async =>
      await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(title),
          content: Text(body),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('إلغاء')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('تأكيد')),
          ],
        ),
      ) ==
      true;

  /// A call's details, as the original app showed them, with the way to its lead and to ring again.
  Future<void> _details(CallLogEntry e) async {
    final s = _server[e.timestamp ?? -1];
    final d = DeviceCalls.direction(e.callType);
    final dur = e.duration ?? 0;
    final t = DateTime.fromMillisecondsSinceEpoch(e.timestamp ?? 0);
    final kind = d == 'outbound' ? (dur > 0 ? 'صادرة' : 'صادرة دون رد') : d == 'inbound' ? 'واردة' : 'فائتة';
    final name = (s?.leadName ?? '').trim();
    final canAdd = s?.leadId == null && !_isPrivate(e) && digits(e.number ?? '').replaceAll('+', '').length >= 10;
    Widget row(String k, String v) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(children: [SizedBox(width: 70, child: Text(k, style: TextStyle(color: Pal.muted))), Expanded(child: Text(v, style: const TextStyle(fontWeight: FontWeight.w600)))]),
        );
    final choice = await showModalBottomSheet<String>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            const Text('تفاصيل المكالمة', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            const SizedBox(height: 8),
            row('الاسم', name.isEmpty ? 'غير مسجّل في النظام' : name),
            if ((s?.doctorName ?? '').trim().isNotEmpty) row(Session.terms.unit, s!.doctorName!.trim()),
            if ((s?.campaignName ?? '').trim().isNotEmpty) row(Session.terms.campaign, s!.campaignName!.trim()),
            row('الرقم', e.number ?? '—'),
            row('النوع', kind),
            row('المدة', dur <= 0 ? 'لم يرد' : (dur < 60 ? '$dur ثانية' : '${dur ~/ 60}:${(dur % 60).toString().padLeft(2, '0')} دقيقة')),
            row('الموعد', '${prettyDate(t)} (${_ago(t)})'),
            if (s?.leadId == null) Padding(padding: const EdgeInsets.only(top: 4), child: Text('هذا الرقم غير مسجّل كـ${Session.terms.lead} في النظام', style: TextStyle(color: Pal.muted, fontSize: 12))),
            const SizedBox(height: 10),
            // a colleague's lead does not open for this rep: who has it, and how it can come to them
            if (s?.ownerName != null)
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(color: Pal.warn.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(12)),
                child: Text('هذا ${Session.terms.client} مع ${s!.ownerName}. ليصل إليك اطلب منه نقله إليك من زر «نقل» داخل ${Terms.al(Session.terms.lead)}، أو اطلب ذلك من المسؤول.',
                    style: TextStyle(color: Pal.text, fontSize: 12.5, height: 1.5)),
              )
            else if (s?.leadId != null)
              FilledButton.icon(onPressed: () => Navigator.pop(ctx, 'lead'), icon: const Icon(Icons.open_in_new_rounded), label: Text('افتح ${Terms.al(Session.terms.lead)} — الملاحظات والواتساب والنتيجة')),
            // a number the company does not have: add it with its name and status, or open its chat (the form waits behind it)
            if (canAdd) ...[
              FilledButton.icon(onPressed: () => Navigator.pop(ctx, 'add'), icon: const Icon(Icons.person_add_alt_1_rounded), label: const Text('إضافة إلى النظام')),
              const SizedBox(height: 6),
              OutlinedButton.icon(onPressed: () => Navigator.pop(ctx, 'chat'), icon: const Icon(Icons.chat_rounded, color: Pal.whatsapp), label: const Text('واتساب')),
            ],
            const SizedBox(height: 6),
            OutlinedButton.icon(onPressed: () => Navigator.pop(ctx, 'call'), icon: const Icon(Icons.call_made_rounded), label: const Text('اتصل مرة أخرى')),
            TextButton(onPressed: () => Navigator.pop(ctx, 'more'), child: const Text('ملاحظة أو خصوصية المكالمة')),
          ]),
        ),
      ),
    );
    if (!mounted || choice == null) return;
    switch (choice) {
      case 'lead':
        await _place.open(context, LeadWorkScreen(leadId: s!.leadId!), reload: _load);
      case 'add' || 'chat':
        await _place.open(context, AddCallerScreen(phone: e.number!, openChat: choice == 'chat'), reload: _load);
      case 'call':
        if (Session.callOpen || s?.leadId == null) {
          await dial(context, e.number ?? '');
        } else {
          toast(context, Session.closedHoursText);
        }
      case 'more':
        await _actions(e);
    }
  }

  Future<void> _actions(CallLogEntry e) async {
    final id = e.timestamp;
    final priv = _isPrivate(e);
    final numberPrivate = _privNumbers.contains(CallPrivacy.key(e.number));
    final choice = await showModalBottomSheet<String>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          if (!priv) ListTile(leading: const Icon(Icons.edit_note), title: const Text('ملاحظة على المكالمة'), onTap: () => Navigator.pop(ctx, 'note')),
          if (!priv && id != null) ListTile(leading: const Icon(Icons.visibility_off_outlined), title: const Text('هذه مكالمة خاصة'), onTap: () => Navigator.pop(ctx, 'call')),
          if (!numberPrivate) ListTile(leading: const Icon(Icons.person_off_outlined), title: const Text('هذا الرقم خاص دائمًا'), onTap: () => Navigator.pop(ctx, 'number')),
          if (numberPrivate) ListTile(leading: const Icon(Icons.visibility_outlined), title: const Text('إلغاء خصوصية هذا الرقم'), onTap: () => Navigator.pop(ctx, 'unnumber')),
          if (!numberPrivate && priv && id != null) ListTile(leading: const Icon(Icons.visibility_outlined), title: const Text('إلغاء خصوصية هذه المكالمة'), onTap: () => Navigator.pop(ctx, 'uncall')),
        ]),
      ),
    );
    if (!mounted || choice == null) return;
    switch (choice) {
      case 'note':
        await _note(e);
      case 'call':
        if (await _confirm('مكالمة خاصة', 'لن تُرسل هذه المكالمة إلى الشركة، وتُحذف منها إن كانت أُرسلت. المكالمات مع ${Terms.al(Session.terms.leads)} لا يمكن إخفاؤها.')) {
          await _run(() => CallPrivacy.markCall(id!), 'أصبحت المكالمة خاصة');
        }
      case 'number':
        if (await _confirm('رقم خاص', 'لن تُرسل أي مكالمة مع هذا الرقم إلى الشركة، وتُحذف مكالمات آخر أسبوعين منه. الرقم المسجّل لدى ${Terms.al(Session.terms.leads)} لا يمكن إخفاؤه.')) {
          await _run(() => CallPrivacy.markNumber(e.number ?? ''), 'أصبح الرقم خاصًا');
        }
      case 'unnumber':
        await CallPrivacy.unmarkNumber(e.number ?? '');
        if (mounted) toast(context, 'ستُرسل المكالمات الجديدة مع هذا الرقم');
        _load();
      case 'uncall':
        await CallPrivacy.unmarkCall(id!);
        if (mounted) toast(context, 'ستُرسل المكالمة في المزامنة القادمة');
        _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    final labels = _labels;
    return SafeArea(
      child: RefreshIndicator(
        onRefresh: _load,
        child: Builder(builder: (context) {
        final head = <Widget>[
          ScreenHeader(
            'السجل',
            subtitle: 'مكالماتك على خط العمل',
            trailing: IconButton.filledTonal(
              tooltip: '${Session.terms.leads} اليوم وإرجاع ${Session.terms.lead}',
              style: IconButton.styleFrom(backgroundColor: Pal.card2, foregroundColor: Pal.text),
              onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const TodayLeadsScreen())),
              icon: const Icon(Icons.restore_rounded),
            ),
          ),
          SizedBox(
            height: 44,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              for (final f in _Filter.values)
                Padding(
                  padding: const EdgeInsetsDirectional.only(end: 8),
                  child: FilterPill(label: labels[f]!, selected: _f == f, onTap: () => setState(() => _f = f)),
                ),
              SortToggle(page: 'calls', onChanged: _load),
            ]),
          ),
          const SizedBox(height: 8),
          Text(
            _f == _Filter.yesterday ? 'مكالمات أمس على خط العمل' : _f == _Filter.private ? 'المكالمات الخاصة لا تُرسل إلى الشركة' : 'مكالمات اليوم على خط العمل. اضغط على مكالمة لتفاصيلها وفتح ${Terms.al(Session.terms.lead)} أو إضافة ملاحظة.',
            style: TextStyle(color: Pal.muted, fontSize: 12),
          ),
          if (DeviceCalls.lastSkipNote != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(DeviceCalls.lastSkipNote!, style: TextStyle(color: Pal.warn, fontSize: 12, height: 1.5))),
          if (_offline) Padding(padding: EdgeInsets.only(top: 6), child: Text('لا يوجد اتصال: لا تظهر حالة الربط والملاحظات الآن.', style: TextStyle(color: Pal.warn, fontSize: 12))),
          const SizedBox(height: 10),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (_error != null)
            ErrorBox(_error!, _load)
          else if (!_perm)
            Card(
              child: ListTile(
                leading: Icon(Icons.phone_locked, color: Pal.warn),
                title: const Text('إذن سجل المكالمات غير مفعّل'),
                subtitle: const Text('يحتاج التطبيق هذا الإذن ليعرض مكالماتك.'),
                trailing: TextButton(onPressed: _ask, child: const Text('تفعيل')),
              ),
            )
          else if (rows.isEmpty)
            const EmptyBox('لا توجد مكالمات هنا.'),
        ];
        final list = _loading || _error != null || !_perm ? const <CallLogEntry>[] : rows;
        // a Call Center day is hundreds of calls: only the ones on screen are built
        return ListView.builder(
          controller: _place.scroll,
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
          itemCount: head.length + list.length,
          itemBuilder: (context, i) {
            if (i < head.length) return head[i];
            final e = list[i - head.length];
            _needServerBefore(e.timestamp);
            return _CallTile(e, _rec[e.timestamp ?? -1], _server[e.timestamp ?? -1], _isPrivate(e), () => _details(e));
          },
        );
        }),
      ),
    );
  }
}

class _CallTile extends StatelessWidget {
  const _CallTile(this.e, this.rec, this.server, this.private, this.onTap);
  final CallLogEntry e;
  final RecordingTask? rec;
  final _Server? server;
  final bool private;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final d = DeviceCalls.direction(e.callType);
    final dur = e.duration ?? 0;
    final (IconData icon, Color color, String kind) = switch (d) {
      'outbound' => dur > 0 ? (Icons.call_made, Pal.teal, 'صادرة') : (Icons.call_made, Pal.warn, 'صادرة دون رد'),
      'inbound' => (Icons.call_received, Pal.accent, 'واردة'),
      _ => (Icons.call_missed, Pal.error, 'فائتة'),
    };
    final t = DateTime.fromMillisecondsSinceEpoch(e.timestamp ?? 0);
    final hm = '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
    final time = DateTime.now().difference(t).inHours < 24 ? '$hm (${_ago(t)})' : hm;
    final s = server;
    final name = (s?.leadName ?? e.name ?? '').trim();
    final note = (s?.note ?? '').trim();
    final whose = s?.whose ?? '';
    final number = (e.number ?? '').trim();
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        onTap: onTap,
        leading: Container(width: 42, height: 42, decoration: BoxDecoration(color: color.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(13)), child: Icon(icon, color: color, size: 20)),
        title: Text(name.isEmpty ? (e.number ?? '—') : name, maxLines: 1, overflow: TextOverflow.ellipsis),
        subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
          // the number right under the name; a call with no name already has it as its title
          if (name.isNotEmpty && number.isNotEmpty)
            Text(number, textDirection: TextDirection.ltr, maxLines: 1, overflow: TextOverflow.ellipsis, style: mono.copyWith(color: Pal.text, fontSize: 13, fontWeight: FontWeight.w600)),
          Text('$kind · $time${dur > 0 ? ' · ${_dur(dur)}' : ''}', maxLines: 2, overflow: TextOverflow.ellipsis),
          if (whose.isNotEmpty) Text(whose, maxLines: 2, overflow: TextOverflow.ellipsis),
          if (note.isNotEmpty) Text('📝 $note', maxLines: 2, overflow: TextOverflow.ellipsis),
        ]),
        isThreeLine: name.isNotEmpty || whose.isNotEmpty || note.isNotEmpty,
        trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
          if (private)
            _Badge('خاصة', Pal.muted)
          else if (s != null)
            s.ownerName != null
                ? _Badge('مع ${s.ownerName}', Pal.muted)
                : s.matched ? _Badge(Session.terms.lead, Pal.teal) : _Badge('غير مرتبطة', Pal.warn),
          if (rec != null) ...[const SizedBox(height: 4), _recBadge(rec!)],
        ]),
      ),
    );
  }

  static Widget _recBadge(RecordingTask t) => switch (t.status) {
        UploadStatus.uploaded => _Badge('التسجيل مرفوع', Pal.teal),
        UploadStatus.uploading => _Badge('جارٍ الرفع', Pal.accent),
        UploadStatus.failed => _Badge('فشل الرفع', Pal.error),
        UploadStatus.cancelled => _Badge('أُلغي التسجيل', Pal.muted),
        _ => _Badge('بانتظار الرفع', Pal.warn),
      };

  static String _dur(int s) => s < 60 ? '$s ث' : '${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')} د';
}

class _Badge extends StatelessWidget {
  const _Badge(this.label, this.color);
  final String label;
  final Color color;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(color: color.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(99)),
        // «مع ‹اسم الزميل›» can be long: one line, cut, so the card keeps its shape
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 110),
          child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: color, fontSize: 11, fontWeight: FontWeight.w600)),
        ),
      );
}
