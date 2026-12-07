import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

/// «إضافة عميل»: the Call Center employee adds a lead they found themselves (a walk-in call, a referral). It lands with
/// them, linked to the chosen unit's latest campaign (POST /mobile/leads; source manual_rep). A number the company
/// already has is refused with who holds it.
class AddLeadScreen extends StatefulWidget {
  const AddLeadScreen({super.key});
  @override
  State<AddLeadScreen> createState() => _AddLeadScreenState();
}

class _AddLeadScreenState extends State<AddLeadScreen> {
  final _name = TextEditingController();
  final _phone = TextEditingController();
  final _whatsapp = TextEditingController();
  final _notes = TextEditingController();
  List<Service> _doctors = [];
  int? _doctor;
  bool _loading = true;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    Api.get('/my/doctors').then((r) {
      final d = ((r['doctors'] as List?) ?? const []).map((e) => Service(Map<String, dynamic>.from(e as Map))).toList();
      if (mounted) setState(() {
            _doctors = d;
            if (d.length == 1) _doctor = d.first.id;
            _loading = false;
          });
    }).catchError((e) {
      if (mounted) setState(() {
            _loading = false;
            _error = errorText(e);
          });
      return null;
    });
  }

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    _whatsapp.dispose();
    _notes.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final t = Session.terms;
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً لإضافة ${t.lead}'); return; }
    final name = _name.text.trim();
    final phone = _phone.text.trim();
    if (name.isEmpty) { setState(() => _error = 'أدخل اسم ${Terms.al(t.client)}'); return; }
    if (phone.isEmpty) { setState(() => _error = 'أدخل رقم الهاتف'); return; }
    if (_doctors.length > 1 && _doctor == null) { setState(() => _error = 'اختر ${Terms.al(t.unit)}'); return; }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await Api.post('/leads', {
        'name': name,
        'phone': phone,
        if (_whatsapp.text.trim().isNotEmpty) 'whatsappPhone': _whatsapp.text.trim(),
        if (_notes.text.trim().isNotEmpty) 'notes': _notes.text.trim(),
        if (_doctor != null) 'doctorId': _doctor,
      });
      if (!mounted) return;
      toast(context, 'تمت إضافة ${Terms.al(t.lead)} إلى قائمتك');
      Navigator.pop(context, true);
    } catch (e) {
      if (mounted) setState(() {
            _busy = false;
            _error = errorText(e);
          });
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Session.terms;
    final readOnly = !Session.canWork;
    final noDoctor = !_loading && _doctors.isEmpty;
    return Scaffold(
      appBar: AppBar(title: Text('إضافة ${t.lead} جديد')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text('يُضاف ${Terms.al(t.lead)} إلى قائمتك مباشرة لتتصل به وتتابعه. لا يمكن إضافة رقم موجود من قبل في الشركة.', style: TextStyle(color: Pal.muted, height: 1.6)),
        const SizedBox(height: 16),
        if (noDoctor)
          Card(
            color: Pal.warn,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Text('لم تُربط بأي ${t.unit} بعد. اطلب من المسؤول ربطك من صفحة «التوزيع والربط» لتتمكن من إضافة ${t.leads}.', style: TextStyle(color: Pal.onPrimary, fontWeight: FontWeight.w600, height: 1.5)),
            ),
          ),
        TextField(controller: _name, textInputAction: TextInputAction.next, decoration: InputDecoration(labelText: 'اسم ${Terms.al(t.client)}'), readOnly: readOnly),
        const SizedBox(height: 12),
        TextField(controller: _phone, keyboardType: TextInputType.phone, textDirection: TextDirection.ltr, textInputAction: TextInputAction.next, decoration: const InputDecoration(labelText: 'رقم الهاتف', hintText: '01xxxxxxxxx'), readOnly: readOnly),
        const SizedBox(height: 12),
        TextField(controller: _whatsapp, keyboardType: TextInputType.phone, textDirection: TextDirection.ltr, decoration: const InputDecoration(labelText: 'رقم الواتساب (إن كان مختلفًا)'), readOnly: readOnly),
        if (_doctors.length > 1) ...[
          const SizedBox(height: 12),
          DropdownButtonFormField<int>(
            value: _doctor,
            decoration: InputDecoration(labelText: t.unit),
            items: [for (final d in _doctors) DropdownMenuItem(value: d.id, child: Text(d.name))],
            onChanged: readOnly ? null : (v) => setState(() => _doctor = v),
          ),
        ],
        const SizedBox(height: 12),
        TextField(controller: _notes, maxLines: 3, decoration: const InputDecoration(labelText: 'ملاحظات (اختياري)'), readOnly: readOnly),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_error!, style: TextStyle(color: Pal.error, height: 1.5))),
        const SizedBox(height: 16),
        GreenButton(_busy ? 'جارٍ الإضافة…' : 'إضافة ${t.lead}', Icons.person_add_alt_1_rounded, (_busy || readOnly || noDoctor || _loading) ? null : _save),
      ]),
    );
  }
}
