import 'package:flutter/material.dart';
import 'shell.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/motion.dart';
import '../core/phone_setup.dart';
import 'lead_work_screen.dart';
import 'plan_panel.dart';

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
  /// The passed visits / overdue follow-ups at the bottom: folded until opened, so today's work comes first.
  bool _showPast = false;
  /// The bookings tab narrowed to one day of the week (DateTime.monday..sunday); null shows every day.
  int? _weekday;

  /// The week as the clinic counts it, Saturday first.
  static const _weekOrder = [DateTime.saturday, DateTime.sunday, DateTime.monday, DateTime.tuesday, DateTime.wednesday, DateTime.thursday, DateTime.friday];

  DateTime? _atOf(_Row r) => parseWall(r.f.at.replaceAll('Z', ''));

  /// One pill per day of the week with the bookings on it, above the list of the bookings tab.
  Widget _weekdayFilter() {
    final counts = <int, int>{};
    for (final r in _rows) {
      final at = _atOf(r);
      if (at != null) counts[at.weekday] = (counts[at.weekday] ?? 0) + 1;
    }
    Widget pill(String label, int? day, int count) => Padding(
          padding: const EdgeInsetsDirectional.only(end: 8),
          child: FilterPill(label: label, count: count, selected: _weekday == day, onTap: () => setState(() => _weekday = day)),
        );
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: SizedBox(
        height: 40,
        child: ListView(scrollDirection: Axis.horizontal, children: [
          pill('كل الأيام', null, _rows.length),
          for (final d in _weekOrder) pill(_weekdays[d - 1], d, counts[d] ?? 0),
        ]),
      ),
    );
  }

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
                  if (at != null) Padding(padding: const EdgeInsets.only(top: 2), child: Row(children: [Icon(Icons.schedule_rounded, size: 14, color: Pal.primary), const SizedBox(width: 4), Text(prettyDate(at), style: TextStyle(color: Pal.primary, fontSize: 13, fontWeight: FontWeight.w700))])),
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
            if (f.reminderLate) Chip2('التذكير متأخر', color: Pal.error),
            if (f.reminderOutcome != null) Chip2(f.reminderOutcome!.replaceFirst('reminder_', ''), color: Pal.muted),
          ]),
          if (f.notes != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(f.notes!, style: TextStyle(color: Pal.muted, fontSize: 13))),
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
              child: TextButton(onPressed: Session.canWork ? () => _run(() async {
                        final r = await Api.delete('/reminders/${row.reminderId}');
                        PhoneSetup.refreshAlarms();
                        return r;
                      }, 'تم الإلغاء') : null, child: Text('إلغاء التذكير', style: TextStyle(color: Pal.error))),
            ),
        ]),
      ),
    );
  }

  static const _weekdays = ['الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'];
  static const _monthNames = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

  String _dayLabel(DateTime d, DateTime today) {
    final diff = DateTime(d.year, d.month, d.day).difference(today).inDays;
    final date = '${_weekdays[d.weekday - 1]} ${d.day} ${_monthNames[d.month - 1]}';
    if (diff == 0) return 'اليوم — $date';
    if (diff == 1) return 'غدًا — $date';
    return date;
  }

  /// Bookings and follow-ups in order: upcoming ones by day (today, tomorrow, then each date), earliest first; the ones
  /// whose time has passed in their own folded section at the end (visits waiting for attendance, late follow-ups).
  List<Widget> _byDay() {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final dated = [
      for (final r in _rows)
        if (_kind != 'bookings' || _weekday == null || _atOf(r)?.weekday == _weekday) (r, _atOf(r)),
    ];
    final past = <(_Row, DateTime?)>[];
    final upcoming = <(_Row, DateTime?)>[];
    for (final x in dated) {
      final passed = _kind == 'bookings' ? (x.$1.f.visitPassed || (x.$2 != null && x.$2!.isBefore(now))) : (x.$2 != null && x.$2!.isBefore(today));
      (passed ? past : upcoming).add(x);
    }
    int byTime((_Row, DateTime?) a, (_Row, DateTime?) b) => (a.$2 ?? DateTime(9999)).compareTo(b.$2 ?? DateTime(9999));
    upcoming.sort(byTime);
    past.sort((a, b) => byTime(b, a)); // the most recent first
    final out = <Widget>[];
    var i = 0;
    String? day;
    for (final (r, at) in upcoming) {
      final label = at == null ? 'بدون موعد' : _dayLabel(at, today);
      if (label != day) {
        day = label;
        out.add(SectionTitle(label));
      }
      out.add(Reveal(delay: staggerDelay(i++), child: Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(r))));
    }
    if (_kind == 'bookings' && _weekday != null && dated.isEmpty) out.add(EmptyBox('لا توجد ${Session.terms.bookings} يوم ${_weekdays[_weekday! - 1]}'));
    if (upcoming.isEmpty && past.isNotEmpty) out.add(EmptyBox(_kind == 'bookings' ? 'لا توجد ${Session.terms.bookings} قادمة' : 'لا توجد مهام قادمة'));
    if (past.isNotEmpty) {
      out.add(Padding(
        padding: const EdgeInsets.only(top: 14),
        child: Material(
          color: Pal.card,
          borderRadius: BorderRadius.circular(16),
          child: InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: () => setState(() => _showPast = !_showPast),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
              child: Row(children: [
                Icon(Icons.history_rounded, color: Pal.warn, size: 20),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    _kind == 'bookings' ? 'مواعيد فاتت وتحتاج تسجيل الحضور (${past.length})' : 'متأخرة عن موعدها (${past.length})',
                    style: TextStyle(fontWeight: FontWeight.w700, color: Pal.heading),
                  ),
                ),
                Icon(_showPast ? Icons.expand_less_rounded : Icons.expand_more_rounded, color: Pal.muted),
              ]),
            ),
          ),
        ),
      ));
      if (_showPast) {
        out.add(const SizedBox(height: 10));
        for (final (r, _) in past) out.add(Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(r)));
      }
    }
    return out;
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
          ScreenHeader(Session.terms.followups, subtitle: _counts.total == 0 ? 'لا توجد مهام بانتظارك' : '${_counts.total} بانتظار إجراء منك'),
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
                        _weekday = null;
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
          if (!_loading && _error == null && _rows.isEmpty && _kind != 'examined') const EmptyBox('لا يوجد شيء هنا'),
          if (!_loading && _error == null && _kind == 'bookings' && _rows.isNotEmpty) _weekdayFilter(),
          if (_kind == 'bookings' || _kind == 'scheduled')
            ..._byDay()
          else if (_kind == 'examined' && !_loading && _error == null)
            // the follow-up after the visit: has the client started the treatment plan? (the visits list when the
            // company does not follow plans)
            PlanPanel(
              onChanged: reload,
              fallback: [
                if (_rows.isEmpty) const EmptyBox('لا يوجد شيء هنا'),
                for (final (i, r) in _rows.indexed) Reveal(delay: staggerDelay(i), child: Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(r))),
              ],
            )
          else
            for (final (i, r) in _rows.indexed) Reveal(delay: staggerDelay(i), child: Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(r))),
        ]),
      ),
    );
  }
}

