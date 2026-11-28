import 'package:flutter/material.dart';
import '../core/terms.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

/// Recording a booking: service, visit time, case name, notes. The server returns the summary to copy.
class BookingScreen extends StatefulWidget {
  const BookingScreen({super.key, required this.lead});
  final Lead lead;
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
            if (s.length == 1) _service = s.first.id;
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
    final d = await showDatePicker(context: context, initialDate: now, firstDate: now.subtract(const Duration(days: 1)), lastDate: now.add(const Duration(days: 180)));
    if (d == null || !mounted) return;
    final t = await showTimePicker(context: context, initialTime: const TimeOfDay(hour: 12, minute: 0));
    if (t == null) return;
    setState(() => _when = DateTime(d.year, d.month, d.day, t.hour, t.minute));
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
    try {
      final r = await Api.post('/bookings', {
        'leadId': widget.lead.id,
        'serviceId': _service,
        'scheduledFor': wall(_when!),
        'contactedAt': DateTime.now().toUtc().toIso8601String(),
        'caseName': _case.text.trim(),
        'notes': _notes.text.trim(),
        if (_doctor != null) 'doctorId': _doctor,
      });
      final s = r['summary'];
      setState(() {
        _busy = false;
        _summary = s is Map ? '${s['text'] ?? ''}' : (s?.toString() ?? '');
      });
    } catch (e) {
      setState(() {
        _busy = false;
        _error = errorText(e);
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final readOnly = !Session.canWork;
    if (_summary != null) {
      return Scaffold(
        appBar: AppBar(title: Text('تم تسجيل ${Terms.al(Session.terms.booking)}')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          const Icon(Icons.check_circle, color: Pal.teal, size: 56),
          const SizedBox(height: 12),
          if (_summary!.isNotEmpty) Card(child: Padding(padding: const EdgeInsets.all(14), child: Text(_summary!, style: const TextStyle(height: 1.7)))),
          const SizedBox(height: 12),
          if (_summary!.isNotEmpty) GreenButton('نسخ الملخص', Icons.copy, () => copy(context, _summary!), color: Pal.primaryFill, fg: Pal.onPrimary),
          const SizedBox(height: 10),
          OutlinedButton.icon(onPressed: () => openWhatsapp(context, widget.lead.messagingPhone, text: _summary), icon: const Icon(Icons.chat), label: const Text('أرسله عبر واتساب')),
          const SizedBox(height: 10),
          OutlinedButton(onPressed: () => Navigator.pop(context, true), child: const Text('رجوع')),
        ]),
      );
    }
    return Scaffold(
      appBar: AppBar(title: Text('${Session.terms.booking} — ${widget.lead.displayName}')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (readOnly) const Padding(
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
        OutlinedButton.icon(onPressed: readOnly ? null : _pick, icon: const Icon(Icons.event), label: Text(_when == null ? 'موعد ${Terms.al(Session.terms.visit)}' : prettyDate(_when!))),
        const SizedBox(height: 12),
        TextField(controller: _case, decoration: InputDecoration(labelText: 'اسم ${Terms.al(Session.terms["case"])}'), readOnly: readOnly),
        const SizedBox(height: 12),
        TextField(controller: _notes, maxLines: 3, decoration: const InputDecoration(labelText: 'ملاحظات'), readOnly: readOnly),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_error!, style: const TextStyle(color: Pal.error))),
        const SizedBox(height: 16),
        FilledButton(onPressed: (_busy || readOnly) ? null : _save, child: Text(_busy ? 'جارٍ التسجيل…' : 'تسجيل ${Terms.al(Session.terms.booking)}')),
      ]),
    );
  }
}
