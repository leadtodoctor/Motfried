import 'package:flutter/material.dart';
import 'shell.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/terms.dart';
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
  /// The original app's filters: a search, the day it is due, the day a booking was made, what is due now only, and
  /// the bookings whose reminder went unanswered.
  String _q = '';
  String _when = 'all';
  DateTime? _onDay;
  String _booked = 'any';
  bool _dueOnly = false;
  bool _unreached = false;

  void _resetFilters() {
    _weekday = null;
    _q = '';
    _when = 'all';
    _onDay = null;
    _booked = 'any';
    _dueOnly = false;
    _unreached = false;
  }

  static DateTime _dayOf(DateTime d) => DateTime(d.year, d.month, d.day);

  bool _due(_Row r) {
    final f = r.f, now = DateTime.now();
    if (_kind == 'scheduled') return !(_atOf(r)?.isAfter(now) ?? false);
    if (_kind == 'bookings') {
      final dueAt = f.reminderDueAt == null ? null : parseWall(f.reminderDueAt!);
      return f.visitPassed || f.unreachedPending || (f.reminderOutcome == null && dueAt != null && !dueAt.isAfter(now));
    }
    return true;
  }

  /// Whether a row passes the search and the filters set above the list.
  bool _passes(_Row r) {
    final f = r.f;
    final q = _q.trim().toLowerCase();
    if (q.isNotEmpty) {
      final hay = [f.leadName, f.leadPhone, f.caseName ?? '', f.doctorName ?? '', f.altPhone ?? ''].join(' ').toLowerCase();
      if (!hay.contains(q)) return false;
    }
    if (_kind != 'scheduled' && _kind != 'bookings') return true;
    final at = _atOf(r);
    final today = _dayOf(DateTime.now());
    if (_when != 'all') {
      if (at == null) return false;
      final d = _dayOf(at);
      if (_when == 'today' && d != today) return false;
      if (_when == 'tomorrow' && d != today.add(const Duration(days: 1))) return false;
      if (_when == 'week' && (d.isBefore(today) || !d.isBefore(today.add(const Duration(days: 7))))) return false;
      if (_when == 'day' && _onDay != null && d != _dayOf(_onDay!)) return false;
    }
    if (_kind == 'bookings') {
      if (_unreached != f.unreachedPending) return false;
      if (_booked != 'any') {
        final b = f.bookedAt == null ? null : DateTime.tryParse('${f.bookedAt!.replaceFirst(' ', 'T').replaceAll('Z', '')}Z')?.toLocal();
        if (b == null) return false;
        final ago = today.difference(_dayOf(b)).inDays;
        if (_booked == 'today' && ago != 0) return false;
        if (_booked == 'yesterday' && ago != 1) return false;
        if (_booked == 'week' && ago > 6) return false;
      }
      if (_weekday != null && at?.weekday != _weekday) return false;
    }
    if (_dueOnly && !_due(r)) return false;
    return true;
  }

  Widget _fpill(String label, bool selected, VoidCallback onTap, {int? count}) => Padding(
        padding: const EdgeInsetsDirectional.only(end: 8),
        child: FilterPill(label: label, count: count, selected: selected, onTap: onTap),
      );

  Widget _row(List<Widget> pills) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: SizedBox(height: 38, child: ListView(scrollDirection: Axis.horizontal, children: pills)),
      );

  /// The filter rows above the list, per tab.
  List<Widget> _filterBar() {
    final out = <Widget>[];
    if (_kind != 'examined') {
      out.add(Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: TextField(
          onChanged: (v) => setState(() => _q = v),
          decoration: InputDecoration(hintText: 'ابحث بالاسم أو الرقم أو اسم ${Terms.al(Session.terms['case'])} أو ${Terms.al(Session.terms.unit)}', prefixIcon: Icon(Icons.search_rounded)),
        ),
      ));
    }
    if (_kind == 'bookings') {
      final unreached = _rows.where((r) => r.f.unreachedPending).length;
      out.add(_row([
        _fpill(Session.terms.bookings, !_unreached, () => setState(() => _unreached = false), count: _rows.length - unreached),
        _fpill('لم يرد', _unreached, () => setState(() => _unreached = true), count: unreached),
      ]));
    }
    if (_kind == 'scheduled' || _kind == 'bookings') {
      final dayLabel = _onDay == null ? 'يوم معيّن' : '${_onDay!.day}/${_onDay!.month}';
      out.add(_row([
        _fpill('الكل', _when == 'all', () => setState(() => _when = 'all')),
        _fpill('اليوم', _when == 'today', () => setState(() => _when = 'today')),
        _fpill('غدًا', _when == 'tomorrow', () => setState(() => _when = 'tomorrow')),
        _fpill('هذا الأسبوع', _when == 'week', () => setState(() => _when = 'week')),
        _fpill(dayLabel, _when == 'day', () async {
          final now = DateTime.now();
          final d = await showDatePicker(context: context, initialDate: _onDay ?? now, firstDate: now.subtract(const Duration(days: 60)), lastDate: now.add(const Duration(days: 180)));
          if (d != null && mounted) setState(() {
                _onDay = d;
                _when = 'day';
              });
        }),
        _fpill('ما حان وقته فقط', _dueOnly, () => setState(() => _dueOnly = !_dueOnly)),
      ]));
    }
    if (_kind == 'bookings') {
      out.add(_row([
        _fpill('كل ${Session.terms.bookings}', _booked == 'any', () => setState(() => _booked = 'any')),
        _fpill('حُجز اليوم', _booked == 'today', () => setState(() => _booked = 'today')),
        _fpill('حُجز أمس', _booked == 'yesterday', () => setState(() => _booked = 'yesterday')),
        _fpill('حُجز هذا الأسبوع', _booked == 'week', () => setState(() => _booked = 'week')),
      ]));
    }
    return out;
  }

  /// The week as the clinic counts it, Saturday first.
  static const _weekOrder = [DateTime.saturday, DateTime.sunday, DateTime.monday, DateTime.tuesday, DateTime.wednesday, DateTime.thursday, DateTime.friday];

  /// A follow-up's time comes as a UTC stamp, a booking's as the clinic's wall time.
  DateTime? _atOf(_Row r) {
    final s = r.f.at;
    if (s.isEmpty) return null;
    if (_kind == 'scheduled') return DateTime.tryParse('${s.replaceFirst(' ', 'T').replaceAll('Z', '')}Z')?.toLocal();
    return parseWall(s.replaceAll('Z', ''));
  }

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

  /// The reminder call's outcome (أكّد / لم يرد / أجّل / ألغى). When the server asks for a real call first, the rep can
  /// record that the client answered in writing.
  Future<void> _reminderOutcome(FollowUp f, String outcome) async {
    if (!requireWork(context) || f.bookingId == null) return;
    String? resched;
    if (outcome == 'reminder_rescheduled') {
      final now = DateTime.now();
      final d = await showDatePicker(context: context, initialDate: now, firstDate: now, lastDate: now.add(const Duration(days: 180)));
      if (d == null || !mounted) return;
      final t = await showTimePicker(context: context, initialTime: const TimeOfDay(hour: 12, minute: 0));
      if (t == null) return;
      resched = wall(DateTime(d.year, d.month, d.day, t.hour, t.minute));
    }
    if (outcome == 'reminder_cancelled') {
      final name = f.caseName ?? f.leadName;
      if (!await confirm(context, 'ألغى ${Terms.al(Session.terms.booking)}؟', '${Session.terms.booking} $name سيُلغى من النظام ويختفي من ${Session.terms.bookings}. لا يمكن التراجع عن هذه الخطوة.', yes: 'ألغى ${Terms.al(Session.terms.booking)}')) return;
    }
    final body = {'outcome': outcome, if (resched != null) 'rescheduledTo': resched};
    try {
      await Api.post('/bookings/${f.bookingId}/reminder-call', body);
      if (mounted) toast(context, _reminderDone[outcome] ?? 'تم التسجيل ✓');
    } on ApiException catch (e) {
      if (e.code == 'NEEDS_REAL_CALL' && mounted) {
        final w = await askWrittenContact(context, f.caseName ?? f.leadName);
        if (w != null) {
          try {
            await Api.post('/bookings/${f.bookingId}/reminder-call', {...body, 'contactedVia': w.$1, 'contactNote': w.$2});
            if (mounted) toast(context, _reminderDone[outcome] ?? 'تم التسجيل ✓');
          } catch (e2) {
            if (mounted) toast(context, errorText(e2));
          }
        }
      } else if (mounted) {
        toast(context, e.message);
      }
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    reload();
  }

  static Map<String, String> get _reminderDone => {
    'reminder_confirmed': 'سُجّل: أكّد الحضور ✓',
    'reminder_no_answer': 'سُجّل: لم يرد ✓ — تجده في «لم يرد»',
    'reminder_cancelled': 'سُجّل: ألغى ${Terms.al(Session.terms.booking)} ✓',
    'reminder_rescheduled': 'سُجّل: تأجّل الموعد ✓',
  };

  static Map<String, String> get _reminderSettled => {
    'reminder_confirmed': 'أكّد الموعد',
    'reminder_no_answer': 'لم يرد — اتصل به مرة أخرى',
    'reminder_cancelled': 'ألغى الموعد',
    'reminder_rescheduled': 'أجّل الموعد',
  };

  Future<void> _attendance(FollowUp f, bool attended) async {
    if (!requireWork(context)) return;
    final name = f.caseName ?? f.leadName;
    final ok = await confirm(
      context,
      attended ? '${Session.terms['attended']}؟' : 'لم يحضر؟',
      attended
          ? 'يعني أن $name حضر إلى ${Terms.al(Session.terms['place'])} وتم ${Terms.al(Session.terms.visit)} عليه. يُسجّل باسمك ويظهر في صفحة ${Terms.al(Session.terms['place'])} ولوحة التحكم، ولا يمكن التراجع عنه من التطبيق.'
          : 'يعني أن $name لم يحضر في موعده. يُسجّل باسمك ويظهر في صفحة ${Terms.al(Session.terms['place'])} ولوحة التحكم، ولا يمكن التراجع عنه من التطبيق.',
      yes: attended ? 'نعم، ${Session.terms['attended']}' : 'نعم، لم يحضر',
    );
    if (!ok) return;
    return _run(() => Api.post('/bookings/${f.bookingId}/attendance', {'attended': attended}), attended ? 'سُجّل ${Terms.al(Session.terms.visit)} ✓ — ستراه ${Terms.al(Session.terms['place'])}' : 'سُجّل أن ${Terms.al(Session.terms.client)} لم يحضر');
  }

  Future<void> _rename(FollowUp f) async {
    if (!requireWork(context)) return;
    final c = TextEditingController(text: f.caseName ?? '');
    final ok = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        backgroundColor: Pal.high,
        title: Text('اسم ${Terms.al(Session.terms['case'])}'),
        content: TextField(controller: c, decoration: const InputDecoration(labelText: 'اسم من سيُكشف عليه')),
        actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('إلغاء')), TextButton(onPressed: () => Navigator.pop(d, true), child: const Text('حفظ'))],
      ),
    );
    if (ok == true) await _run(() => Api.patch('/bookings/${f.bookingId}/case-name', {'caseName': c.text.trim()}), 'عُدّل اسم ${Terms.al(Session.terms['case'])} ✓');
  }

  /// The company's «نص مكالمة التذكير», filled for this booking, to the clipboard.
  Future<void> _copyReminderText(FollowUp f) async {
    try {
      final r = await Api.get('/leads/${f.leadId}/message/reminder_call_script');
      final text = '${r['text'] ?? ''}'.trim();
      if (!mounted) return;
      if (text.isEmpty) {
        toast(context, 'لا يوجد نص للتذكير — راجع قالب «نص مكالمة التذكير» في لوحة التحكم');
      } else {
        await copy(context, text);
      }
    } catch (e) {
      if (mounted) toast(context, 'لا يوجد نص للتذكير — راجع قالب «نص مكالمة التذكير» في لوحة التحكم');
    }
  }

  /// WhatsApp with the doctor's ready reminder message written in (an empty chat when there is none).
  Future<void> _whatsappReminder(FollowUp f) async {
    String? text;
    try {
      final r = await Api.get('/leads/${f.leadId}/doctor-messages');
      final msgs = ((r['messages'] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
      final m = msgs.where((m) => '${m['title']}'.contains('تذكير')).firstOrNull ?? msgs.where((m) => '${m['text']}'.contains('نذكّر')).firstOrNull;
      text = m == null ? null : '${m['text'] ?? ''}';
    } catch (_) {}
    if (!mounted) return;
    if (text == null) toast(context, 'لا توجد رسالة تذكير جاهزة لهذا ${Session.terms.unit} — فُتحت المحادثة فارغة');
    await openWhatsapp(context, f.messagingPhone, text: text);
  }

  Widget _pill(String label, VoidCallback onTap, {Color? color, bool filled = false}) => filled
      ? FilledButton(onPressed: Session.canWork ? onTap : null, style: FilledButton.styleFrom(minimumSize: const Size(0, 40), padding: const EdgeInsets.symmetric(horizontal: 14)), child: Text(label))
      : OutlinedButton(
          onPressed: Session.canWork ? onTap : null,
          style: OutlinedButton.styleFrom(minimumSize: const Size(0, 40), padding: const EdgeInsets.symmetric(horizontal: 14)),
          child: Text(label, style: color == null ? null : TextStyle(color: color)),
        );

  String _stampText(String? s) {
    if (s == null || s.isEmpty) return '';
    final utc = DateTime.tryParse('${s.replaceFirst(' ', 'T').replaceAll('Z', '')}Z');
    return utc == null ? s : prettyDate(utc.toLocal());
  }

  Widget _card(_Row row) {
    final f = row.f;
    final at = _atOf(row);
    final isBooking = f.bookingId != null;
    final callable = Session.callOpen;
    void call(String phone) => callable ? dial(context, phone) : toast(context, Session.closedHoursText);
    final settled = f.reminderOutcome == null ? null : _reminderSettled[f.reminderOutcome];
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
                  Text(f.leadPhone, textDirection: TextDirection.ltr, style: mono.copyWith(color: Pal.muted, fontSize: 13)),
                  if (at != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 2),
                      child: Row(children: [
                        Icon(Icons.schedule_rounded, size: 14, color: Pal.primary),
                        const SizedBox(width: 4),
                        Flexible(child: Text(prettyDate(at), style: TextStyle(color: Pal.primary, fontSize: 13, fontWeight: FontWeight.w700))),
                      ]),
                    ),
                ]),
              ),
              IconButton.filledTonal(
                style: IconButton.styleFrom(backgroundColor: (callable ? Pal.teal : Pal.muted).withValues(alpha: 0.15)),
                onPressed: () => call(f.leadPhone),
                icon: Icon(Icons.call_rounded, color: callable ? Pal.teal : Pal.muted),
              ),
              IconButton.filledTonal(
                style: IconButton.styleFrom(backgroundColor: Pal.whatsapp.withValues(alpha: 0.15)),
                onPressed: () => isBooking && _kind == 'bookings' && !f.visitPassed ? _whatsappReminder(f) : openWhatsapp(context, f.messagingPhone),
                icon: const Icon(Icons.chat_rounded, color: Pal.whatsapp),
              ),
            ]),
          ),
          const SizedBox(height: 6),
          Wrap(spacing: 6, runSpacing: 4, children: [
            if (isBooking && [f.doctorName, f.serviceName].any((x) => x != null)) Chip2([f.doctorName, f.serviceName].whereType<String>().join(' — ')),
            if (!isBooking && f.serviceName != null) Chip2(f.serviceName!),
            if (f.reminderReasonLabel != null) Chip2(f.reminderReasonLabel!, color: Pal.warn),
            if (f.bookedByName != null) Chip2('محوّل من ${f.bookedByName}', color: Pal.accent),
            if (_kind == 'untouched' && f.callsLeftToday != null) Chip2(f.callsLeftToday! > 0 ? 'بقي ${f.callsLeftToday} مكالمة اليوم' : 'انتهت مكالمات اليوم', color: Pal.muted),
          ]),
          if (f.notes != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(f.notes!, style: TextStyle(color: Pal.muted, fontSize: 13))),
          if (f.altPhone != null)
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton.icon(
                onPressed: () => call(f.altPhone!),
                icon: const Icon(Icons.call_outlined, size: 18),
                label: Text('اتصل بالرقم الآخر${f.altName == null ? '' : ' (${f.altName})'}'),
              ),
            ),
          if (isBooking && _kind == 'bookings') ...[
            const SizedBox(height: 6),
            if (f.visitPassed) ...[
              Text(f.resultOverdue ? 'فات الموعد ولم يُسجَّل الحضور' : 'اليوم — سجّله حين تعرف من ${Terms.al(Session.terms['place'])}', style: TextStyle(color: Pal.warn, fontSize: 12, fontWeight: FontWeight.w600)),
              const SizedBox(height: 6),
              Wrap(spacing: 8, runSpacing: 8, children: [
                _pill('${Session.terms['attended']}', () => _attendance(f, true), color: Pal.teal),
                _pill('لم يحضر', () => _attendance(f, false), color: Pal.warn),
              ]),
            ] else ...[
              if (f.reminderDueAt != null && settled == null)
                Text(f.reminderLate ? '⚠ مكالمة التذكير تأخرت — كانت ${prettyDate(parseWall(f.reminderDueAt!) ?? DateTime.now())}' : 'مكالمة التذكير: ${prettyDate(parseWall(f.reminderDueAt!) ?? DateTime.now())}',
                    style: TextStyle(color: f.reminderLate ? Pal.error : Pal.muted, fontSize: 12, fontWeight: FontWeight.w600)),
              if (settled != null)
                Text('$settled ✓${f.reminderCallAt == null ? '' : ' · ${_stampText(f.reminderCallAt)}'}', style: TextStyle(color: Pal.teal, fontSize: 12, fontWeight: FontWeight.w600)),
              if (f.unreachedPending)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    'لم يرد — المحاولة الثانية: ${f.noAnswerCount >= 2 ? 'الرنّة ✓' : 'اتصل به مرة أخرى واضغط «لم يرد» إن لم يرد'} · ${f.unreachedMessageSent ? 'الواتساب ✓' : 'أرسل له واتساب'}',
                    style: TextStyle(color: Pal.warn, fontSize: 12),
                  ),
                ),
              const SizedBox(height: 6),
              Wrap(spacing: 8, runSpacing: 8, children: [
                _pill('أكّد', () => _reminderOutcome(f, 'reminder_confirmed'), color: Pal.teal),
                _pill('لم يرد', () => _reminderOutcome(f, 'reminder_no_answer')),
                _pill('أجّل', () => _reminderOutcome(f, 'reminder_rescheduled')),
                _pill('ألغى', () => _reminderOutcome(f, 'reminder_cancelled'), color: Pal.error),
              ]),
              const SizedBox(height: 6),
              Wrap(spacing: 4, runSpacing: 0, crossAxisAlignment: WrapCrossAlignment.center, children: [
                TextButton.icon(onPressed: () => _copyReminderText(f), icon: const Icon(Icons.copy_rounded, size: 16), label: const Text('نسخ نص التذكير')),
                if (f.reminderMessageAt != null)
                  Padding(padding: const EdgeInsets.symmetric(horizontal: 8), child: Text('📨 أُرسلت رسالة التذكير ✓', style: TextStyle(color: Pal.teal, fontSize: 12, fontWeight: FontWeight.w600)))
                else
                  TextButton(
                    onPressed: Session.canWork ? () => _run(() => Api.post('/bookings/${f.bookingId}/reminder-message'), 'سُجّل أن رسالة التذكير أُرسلت ✓') : null,
                    child: const Text('📨 أرسلت رسالة التذكير؟ علّم هنا'),
                  ),
                TextButton(onPressed: Session.canWork ? () => _rename(f) : null, child: Text('اسم ${Terms.al(Session.terms['case'])}')),
              ]),
            ],
          ],
          if (_kind == 'scheduled' && row.reminderId != null)
            Align(
              alignment: AlignmentDirectional.centerEnd,
              child: TextButton(
                onPressed: Session.canWork
                    ? () async {
                        if (!await confirm(context, 'إلغاء التذكير؟', 'تذكير ${f.leadName} سيُحذف من النظام ولن يرن على الهاتف. يمكنك إنشاء تذكير جديد في أي وقت.', yes: 'إلغاء التذكير')) return;
                        await _run(() async {
                          final r = await Api.delete('/reminders/${row.reminderId}');
                          PhoneSetup.refreshAlarms();
                          return r;
                        }, 'أُلغي التذكير ✓');
                      }
                    : null,
                child: Text('إلغاء التذكير', style: TextStyle(color: Pal.error)),
              ),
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
        if (_passes(r)) (r, _atOf(r)),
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
    if (dated.isEmpty && _rows.isNotEmpty) {
      out.add(EmptyBox(_kind == 'bookings' && _weekday != null && _q.trim().isEmpty ? 'لا توجد ${Session.terms.bookings} يوم ${_weekdays[_weekday! - 1]}' : (_unreached ? 'لا توجد ${Session.terms.bookings} لم يرد أصحابها' : 'لا توجد نتائج مطابقة')));
      return out;
    }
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
                        _resetFilters();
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
          if (!_loading && _error == null && _rows.isNotEmpty) ..._filterBar(),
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
            for (final (i, r) in _rows.where(_passes).indexed) Reveal(delay: staggerDelay(i), child: Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(r))),
        ]),
      ),
    );
  }
}

