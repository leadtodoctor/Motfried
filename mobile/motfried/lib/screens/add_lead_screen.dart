import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'lead_work_screen.dart';

/// «إضافة عميل»: the Call Center employee adds a lead they found themselves (a walk-in call, a referral). It lands with
/// them, in one of the campaigns they are linked to (POST /mobile/leads; source manual_rep). A number the company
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
  /// The campaigns this employee is linked to; the lead goes into the one picked (the only one, when there is one).
  List<Map<String, dynamic>> _campaigns = [];
  int? _campaign;
  bool _loading = true;
  bool _busy = false;
  String? _error;
  /// The number is already a lead in the rep's own list: offered to open it instead.
  int? _existingId;

  @override
  void initState() {
    super.initState();
    Api.get('/my/campaigns').then((r) {
      final c = ((r['campaigns'] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
      if (mounted) setState(() {
            _campaigns = c;
            if (c.length == 1) _campaign = (c.first['id'] as num).toInt();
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
    if (_campaigns.isNotEmpty && _campaign == null) { setState(() => _error = 'اختر ${Terms.al(t.campaign)} التي يتبعها ${Terms.al(t.client)}'); return; }
    setState(() {
      _busy = true;
      _error = null;
      _existingId = null;
    });
    try {
      await Api.post('/leads', {
        'name': name,
        'phone': phone,
        if (_whatsapp.text.trim().isNotEmpty) 'whatsappPhone': _whatsapp.text.trim(),
        if (_notes.text.trim().isNotEmpty) 'notes': _notes.text.trim(),
        if (_campaign != null) 'campaignId': _campaign,
      });
      if (!mounted) return;
      toast(context, 'تمت إضافة ${Terms.al(t.lead)} إلى قائمتك');
      Navigator.pop(context, true);
    } catch (e) {
      final existing = e is ApiException && e.body['mine'] == true ? (e.body['leadId'] as num?)?.toInt() : null;
      if (mounted) setState(() {
            _busy = false;
            _error = errorText(e);
            _existingId = existing;
          });
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Session.terms;
    final readOnly = !Session.canWork;
    String label(Map<String, dynamic> c) => c['serviceName'] == null ? '${c['name']}' : '${c['name']} — ${c['serviceName']}';
    return Scaffold(
      appBar: AppBar(title: Text('إضافة ${t.lead} جديد')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text('يُضاف ${Terms.al(t.lead)} إلى قائمتك مباشرة لتتصل به وتتابعه. لا يمكن إضافة رقم موجود من قبل في الشركة.', style: TextStyle(color: Pal.muted, height: 1.6)),
        const SizedBox(height: 16),
        // the campaign the client came from: always asked, first field of the form
        if (_loading)
          const Padding(padding: EdgeInsets.only(bottom: 12), child: LinearProgressIndicator(minHeight: 2))
        else if (_campaigns.isEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Text('لست مرتبطًا بأي ${t.campaign} بعد؛ اطلب من المسؤول ربطك بـ${Terms.al(t.campaign)} لتظهر هنا.', style: TextStyle(color: Pal.warn, height: 1.6)),
          )
        else ...[
          DropdownButtonFormField<int>(
            value: _campaign,
            isExpanded: true,
            decoration: InputDecoration(labelText: '${t.campaign} *', prefixIcon: Icon(Icons.campaign_rounded, color: Pal.accent)),
            hint: Text('اختر ${Terms.al(t.campaign)}'),
            items: [for (final c in _campaigns) DropdownMenuItem(value: (c['id'] as num).toInt(), child: Text(label(c), overflow: TextOverflow.ellipsis))],
            onChanged: readOnly ? null : (v) => setState(() => _campaign = v),
          ),
          const SizedBox(height: 12),
        ],
        TextField(controller: _name, textInputAction: TextInputAction.next, decoration: InputDecoration(labelText: 'اسم ${Terms.al(t.client)}'), readOnly: readOnly),
        const SizedBox(height: 12),
        TextField(controller: _phone, keyboardType: TextInputType.phone, textDirection: TextDirection.ltr, textInputAction: TextInputAction.next, decoration: const InputDecoration(labelText: 'رقم الهاتف', hintText: '01xxxxxxxxx'), readOnly: readOnly),
        const SizedBox(height: 12),
        TextField(controller: _whatsapp, keyboardType: TextInputType.phone, textDirection: TextDirection.ltr, decoration: const InputDecoration(labelText: 'رقم الواتساب (إن كان مختلفًا)'), readOnly: readOnly),
        const SizedBox(height: 12),
        TextField(controller: _notes, maxLines: 3, decoration: const InputDecoration(labelText: 'ملاحظات (اختياري)'), readOnly: readOnly),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_error!, style: TextStyle(color: Pal.error, height: 1.5))),
        if (_existingId != null)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: TextButton.icon(
              onPressed: () => Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: _existingId!))),
              icon: const Icon(Icons.open_in_new_rounded, size: 18),
              label: Text('افتح ${Terms.al(Session.terms.lead)} الموجود'),
            ),
          ),
        const SizedBox(height: 16),
        GreenButton(_busy ? 'جارٍ الإضافة…' : 'إضافة ${t.lead}', Icons.person_add_alt_1_rounded, (_busy || readOnly || _loading) ? null : _save),
      ]),
    );
  }
}
