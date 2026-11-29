import 'package:flutter/material.dart';
import 'shell.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/motion.dart';
import 'lead_work_screen.dart';

/// The tabs, in the company's own words.
List<(String, String)> get _tabs => [
      ('scheduled', Session.terms.outcome('follow_up')),
      ('bookings', Session.terms.bookings),
      ('untouched', 'لم يتم التواصل معها'),
      ('examined', Session.terms.outcome('examined')),
    ];

/// Everything the rep promised to do: reminders, booked visits to confirm, untouched leads, examined patients.
class FollowUpsScreen extends StatefulWidget {
  const FollowUpsScreen({super.key, this.onChanged});
  final VoidCallback? onChanged;
  @override
  State<FollowUpsScreen> createState() => FollowUpsScreenState();
}

class _Row {
  _Row(this.raw) : f = FollowUp(raw);
  final Map<String, dynamic> raw;
  final FollowUp f;
  int? get reminderId => raw['reminderId'] is num ? (raw['reminderId'] as num).toInt() : null;
}

class FollowUpsScreenState extends State<FollowUpsScreen> {
  String _kind = 'scheduled';
  List<_Row> _rows = [];
  FollowUpCounts _counts = FollowUpCounts.empty();
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    reload();
  }

  Future<void> reload() async {
    try {
      final r = await Future.wait([Api.get('/my/followups?kind=$_kind'), Api.get('/my/followups/counts')]);
      if (!mounted) return;
      setState(() {
        _rows = ((r[0]['items'] as List?) ?? const []).map((e) => _Row(Map<String, dynamic>.from(e as Map))).toList();
        _counts = FollowUpCounts(r[1]);
        _loading = false;
        _error = null;
      });
      widget.onChanged?.call();
    } catch (e) {
      if (mounted) setState(() {
            _loading = false;
            _error = errorText(e);
          });
    }
  }

  int _count(String k) => switch (k) { 'scheduled' => _counts.scheduled, 'bookings' => _counts.bookings, 'untouched' => _counts.untouched, _ => _counts.examined };

  Future<void> _run(Future<dynamic> Function() f, String ok) async {
    try {
      await f();
      if (mounted) toast(context, ok);
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    reload();
  }

  Future<void> _reminderCall(FollowUp f) async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً'); return; }
    final outcome = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: Pal.card,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Padding(padding: const EdgeInsets.all(16), child: Text('نتيجة ${Session.terms.reminder}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
          for (final o in const ['reminder_confirmed', 'reminder_no_answer', 'reminder_rescheduled', 'reminder_cancelled'])
            ListTile(title: Text(Session.terms.outcome(o)), onTap: () => Navigator.pop(c, o)),
        ]),
      ),
    );
    if (outcome == null || f.bookingId == null) return;
    String? resched;
    if (outcome == 'reminder_rescheduled') {
      final now = DateTime.now();
      final d = await showDatePicker(context: context, initialDate: now, firstDate: now, lastDate: now.add(const Duration(days: 180)));
      if (d == null || !mounted) return;
      final t = await showTimePicker(context: context, initialTime: const TimeOfDay(hour: 12, minute: 0));
      if (t == null) return;
      resched = wall(DateTime(d.year, d.month, d.day, t.hour, t.minute));
    }
    await _run(() => Api.post('/bookings/${f.bookingId}/reminder-call', {'outcome': outcome, if (resched != null) 'rescheduledTo': resched}), 'تم التسجيل ✓');
  }

  Future<void> _attendance(FollowUp f, bool attended) async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً'); return; }
    return _run(() => Api.post('/bookings/${f.bookingId}/attendance', {'attended': attended}), attended ? 'تم تسجيل الحضور ✓' : 'تم تسجيل عدم الحضور');
  }

  Future<void> _rename(FollowUp f) async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً'); return; }
    final c = TextEditingController(text: f.caseName ?? '');
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        backgroundColor: Pal.high,
        title: const Text('اسم الحالة'),
        content: TextField(controller: c),
        actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('إلغاء')), TextButton(onPressed: () => Navigator.pop(d, true), child: const Text('حفظ'))],
      ),
    );
    if (ok == true) await _run(() => Api.patch('/bookings/${f.bookingId}/case-name', {'caseName': c.text.trim()}), 'تم الحفظ ✓');
  }

  Widget _card(_Row row) {
    final f = row.f;
    final at = parseWall(f.at.replaceAll('Z', ''));
    final isBooking = f.bookingId != null;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          InkWell(
            onTap: () async {
              await Navigator.push(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: f.leadId)));
              reload();
            },
            child: Row(children: [
              Avatar(f.caseName ?? f.leadName),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(f.caseName ?? (f.leadName.isEmpty ? 'بدون اسم' : f.leadName), style: const TextStyle(fontWeight: FontWeight.w700)),
                  Text(f.leadPhone, style: mono.copyWith(color: Pal.muted, fontSize: 13)),
                  if (at != null) Padding(padding: const EdgeInsets.only(top: 2), child: Row(children: [const Icon(Icons.schedule_rounded, size: 14, color: Pal.primary), const SizedBox(width: 4), Text(prettyDate(at), style: const TextStyle(color: Pal.primary, fontSize: 13, fontWeight: FontWeight.w700))])),
                ]),
              ),
              IconButton.filledTonal(
                style: IconButton.styleFrom(backgroundColor: (Session.callOpen ? Pal.teal : Pal.muted).withValues(alpha: 0.15)),
                onPressed: () => Session.callOpen ? dial(context, f.leadPhone) : toast(context, Session.closedHoursText),
                icon: Icon(Icons.call_rounded, color: Session.callOpen ? Pal.teal : Pal.muted),
              ),
              IconButton.filledTonal(
                style: IconButton.styleFrom(backgroundColor: Pal.whatsapp.withValues(alpha: 0.15)),
                onPressed: () => openWhatsapp(context, f.messagingPhone),
                icon: const Icon(Icons.chat_rounded, color: Pal.whatsapp),
              ),
            ]),
          ),
          Wrap(spacing: 6, runSpacing: 4, children: [
            if (f.serviceName != null) Chip2(f.serviceName!),
            if (f.reminderReasonLabel != null) Chip2(f.reminderReasonLabel!, color: Pal.warn),
            if (f.reminderLate) const Chip2('التذكير متأخر', color: Pal.error),
            if (f.reminderOutcome != null) Chip2(f.reminderOutcome!.replaceFirst('reminder_', ''), color: Pal.muted),
          ]),
          if (f.notes != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(f.notes!, style: const TextStyle(color: Pal.muted, fontSize: 13))),
          if (isBooking && _kind == 'bookings')
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Wrap(spacing: 8, runSpacing: 8, children: [
                if (f.visitPassed) ...[
                  OutlinedButton(onPressed: Session.canWork ? () => _attendance(f, true) : null, child: const Text('حضر')),
                  OutlinedButton(onPressed: Session.canWork ? () => _attendance(f, false) : null, child: const Text('لم يحضر')),
                ] else ...[
                  OutlinedButton(onPressed: Session.canWork ? () => _reminderCall(f) : null, child: const Text('نتيجة التذكير')),
                  OutlinedButton(onPressed: Session.canWork ? () => _run(() => Api.post('/bookings/${f.bookingId}/reminder-message'), 'تم التسجيل ✓') : null, child: const Text('أرسلتُ رسالة')),
                ],
                TextButton(onPressed: Session.canWork ? () => _rename(f) : null, child: const Text('اسم الحالة')),
              ]),
            ),
          if (_kind == 'scheduled' && row.reminderId != null)
            Align(
              alignment: AlignmentDirectional.centerEnd,
              child: TextButton(onPressed: Session.canWork ? () => _run(() => Api.delete('/reminders/${row.reminderId}'), 'تم الإلغاء') : null, child: const Text('إلغاء التذكير', style: TextStyle(color: Pal.error))),
            ),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: RefreshIndicator(
        onRefresh: () async {
          // also pick up any word the company renamed in its dashboard
          context.findAncestorStateOfType<ShellState>()?.refreshCompany();
          await reload();
        },
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 24), children: [
          ScreenHeader(Session.terms.followups, subtitle: _counts.total == 0 ? 'مفيش حاجة مستنياك' : '${_counts.total} محتاجين منك حاجة'),
          SizedBox(
            height: 44,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              for (final t in _tabs)
                Padding(
                  padding: const EdgeInsetsDirectional.only(end: 8),
                  child: FilterPill(
                    label: t.$2,
                    count: _count(t.$1),
                    selected: _kind == t.$1,
                    onTap: () {
                      if (_kind == t.$1) return;
                      setState(() {
                        _kind = t.$1;
                        _loading = true;
                      });
                      reload();
                    },
                  ),
                ),
            ]),
          ),
          const SizedBox(height: 12),
          if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
          if (_error != null) ErrorBox(_error!, reload),
          if (!_loading && _error == null && _rows.isEmpty) const EmptyBox('لا يوجد شيء هنا'),
          for (final (i, r) in _rows.indexed) Reveal(delay: staggerDelay(i), child: Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(r))),
        ]),
      ),
    );
  }
}

