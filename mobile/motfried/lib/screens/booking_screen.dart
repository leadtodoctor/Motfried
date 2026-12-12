import 'package:flutter/material.dart';
import '../core/terms.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

/// Recording a booking: service, visit time, case name, notes. The server returns the summary to copy.
/// With [pastVisit] it records a visit that ALREADY happened («كشف قديم»): any past day, saved straight as examined.
class BookingScreen extends StatefulWidget {
  const BookingScreen({super.key, required this.lead, this.serviceId, this.pastVisit = false});
  final bool pastVisit;
  final Lead lead;
  /// The service already picked (when the lead was just added with one).
  final int? serviceId;
  @override
  State<BookingScreen> createState() => _BookingScreenState();
}

class _BookingScreenState extends State<BookingScreen> {
  List<Service> _services = [];
  int? _service;
  /** The campaign's doctors, when the lead's campaign covers several and the client picks one. */
  List<Service> _doctors = [];
  int? _doctor;
  DateTime? _when;
  final _case = TextEditingController();
  final _notes = TextEditingController();
  bool _busy = false;
  String? _summary;
  String? _error;

  @override
  void initState() {
    super.initState();
    _case.text = widget.lead.caseName ?? (widget.lead.unnamed ? '' : widget.lead.name);
    Api.get('/services').then((r) {
      final s = ((r['services'] as List?) ?? const []).map((e) => Service(Map<String, dynamic>.from(e as Map))).toList();
      if (mounted) setState(() {
            _services = s;
            if (widget.serviceId != null && s.any((x) => x.id == widget.serviceId)) {
              _service = widget.serviceId;
            } else if (s.length == 1) {
              _service = s.first.id;
            }
          });
    }).catchError((e) {
      if (mounted) setState(() => _error = errorText(e));
      return null;
    });
    if (widget.lead.needsDoctor) {
      Api.get('/leads/${widget.lead.id}/booking-doctors').then((r) {
        final d = ((r['doctors'] as List?) ?? const []).map((e) => Service(Map<String, dynamic>.from(e as Map))).toList();
        if (mounted) setState(() {
              _doctors = d;
              if (d.length == 1) _doctor = d.first.id;
            });
      }).catchError((e) {
        if (mounted) setState(() => _error = errorText(e));
        return null;
      });
    }
  }

