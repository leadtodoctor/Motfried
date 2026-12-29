import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/phone_setup.dart';
import '../core/result_outbox.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';
import '../widgets/booking_slot_picker.dart';
import '../widgets/common.dart';
import '../widgets/outcome_grid.dart';
import 'booking_screen.dart';
import 'lead_work_screen.dart';
import 'shell.dart';

/// «إضافة رقم جديد»: a number that called and is no lead of the company. The rep gives it a name and, if they like, its
/// status, and each status goes the way it goes on a lead's page: the booking opens the booking form, a follow-up asks
/// for its day and hour, the others are recorded at once. The lead stays with this rep.
///
/// Opened from the card over the call ([onCall]) or from a call in «السجل».
class AddCallerScreen extends StatefulWidget {
  const AddCallerScreen({super.key, required this.phone, this.openChat = false, this.onCall = false});
  final String phone;
  /// «واتساب» was pressed: the chat opens at once, and this form is what the rep comes back to.
  final bool openChat;
  /// The client's call is what brought the rep here: it may still be going on, so the phone's log does not have it yet.
  final bool onCall;
  @override
  State<AddCallerScreen> createState() => _AddCallerScreenState();
}

class _AddCallerScreenState extends State<AddCallerScreen> {
  final _name = TextEditingController();
  final _notes = TextEditingController();
  /// The campaigns this employee is linked to; the lead goes into the one picked (the only one, when there is one).
  List<Map<String, dynamic>> _campaigns = [];
  int? _campaign;
  List<Service> _services = [];
  int? _service;
  Outcome? _outcome;
  DateTime? _remindAt;
  bool _loading = true;
  bool _busy = false;
  String? _error;
  /// The number is already a lead in the rep's own list: offered to open it instead.
  int? _existingId;

