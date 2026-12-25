import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'booking_screen.dart';
import 'lead_work_screen.dart';

/// «إضافة عميل»: the Call Center employee adds a client and picks, with a radio choice, what it is:
/// - حجز: a walk-in, a client who called the clinic. It goes straight to the booking form, with no call needed first
///   (POST /mobile/leads with forBooking).
/// - كشف قديم: a client who was ALREADY examined (before the CRM, or a day nobody entered it): added like a booking
///   first, then the visit is recorded on its own past day as examined
///   (POST /mobile/bookings/past-visit), so reports and finance count it on that day.
/// - ليد عادي: it lands in the employee's list to call and follow up (POST /mobile/leads without forBooking), and its
///   page opens at once (the screen pops with the new lead's id).
/// A number the company already has, for any of the three: in another campaign or for another service it is added as the
/// client's new version, this employee's; in the same ones it comes to this employee when no colleague holds it. Held by a
/// colleague, a booking or a past visit still makes a new version, and a normal lead is refused with who holds it.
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
  List<Service> _services = [];
  int? _service;
  /// The radio choice: 'booking' (default, as before), 'past' (a visit that already happened) or 'lead' (a normal lead to call).
  String _kind = 'booking';
  bool get _forBooking => _kind != 'lead';
  bool _loading = true;
  bool _busy = false;
  String? _error;
  /// The number is already a lead in the rep's own list: offered to open it instead.
  int? _existingId;

  /// The toast before the booking form: a new client, a known one's new version, or a lead that was free.
  String _added(Map r, String name, String next) => r['version'] == true
      ? '$name مسجّل من قبل، وأُضيف لك كتسجيل جديد. سجّل $next'
      : r['existed'] == true
          ? '$name موجود في النظام، وهو معك الآن. سجّل $next'
          : 'أُضيف $name، سجّل $next';

  @override
  void initState() {
    super.initState();
    Api.get('/services').then((r) {
      final s = ((r['services'] as List?) ?? const []).map((e) => Service(Map<String, dynamic>.from(e as Map))).toList();
      if (mounted) setState(() {
            _services = s;
            if (s.length == 1) _service = s.first.id;
          });
    }).catchError((_) => null);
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
    if (_forBooking && _services.isNotEmpty && _service == null) { setState(() => _error = 'اختر ${Terms.al(t.service)}'); return; }
    setState(() {
      _busy = true;
      _error = null;
      _existingId = null;
    });
    try {
      final r = await Api.post('/leads', {
        'name': name,
        'phone': phone,
        if (_whatsapp.text.trim().isNotEmpty) 'whatsappPhone': _whatsapp.text.trim(),
        if (_notes.text.trim().isNotEmpty) 'notes': _notes.text.trim(),
        if (_campaign != null) 'campaignId': _campaign,
        if (_service != null) 'serviceId': _service,
        if (_forBooking) 'forBooking': true,
      });
      if (!mounted) return;
      if (!_forBooking) {
        toast(context, r['message'] is String ? r['message'] as String : 'تمت إضافة ${Terms.al(t.lead)} إلى قائمتك');
        // back with the new lead's id: the list opens its page at once, so the rep can call it
        final id = (r['lead'] is Map ? ((r['lead'] as Map)['id'] as num?)?.toInt() : null);
        Navigator.pop(context, id ?? true);
        return;
      }
      final lead = Lead(Map<String, dynamic>.from(r['lead'] as Map));
      if (_kind == 'past') {
        toast(context, _added(r, lead.displayName, 'تاريخ ${Terms.al(t.visit)}'));
        await Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => BookingScreen(lead: lead, serviceId: _service, pastVisit: true)));
        return;
      }
      toast(context, _added(r, lead.displayName, Terms.al(t.booking)));
      // straight to the booking: a client added here is one to book, not one to call
      await Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => BookingScreen(lead: lead, serviceId: _service)));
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
        // what is being added: a booking now, or a normal lead to call
        Text('نوع الإضافة', style: TextStyle(fontWeight: FontWeight.w700, color: Pal.text)),
        for (final k in const ['booking', 'past', 'lead'])
          RadioListTile<String>(
            value: k,
            groupValue: _kind,
            onChanged: readOnly ? null : (v) => setState(() { _kind = k; _error = null; _existingId = null; }),
            title: Text(k == 'booking' ? t.booking : k == 'past' ? '${t.visit} تم بالفعل (بتاريخ قديم)' : '${t.lead} عادي'),
            contentPadding: EdgeInsets.zero,
            dense: true,
          ),
        const SizedBox(height: 4),
        Text(
          _kind == 'past'
              ? 'لعميل اتكشف عليه قبل كده: أضف بياناته، وبعدها اختار تاريخ ${Terms.al(t.visit)} اللي فات. يتسجّل ${Terms.al(t.visit)} في يومه ويتحسب في التقارير والحسابات بتاريخه.'
              : _forBooking
              ? 'أضف ${Terms.al(t.client)} لتسجيل ${Terms.al(t.booking)} مباشرة، دون مكالمة.'
              : 'يُضاف ${Terms.al(t.lead)} إلى قائمتك مباشرة لتتصل به وتتابعه.',
          style: TextStyle(color: Pal.muted, height: 1.6),
        ),
        const SizedBox(height: 4),
        Text(
          _forBooking
              ? 'إن كان الرقم مسجّلًا من قبل مع زميل، يُضاف لك كتسجيل جديد ويبقى التسجيل السابق مع صاحبه.'
              : 'إن كان الرقم مسجّلًا من قبل في ${t.campaign} أخرى أو لـ${t.service} أخرى، يُضاف لك كتسجيل جديد ويبقى التسجيل السابق مع صاحبه.',
          style: TextStyle(color: Pal.muted, height: 1.6),
        ),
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
        if (_services.isNotEmpty) ...[
          DropdownButtonFormField<int>(
            value: _service,
            isExpanded: true,
            decoration: InputDecoration(labelText: _forBooking ? 'نوع ${Terms.al(t.service)} *' : 'نوع ${Terms.al(t.service)}', prefixIcon: Icon(Icons.local_offer_rounded, color: Pal.accent)),
            hint: Text('اختر ${Terms.al(t.service)}'),
            items: [for (final s in _services) DropdownMenuItem(value: s.id, child: Text(s.name, overflow: TextOverflow.ellipsis))],
            onChanged: readOnly ? null : (v) => setState(() => _service = v),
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
        GreenButton(_busy ? 'جارٍ الإضافة…' : _kind == 'past' ? 'إضافة وتسجيل ${Terms.al(t.visit)}' : _forBooking ? 'إضافة وتسجيل ${Terms.al(t.booking)}' : 'إضافة ${Terms.al(t.lead)}', Icons.person_add_alt_1_rounded, (_busy || readOnly || _loading) ? null : _save),
      ]),
    );
  }
}