  Future<void> _pick() async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً'); return; }
    final now = DateTime.now();
    final past = widget.pastVisit;
    final d = await showDatePicker(
      context: context,
      initialDate: now,
      // a booking may be taken for any day, even one gone by (the call center books after the fact); after saving a
      // past one the rep is asked whether the client came, and nothing marks it «لم يحضر» on its own
      firstDate: now.subtract(const Duration(days: 3 * 365)),
      lastDate: past ? now : now.add(const Duration(days: 365)),
      helpText: past ? 'تاريخ ${Terms.al(Session.terms.visit)} اللي فات' : null,
    );
    if (d == null || !mounted) return;
    final t = await showTimePicker(context: context, initialTime: const TimeOfDay(hour: 12, minute: 0));
    if (t == null) return;
    final when = DateTime(d.year, d.month, d.day, t.hour, t.minute);
    if (past && when.isAfter(DateTime.now())) {
      if (mounted) toast(context, 'الوقت ده لسه ماجاش؛ اختار وقت فات');
      return;
    }
    setState(() => _when = when);
  }

  Future<void> _save() async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً لتسجيل ${Session.terms.booking}'); return; }
    if (_service == null || _when == null) {
      toast(context, 'اختر ${Terms.al(Session.terms.service)} والموعد');
      return;
    }
    if (widget.lead.needsDoctor && _doctor == null) {
      toast(context, 'اختر ${Terms.al(Session.terms.unit)} الذي سيُحجز عنده');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    if (widget.pastVisit) return _savePast();
    final body = <String, dynamic>{
      'leadId': widget.lead.id,
      'serviceId': _service,
      'scheduledFor': wall(_when!),
      // Cairo wall time, like the visit: the server reads both that way
      'contactedAt': wall(DateTime.now()),
      'caseName': _case.text.trim(),
      'notes': _notes.text.trim(),
      if (_doctor != null) 'doctorId': _doctor,
    };
    try {
      Map<String, dynamic> r;
      try {
        r = await Api.post('/bookings', body);
      } on ApiException catch (e) {
        // no connected call on record: the client may have booked over WhatsApp, as the original app allowed
        if (e.code != 'NEEDS_REAL_CALL' || !mounted) rethrow;
        final w = await askWrittenContact(context, widget.lead.displayName);
        if (w == null) {
          setState(() => _busy = false);
          return;
        }
        r = await Api.post('/bookings', {...body, 'contactedVia': w.$1, 'contactNote': w.$2});
      }
      final s = r['summary'];
      if (!mounted) return;
      setState(() {
        _busy = false;
        _bookingId = (r['id'] as num?)?.toInt();
        _summary = s is Map ? '${s['text'] ?? ''}' : (s?.toString() ?? '');
      });
      // a visit booked after its time: whether the client came is asked right away
      if (_when!.isBefore(DateTime.now()) && _bookingId != null) await _askAttendance();
    } catch (e) {
      if (mounted) setState(() {
            _busy = false;
            _error = errorText(e);
          });
    }
  }

  int? _bookingId;
  String? _attendance;

  /// «كشف قديم»: one call, the visit saved as examined on its day; no summary, no reminder.
  Future<void> _savePast() async {
    try {
      final r = await Api.post('/bookings/past-visit', {
        'leadId': widget.lead.id,
        'serviceId': _service,
        'visitedAt': wall(_when!),
        'caseName': _case.text.trim(),
        'notes': _notes.text.trim(),
        if (_doctor != null) 'doctorId': _doctor,
      });
      if (!mounted) return;
      setState(() {
        _busy = false;
        _bookingId = (r['id'] as num?)?.toInt();
        _summary = '';
        _attendance = 'سُجّل ${Terms.al(Session.terms.visit)} بتاريخ ${prettyDate(_when!)} ✓';
      });
    } catch (e) {
      if (mounted) setState(() {
            _busy = false;
            _error = errorText(e);
          });
    }
  }

  Future<void> _askAttendance() async {
    final name = _case.text.trim().isEmpty ? widget.lead.displayName : _case.text.trim();
    final r = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        backgroundColor: Pal.high,
        title: Text('موعد ${Terms.al(Session.terms.visit)} فات'),
        content: Text('هل حضر $name وتم ${Terms.al(Session.terms.visit)} عليه؟'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('لاحقًا')),
          TextButton(onPressed: () => Navigator.pop(c, 'no'), child: Text('لم يحضر', style: TextStyle(color: Pal.warn))),
          TextButton(onPressed: () => Navigator.pop(c, 'yes'), child: Text('حضر وتم ${Terms.al(Session.terms.visit)}', style: TextStyle(color: Pal.teal))),
        ],
      ),
    );
    if (r == null || !mounted) return;
    try {
      await Api.post('/bookings/$_bookingId/attendance', {'attended': r == 'yes'});
      if (mounted) setState(() => _attendance = r == 'yes' ? 'سُجّل: حضر وتم ${Terms.al(Session.terms.visit)} ✓' : 'سُجّل: لم يحضر');
    } catch (e) {
      if (mounted) toast(context, errorText(e, 'تعذّر تسجيل الحضور — سجّله من ${Terms.al(Session.terms.bookings)}'));
    }
  }

  @override
  Widget build(BuildContext context) {
    final readOnly = !Session.canWork;
    if (_summary != null) {
      return Scaffold(
        appBar: AppBar(title: Text(widget.pastVisit ? 'تم تسجيل ${Terms.al(Session.terms.visit)}' : 'تم تسجيل ${Terms.al(Session.terms.booking)}')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          Icon(Icons.check_circle, color: Pal.teal, size: 56),
          const SizedBox(height: 12),
          if (widget.pastVisit) ...[
            if (_attendance != null) Text(_attendance!, textAlign: TextAlign.center, style: TextStyle(color: Pal.teal, fontWeight: FontWeight.w700)),
            const SizedBox(height: 12),
            OutlinedButton(onPressed: () => Navigator.pop(context, true), child: const Text('رجوع')),
          ] else ...[
          if (_summary!.isNotEmpty) Card(child: Padding(padding: const EdgeInsets.all(14), child: Text(_summary!, style: const TextStyle(height: 1.7)))),
          const SizedBox(height: 12),
          if (_summary!.isNotEmpty) GreenButton('نسخ الملخص', Icons.copy, () => copy(context, _summary!), color: Pal.primaryFill, fg: Pal.onPrimary),
          const SizedBox(height: 10),
          OutlinedButton.icon(onPressed: () => openWhatsapp(context, widget.lead.messagingPhone, text: _summary), icon: const Icon(Icons.chat), label: const Text('أرسله عبر واتساب')),
          const SizedBox(height: 10),
          if (_attendance != null)
            Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(_attendance!, textAlign: TextAlign.center, style: TextStyle(color: Pal.teal, fontWeight: FontWeight.w700)))
          else if (_bookingId != null && _when != null && _when!.isBefore(DateTime.now()))
            Padding(padding: const EdgeInsets.only(bottom: 10), child: OutlinedButton(onPressed: _askAttendance, child: Text('سجّل: حضر وتم ${Terms.al(Session.terms.visit)} أم لم يحضر'))),
          OutlinedButton(onPressed: () => Navigator.pop(context, true), child: const Text('رجوع')),
          ],
        ]),
      );
    }
    return Scaffold(
      appBar: AppBar(title: Text('${widget.pastVisit ? '${Session.terms.visit} تم' : Session.terms.booking} — ${widget.lead.displayName}')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (readOnly) Padding(
          padding: EdgeInsets.only(bottom: 16),
          child: Card(
            color: Pal.warn,
            child: Padding(
              padding: EdgeInsets.all(12),
              child: Row(children: [
                Icon(Icons.lock_outline, color: Pal.onPrimary, size: 20),
                SizedBox(width: 8),
                Expanded(child: Text('للقراءة فقط — يتطلب اشتراكاً نشطاً', style: TextStyle(color: Pal.onPrimary, fontWeight: FontWeight.w600))),
              ]),
            ),
          ),
        ),
        if (widget.lead.needsDoctor) ...[
          DropdownButtonFormField<int>(
            value: _doctor,
            decoration: InputDecoration(labelText: Session.terms.unit),
            items: [for (final d in _doctors) DropdownMenuItem(value: d.id, child: Text(d.name))],
            onChanged: readOnly ? null : (v) => setState(() => _doctor = v),
          ),
          const SizedBox(height: 12),
        ],
        DropdownButtonFormField<int>(
          value: _service,
          decoration: InputDecoration(labelText: 'نوع ${Terms.al(Session.terms.service)}'),
          items: [for (final s in _services) DropdownMenuItem(value: s.id, child: Text(s.name))],
          onChanged: readOnly ? null : (v) => setState(() => _service = v),
        ),
        const SizedBox(height: 12),
        OutlinedButton.icon(onPressed: readOnly ? null : _pick, icon: const Icon(Icons.event), label: Text(_when == null ? (widget.pastVisit ? 'تاريخ ${Terms.al(Session.terms.visit)} اللي فات' : 'موعد ${Terms.al(Session.terms.visit)}') : prettyDate(_when!))),
        if (!widget.pastVisit && _when != null && _when!.isBefore(DateTime.now()))
          Padding(padding: const EdgeInsets.only(top: 6), child: Text('هذا الموعد فات — بعد الحفظ ستسجّل هل حضر أم لا', style: TextStyle(color: Pal.warn, fontSize: 12))),
        const SizedBox(height: 12),
        TextField(controller: _case, decoration: InputDecoration(labelText: 'اسم ${Terms.al(Session.terms["case"])}'), readOnly: readOnly),
        const SizedBox(height: 12),
        TextField(controller: _notes, maxLines: 3, decoration: const InputDecoration(labelText: 'ملاحظات'), readOnly: readOnly),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_error!, style: TextStyle(color: Pal.error))),
        const SizedBox(height: 16),
        FilledButton(onPressed: (_busy || readOnly) ? null : _save, child: Text(_busy ? 'جارٍ التسجيل…' : widget.pastVisit ? 'تسجيل ${Terms.al(Session.terms.visit)} (تم)' : 'تسجيل ${Terms.al(Session.terms.booking)}')),
      ]),
    );
  }
}