  @override
  void initState() {
    super.initState();
    if (widget.openChat) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) openWhatsapp(context, widget.phone);
      });
    }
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
    _notes.dispose();
    super.dispose();
  }

  Future<void> _pickRemind() async {
    final at = await pickCallbackTime(context, initial: _remindAt);
    if (at == null || !mounted) return;
    setState(() => _remindAt = at);
  }

  /// Choosing a status (a second tap takes it back); a follow-up asks for its day and hour at once.
  void _choose(Outcome o) {
    setState(() => _outcome = _outcome?.key == o.key ? null : o);
    if (_outcome?.kind == 'follow_up' && _remindAt == null) _pickRemind();
  }

  Future<void> _save() async {
    if (!requireWork(context)) return;
    final t = Session.terms;
    final name = _name.text.trim();
    final picked = _outcome;
    if (name.isEmpty) { setState(() => _error = 'أدخل اسم ${Terms.al(t.client)}'); return; }
    if (_campaigns.isNotEmpty && _campaign == null) { setState(() => _error = 'اختر ${Terms.al(t.campaign)} التي يتبعها ${Terms.al(t.client)}'); return; }
    if (picked?.kind == 'follow_up' && (_remindAt == null || !_remindAt!.isAfter(DateTime.now()))) {
      toast(context, _remindAt == null ? 'اختر يوم وساعة الاتصال' : 'موعد الاتصال مضى، اختر موعدًا قادمًا');
      _pickRemind();
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _existingId = null;
    });
    final booking = picked?.kind == 'booked';
    final Lead lead;
    try {
      final r = await Api.post('/leads', {
        'name': name,
        'phone': widget.phone,
        if (_notes.text.trim().isNotEmpty) 'notes': _notes.text.trim(),
        if (_campaign != null) 'campaignId': _campaign,
        if (_service != null) 'serviceId': _service,
        if (booking) 'forBooking': true,
        if (widget.onCall) 'fromCall': true,
      });
      lead = Lead(Map<String, dynamic>.from(r['lead'] as Map));
    } catch (e) {
      final existing = e is ApiException && e.body['mine'] == true ? (e.body['leadId'] as num?)?.toInt() : null;
      if (mounted) setState(() {
            _busy = false;
            _error = errorText(e);
            _existingId = existing;
          });
      return;
    }
    if (!mounted) return;
    if (booking) {
      toast(context, 'أُضيف ${lead.displayName}، سجّل ${Terms.al(t.booking)}');
      Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => BookingScreen(lead: lead, serviceId: _service)));
      return;
    }
    // the lead is in: whatever happens to its status, the rep goes on to its page
    final failed = picked == null ? null : await _record(lead, picked);
    if (!mounted) return;
    if (failed != null) {
      toast(context, 'أُضيف ${lead.displayName} دون حالة: $failed', duration: const Duration(seconds: 12));
    } else {
      toast(context, picked == null ? 'تمت إضافة ${Terms.al(t.lead)} إلى قائمتك' : 'أُضيف ${lead.displayName}: ${picked.label}');
    }
    final shell = ShellState.current;
    if (failed == null && picked?.kind == 'follow_up' && shell != null) {
      // postponed: to its place in «متابعة لاحقة», as from a lead's page
      shell.openScheduled(CaseFocus(lead.id, lead.phone));
      return;
    }
    Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: lead.id)));
  }

  /// Records the chosen status as the call's result; why it was refused, or null when it is in.
  Future<String?> _record(Lead lead, Outcome o) async {
    final body = <String, dynamic>{
      'leadId': lead.id,
      'outcome': o.kind,
      if (o.statusId != null) 'statusId': o.statusId,
      if (o.kind == 'follow_up') 'remindAt': _remindAt!.toUtc().toIso8601String(),
      'clientRequestId': ResultOutbox.newRequestId(),
      'recordedAt': DateTime.now().toUtc().toIso8601String(),
    };
    try {
      try {
        await Api.post('/call-results', body);
      } on ApiException catch (e) {
        // no connected call on record (a missed call from «السجل»): the client may have answered in writing
        if (e.code != 'NEEDS_REAL_CALL' || !mounted) rethrow;
        final w = await askWrittenContact(context, lead.displayName);
        if (w == null) return e.message;
        await Api.post('/call-results', {...body, 'contactedVia': w.$1, 'contactNote': w.$2});
      }
      // a follow-up gets its alarm at the exact minute right away
      if (o.kind == 'follow_up') PhoneSetup.refreshAlarms();
      return null;
    } catch (e) {
      return errorText(e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Session.terms;
    final readOnly = !Session.canWork;
    String label(Map<String, dynamic> c) => c['serviceName'] == null ? '${c['name']}' : '${c['name']} — ${c['serviceName']}';
    return Scaffold(
      appBar: AppBar(title: const Text('إضافة رقم جديد')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Card(
          child: ListTile(
            leading: Icon(Icons.phone_callback_rounded, color: Pal.teal),
            title: Align(alignment: AlignmentDirectional.centerStart, child: CopyPhone(widget.phone, style: mono.copyWith(fontSize: 17))),
            subtitle: const Text('رقم غير مسجّل في النظام'),
            trailing: IconButton(tooltip: 'واتساب', onPressed: () => openWhatsapp(context, widget.phone), icon: const Icon(Icons.chat_rounded, color: Pal.whatsapp)),
          ),
        ),
        const SizedBox(height: 12),
        TextField(controller: _name, readOnly: readOnly, textInputAction: TextInputAction.done, decoration: InputDecoration(labelText: 'اسم ${Terms.al(t.client)} *')),
        const SizedBox(height: 12),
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
            decoration: InputDecoration(labelText: 'نوع ${Terms.al(t.service)}', prefixIcon: Icon(Icons.local_offer_rounded, color: Pal.accent)),
            hint: Text('اختر ${Terms.al(t.service)}'),
            items: [for (final s in _services) DropdownMenuItem(value: s.id, child: Text(s.name, overflow: TextOverflow.ellipsis))],
            onChanged: readOnly ? null : (v) => setState(() => _service = v),
          ),
          const SizedBox(height: 4),
        ],
        const SectionTitle('الحالة (اختياري)'),
        OutcomeGrid(selected: _outcome?.key, onChoose: _choose),
        if (_outcome?.kind == 'follow_up') ...[
          const SizedBox(height: 10),
          OutlinedButton.icon(
            onPressed: _pickRemind,
            icon: const Icon(Icons.alarm_rounded),
            label: Text(_remindAt == null ? 'اختر يوم وساعة الاتصال' : 'موعد الاتصال: ${prettyDate(_remindAt!)}'),
          ),
        ],
        const SizedBox(height: 12),
        TextField(controller: _notes, maxLines: 3, readOnly: readOnly, decoration: const InputDecoration(labelText: 'ملاحظات (اختياري)')),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(_error!, style: TextStyle(color: Pal.error, height: 1.5))),
        if (_existingId != null)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: TextButton.icon(
              onPressed: () => Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: _existingId!))),
              icon: const Icon(Icons.open_in_new_rounded, size: 18),
              label: Text('افتح ${Terms.al(t.lead)} الموجود'),
            ),
          ),
        const SizedBox(height: 16),
        GreenButton(
          _busy ? 'جارٍ الإضافة…' : _outcome?.kind == 'booked' ? 'إضافة وتسجيل ${Terms.al(t.booking)}' : 'إضافة إلى النظام',
          Icons.person_add_alt_1_rounded,
          (_busy || readOnly || _loading) ? null : _save,
        ),
      ]),
    );
  }
}
