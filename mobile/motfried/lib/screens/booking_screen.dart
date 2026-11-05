import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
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
  }

  Future<void> _pick() async {
    final now = DateTime.now();
    final d = await showDatePicker(context: context, initialDate: now, firstDate: now.subtract(const Duration(days: 1)), lastDate: now.add(const Duration(days: 180)));
    if (d == null || !mounted) return;
    final t = await showTimePicker(context: context, initialTime: const TimeOfDay(hour: 12, minute: 0));
    if (t == null) return;
    setState(() => _when = DateTime(d.year, d.month, d.day, t.hour, t.minute));
  }

  Future<void> _save() async {
    if (_service == null || _when == null) {
      toast(context, 'اختار الخدمة والميعاد');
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
    if (_summary != null) {
      return Scaffold(
        appBar: AppBar(title: const Text('الحجز اتسجل')),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          const Icon(Icons.check_circle, color: Pal.teal, size: 56),
          const SizedBox(height: 12),
          if (_summary!.isNotEmpty) Card(child: Padding(padding: const EdgeInsets.all(14), child: Text(_summary!, style: const TextStyle(height: 1.7)))),
          const SizedBox(height: 12),
          if (_summary!.isNotEmpty) GreenButton('نسخ الملخص', Icons.copy, () => copy(context, _summary!), color: Pal.primaryFill, fg: Pal.onPrimary),
          const SizedBox(height: 10),
          OutlinedButton.icon(onPressed: () => openWhatsapp(context, widget.lead.messagingPhone, text: _summary), icon: const Icon(Icons.chat), label: const Text('ابعته واتساب')),
          const SizedBox(height: 10),
          OutlinedButton(onPressed: () => Navigator.pop(context), child: const Text('رجوع')),
        ]),
      );
    }
    return Scaffold(
      appBar: AppBar(title: Text('حجز — ${widget.lead.displayName}')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        DropdownButtonFormField<int>(
          value: _service,
          decoration: const InputDecoration(labelText: 'نوع الخدمة'),
          items: [for (final s in _services) DropdownMenuItem(value: s.id, child: Text(s.name))],
          onChanged: (v) => setState(() => _service = v),
        ),
        const SizedBox(height: 12),
        OutlinedButton.icon(onPressed: _pick, icon: const Icon(Icons.event), label: Text(_when == null ? 'ميعاد الزيارة' : prettyDate(_when!))),
        const SizedBox(height: 12),
        TextField(controller: _case, decoration: const InputDecoration(labelText: 'اسم الحالة')),
        const SizedBox(height: 12),
        TextField(controller: _notes, maxLines: 3, decoration: const InputDecoration(labelText: 'ملاحظات')),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_error!, style: const TextStyle(color: Pal.error))),
        const SizedBox(height: 16),
        FilledButton(onPressed: _busy ? null : _save, child: Text(_busy ? 'بيتسجل…' : 'تسجيل الحجز')),
      ]),
    );
  }
}
