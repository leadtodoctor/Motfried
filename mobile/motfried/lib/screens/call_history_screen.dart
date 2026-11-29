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
import 'leads_screen.dart';

enum _Filter { today, yesterday, outbound, inbound, missed, answered, unmatched, notes, private }

/// What the server knows about one of the rep's calls: the lead it matched and the rep's note.
class _Server {
  _Server(this.leadName, this.matched, this.note);
  final String? leadName;
  final bool matched;
  final String? note;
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
  bool _offline = false;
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

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final perm = await DeviceCalls.hasPermission();
      final from = DeviceCalls.startOfToday().subtract(const Duration(days: 1));
      final rows = perm ? await DeviceCalls.since(from) : <CallLogEntry>[];
      rows.sort((a, b) => (b.timestamp ?? 0).compareTo(a.timestamp ?? 0));
      final tasks = await RecordingQueue.tasks();
      final server = <int, _Server>{};
      var offline = false;
      try {
        final res = await Api.get('/call-log/recent?limit=100');
        for (final e in (res['entries'] as List? ?? const [])) {
          final m = e as Map;
          final id = (m['deviceCallId'] as num?)?.toInt() ?? (m['occurredAt'] as num?)?.toInt();
          if (id == null) continue;
          server[id] = _Server(m['leadName'] as String?, m['leadId'] != null, m['note'] as String?);
        }
      } catch (_) {
        offline = true;
      }
      final pc = await CallPrivacy.calls();
      final pn = await CallPrivacy.numbers();
      if (!mounted) return;
      setState(() {
        _perm = perm;
        _all = rows;
        _rec = {for (final t in tasks) t.deviceCallId: t};
        _server = server;
        _privCalls = pc;
        _privNumbers = pn;
        _offline = offline;
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() {
        _loading = false;
        _error = 'تعذّرت قراءة سجل المكالمات';
      });
    }
  }

  Future<void> _ask() async {
    final ok = await DeviceCalls.request();
    if (!ok && mounted) toast(context, 'لم يُمنح الإذن. فعّله من إعدادات الهاتف');
    _load();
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
          const Text('تظهر للإدارة في صفحة المكالمات.', style: TextStyle(color: Pal.muted, fontSize: 12)),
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
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 24), children: [
          ScreenHeader(
            'السجل',
            subtitle: 'مكالماتك على خط العمل',
            trailing: IconButton.filledTonal(
              tooltip: '${Session.terms.leads} النهارده وإرجاع ${Session.terms.lead}',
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
            ]),
          ),
          const SizedBox(height: 8),
          Text(
            _f == _Filter.yesterday ? 'مكالمات أمس على خط العمل' : _f == _Filter.private ? 'المكالمات الخاصة لا تُرسل إلى الشركة' : 'مكالمات اليوم على خط العمل. اضغط على مكالمة لإضافة ملاحظة أو جعلها خاصة.',
            style: const TextStyle(color: Pal.muted, fontSize: 12),
          ),
          if (_offline) const Padding(padding: EdgeInsets.only(top: 6), child: Text('لا يوجد اتصال: لا تظهر حالة الربط والملاحظات الآن.', style: TextStyle(color: Pal.warn, fontSize: 12))),
          const SizedBox(height: 10),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (_error != null)
            ErrorBox(_error!, _load)
          else if (!_perm)
            Card(
              child: ListTile(
                leading: const Icon(Icons.phone_locked, color: Pal.warn),
                title: const Text('إذن سجل المكالمات غير مفعّل'),
                subtitle: const Text('يحتاج التطبيق هذا الإذن ليعرض مكالماتك.'),
                trailing: TextButton(onPressed: _ask, child: const Text('تفعيل')),
              ),
            )
          else if (rows.isEmpty)
            const EmptyBox('لا توجد مكالمات هنا.')
          else
            for (final e in rows) _CallTile(e, _rec[e.timestamp ?? -1], _server[e.timestamp ?? -1], _isPrivate(e), () => _actions(e)),
        ]),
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
    final time = '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
    final s = server;
    final name = (s?.leadName ?? e.name ?? '').trim();
    final note = (s?.note ?? '').trim();
    final lines = <String>['$kind · $time${dur > 0 ? ' · ${_dur(dur)}' : ''}', if (name.isNotEmpty) e.number ?? '', if (note.isNotEmpty) '📝 $note'];
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        onTap: onTap,
        leading: Container(width: 42, height: 42, decoration: BoxDecoration(color: color.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(13)), child: Icon(icon, color: color, size: 20)),
        title: Text(name.isEmpty ? (e.number ?? '—') : name, maxLines: 1, overflow: TextOverflow.ellipsis),
        subtitle: Text(lines.join('\n'), maxLines: 4, overflow: TextOverflow.ellipsis),
        isThreeLine: lines.length > 1,
        trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
          if (private)
            const _Badge('خاصة', Pal.muted)
          else if (s != null)
            s.matched ? _Badge(Session.terms.lead, Pal.teal) : const _Badge('غير مرتبطة', Pal.warn),
          if (rec != null) ...[const SizedBox(height: 4), _recBadge(rec!)],
        ]),
      ),
    );
  }

  static Widget _recBadge(RecordingTask t) => switch (t.status) {
        UploadStatus.uploaded => const _Badge('التسجيل مرفوع', Pal.teal),
        UploadStatus.uploading => const _Badge('جارٍ الرفع', Pal.accent),
        UploadStatus.failed => const _Badge('فشل الرفع', Pal.error),
        UploadStatus.cancelled => const _Badge('أُلغي التسجيل', Pal.muted),
        _ => const _Badge('بانتظار الرفع', Pal.warn),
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
        child: Text(label, style: TextStyle(color: color, fontSize: 11, fontWeight: FontWeight.w600)),
      );
}
