import 'package:flutter/material.dart';
import '../core/terms.dart';
import '../core/api.dart';
import '../core/device_calls.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/recording_sheet.dart';
import 'booking_screen.dart';

/// Working one lead: call, message, record the outcome (with call-log evidence), notes, follow-up, close, booking.
class LeadWorkScreen extends StatefulWidget {
  const LeadWorkScreen({super.key, required this.leadId});
  final int leadId;
  @override
  State<LeadWorkScreen> createState() => _LeadWorkScreenState();
}

class _LeadWorkScreenState extends State<LeadWorkScreen> {
  Lead? _lead;
  List<LeadEvent> _events = [];
  List<Map<String, dynamic>> _messages = [];
  String? _error;
  String? _outcome;
  /// The outcome button chosen (a company status or the booking).
  Outcome? get _picked {
    for (final o in callOutcomes) {
      if (o.key == _outcome) return o;
    }
    return null;
  }

  Color _colorOf(Outcome o) {
    final c = o.color;
    if (c != null && c.length == 7 && c.startsWith('#')) {
      final v = int.tryParse(c.substring(1), radix: 16);
      if (v != null) return Color(0xFF000000 | v);
    }
    return statusColor(o.kind);
  }
  DateTime? _remindAt;
  bool _busy = false;
  DateTime _openedAt = DateTime.now();
  final _notes = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await Api.get('/leads/${widget.leadId}');
      final lead = Lead(Map<String, dynamic>.from(r['lead'] as Map));
      if (!mounted) return;
      setState(() {
        _lead = lead;
        _error = null;
        if (_notes.text.isEmpty) _notes.text = lead.notes ?? '';
      });
      Api.get('/leads/${widget.leadId}/activity').then((a) {
        if (mounted) setState(() => _events = ((a['events'] as List?) ?? const []).map((e) => LeadEvent(Map<String, dynamic>.from(e as Map))).toList().reversed.toList());
      }).catchError((_) {});
      Api.get('/leads/${widget.leadId}/doctor-messages').then((m) {
        if (mounted) setState(() => _messages = ((m['messages'] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e as Map)).toList());
      }).catchError((_) {});
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    }
  }

  Future<void> _call(String phone) async {
    _openedAt = DateTime.now();
    await dial(context, phone);
  }

  Future<void> _saveNotes() async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً'); return; }
    try {
      await Api.patch('/leads/${widget.leadId}', {'notes': _notes.text});
      if (mounted) toast(context, 'تم حفظ الملاحظات ✓');
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
  }

  Future<void> _pickRemind() async {
    final now = DateTime.now();
    final d = await showDatePicker(context: context, initialDate: now.add(const Duration(days: 1)), firstDate: now, lastDate: now.add(const Duration(days: 365)));
    if (d == null || !mounted) return;
    final t = await showTimePicker(context: context, initialTime: const TimeOfDay(hour: 12, minute: 0));
    if (t == null) return;
    setState(() => _remindAt = DateTime(d.year, d.month, d.day, t.hour, t.minute));
  }

  /// The phone's own record of the call just made to this lead, if any.
  Future<Map<String, dynamic>> _evidence(Lead l) async {
    if (!await DeviceCalls.hasPermission()) return {};
    final rows = await DeviceCalls.since(_openedAt.subtract(const Duration(minutes: 2)), onlyWorkLine: false);
    final tail = digits(l.phone).replaceAll('+', '');
    final key = tail.length > 8 ? tail.substring(tail.length - 8) : tail;
    for (final e in rows) {
      if (digits(e.number ?? '').contains(key)) {
        return {'direction': DeviceCalls.direction(e.callType), 'durationSeconds': e.duration ?? 0};
      }
    }
    return {};
  }

  Future<void> _submit() async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً لتسجيل النتيجة'); return; }
    final l = _lead;
    final picked = _picked;
    if (l == null || picked == null) return;
    final outcome = picked.kind;
    if (outcome == 'booked') {
      await Navigator.push(context, MaterialPageRoute(builder: (_) => BookingScreen(lead: l)));
      // the call's recording, offered only when the phone's log shows an answered call to this lead
      if (mounted) await RecordingSheet.maybeShow(context, leadId: l.id, phone: l.phone, openedAt: _openedAt, onlyConnected: true);
      _load();
      return;
    }
    if (outcome == 'follow_up' && _remindAt == null) {
      toast(context, 'اختر موعد ${Terms.al(Session.terms["followup"])}');
      return;
    }
    setState(() => _busy = true);
    final body = <String, dynamic>{
      'leadId': l.id,
      'outcome': outcome,
      if (picked.statusId != null) 'statusId': picked.statusId,
      'notes': _notes.text,
      if (outcome == 'follow_up') 'remindAt': _remindAt!.toUtc().toIso8601String(),
      ...await _evidence(l),
    };
    try {
      await _post(body);
      if (!mounted) return;
      toast(context, 'تم التسجيل ✓');
      // the result is recorded; attaching the call's recording is offered after it and can always be skipped
      await RecordingSheet.maybeShow(context, leadId: l.id, phone: l.phone, openedAt: _openedAt);
      if (!mounted) return;
      Navigator.pop(context);
    } on ApiException catch (e) {
      if (e.code == 'NEEDS_REAL_CALL' && mounted) {
        final w = await _askWritten();
        if (w != null) {
          try {
            await Api.post('/call-results', {...body, 'contactedVia': w.$1, 'contactNote': w.$2});
            if (!mounted) return;
            toast(context, 'تم التسجيل ✓');
            Navigator.pop(context);
            return;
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
    if (mounted) setState(() => _busy = false);
  }

  /// Uploads the call log first, then posts; the server may need a moment to see the call, so it retries with a growing delay.
  Future<void> _post(Map<String, dynamic> body) async {
    try {
      await DeviceCalls.sync();
    } catch (_) {}
    const delays = [0, 2, 4, 6];
    for (var i = 0; i < delays.length; i++) {
      if (delays[i] > 0) await Future.delayed(Duration(seconds: delays[i]));
      try {
        await Api.post('/call-results', body);
        return;
      } on ApiException catch (e) {
        if (e.code != 'NEEDS_REAL_CALL' || i == delays.length - 1) rethrow;
        try {
          await DeviceCalls.sync();
        } catch (_) {}
      }
    }
  }

  Future<(String, String)?> _askWritten() async {
    final note = TextEditingController();
    return showDialog<(String, String)>(
      context: context,
      builder: (c) => AlertDialog(
        backgroundColor: Pal.high,
        title: const Text('لا توجد مكالمة مسجلة'),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          const Text('إذا ردّ العميل كتابةً عبر واتساب فاكتب ما قاله.'),
          const SizedBox(height: 10),
          TextField(controller: note, maxLines: 3, decoration: const InputDecoration(hintText: 'ما قاله العميل…')),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('إلغاء')),
          TextButton(onPressed: () => note.text.trim().isEmpty ? null : Navigator.pop(c, ('whatsapp', note.text.trim())), child: const Text('تم التواصل كتابةً')),
        ],
      ),
    );
  }

  Future<void> _sendMessage(Map<String, dynamic> m) =>
      messageOnWhatsapp(context, _lead!, url: '${m['whatsappUrl'] ?? ''}', text: '${m['text'] ?? ''}');

  Future<void> _closeLead() async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً'); return; }
    if (!await confirm(context, 'إغلاق الليد', 'هل أنت متأكد من رغبتك في إغلاقه؟', yes: 'إغلاق')) return;
    try {
      await Api.post('/call-results', {'leadId': widget.leadId, 'outcome': 'not_interested', 'notes': _notes.text, ...await _evidence(_lead!)});
      if (!mounted) return;
      await RecordingSheet.maybeShow(context, leadId: _lead!.id, phone: _lead!.phone, openedAt: _openedAt);
      if (mounted) Navigator.pop(context);
    } on ApiException catch (e) {
      if (mounted) toast(context, e.message);
    }
  }

  Future<void> _edit() async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً'); return; }
    final l = _lead!;
    final name = TextEditingController(text: l.unnamed ? '' : l.name);
    final alt = TextEditingController(text: l.altName ?? '');
    final altPhone = TextEditingController(text: l.altPhone ?? '');
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        backgroundColor: Pal.high,
        title: const Text('تعديل البيانات'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            TextField(controller: name, decoration: const InputDecoration(labelText: 'الاسم')),
            const SizedBox(height: 8),
            TextField(controller: alt, decoration: const InputDecoration(labelText: 'اسم آخر')),
            const SizedBox(height: 8),
            TextField(controller: altPhone, keyboardType: TextInputType.phone, decoration: const InputDecoration(labelText: 'رقم آخر')),
          ]),
        ),
        actions: [TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('إلغاء')), TextButton(onPressed: () => Navigator.pop(c, true), child: const Text('حفظ'))],
      ),
    );
    if (ok != true) return;
    try {
      await Api.patch('/leads/${l.id}', {'name': name.text.trim(), 'altName': alt.text.trim(), 'altPhone': altPhone.text.trim()});
      _load();
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = _lead;
    return Scaffold(
      appBar: AppBar(title: Text(l?.displayName ?? 'الليد'), actions: [if (l != null) IconButton(onPressed: _edit, icon: const Icon(Icons.edit_outlined))]),
      body: _error != null
          ? ErrorBox(_error!, _load)
          : l == null
              ? const Center(child: CircularProgressIndicator())
              : ListView(padding: const EdgeInsets.all(16), children: [
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Row(children: [Avatar(l.displayName), const SizedBox(width: 12), Expanded(child: Text(l.phone, style: mono.copyWith(fontSize: 17))), StatusChip(l.status)]),
                        if (l.doctorName != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text('${Terms.al(Session.terms.unit)}: ${l.doctorName}', style: const TextStyle(color: Pal.muted))),
                        if (l.chasing || l.nextAction != null)
                          Padding(
                            padding: const EdgeInsets.only(top: 8),
                            child: Wrap(spacing: 6, runSpacing: 4, children: [
                              if (l.chasing) Chip2(l.attemptsLabel, color: Pal.muted),
                              if (l.nextAction != null && l.nextAction!.label.isNotEmpty) Chip2(l.nextAction!.label, color: l.lastStep ? Pal.whatsapp : Pal.warn),
                            ]),
                          ),
                        if (l.lastStep)
                          const Padding(
                            padding: EdgeInsets.only(top: 8),
                            child: Text('انتهت المحاولات ولم يرد؛ أرسل له واتساب بدلًا من الاتصال', style: TextStyle(color: Pal.muted, fontSize: 13)),
                          ),
                        if (l.altPhone != null) Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Row(children: [
                            Expanded(child: Text('${l.altName ?? 'رقم آخر'}: ${l.altPhone}', style: const TextStyle(color: Pal.muted))),
                            IconButton(onPressed: () => _call(l.altPhone!), icon: const Icon(Icons.call, color: Pal.teal)),
                            IconButton(onPressed: () => openWhatsapp(context, l.altPhone!), icon: const Icon(Icons.chat, color: Pal.whatsapp)),
                          ]),
                        ),
                      ]),
                    ),
                  ),
                  const SizedBox(height: 12),
                  // Being chased: calls only. Calls used up: the last try is WhatsApp. Answered: either.
                  if (l.lastStep)
                    GreenButton('راسله عبر واتساب', Icons.chat, () => messageOnWhatsapp(context, l), color: Pal.whatsapp, fg: Colors.black)
                  else if (l.chasing)
                    GreenButton(Session.terms['act_call'], Icons.call, () => _call(l.phone))
                  else
                    Row(children: [
                      Expanded(child: GreenButton(Session.terms['act_call'], Icons.call, () => _call(l.phone))),
                      const SizedBox(width: 10),
                      Expanded(child: GreenButton(Session.terms['act_whatsapp'], Icons.chat, () => messageOnWhatsapp(context, l), color: Pal.whatsapp, fg: Colors.black)),
                    ]),
                  if (_messages.isNotEmpty && (l.lastStep || !l.chasing)) ...[
                    const SectionTitle('رسائل جاهزة'),
                    for (final m in _messages)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 8),
                        child: Card(child: ListTile(title: Text('${m['title'] ?? ''}'), trailing: const Icon(Icons.send, color: Pal.whatsapp), onTap: () => _sendMessage(m))),
                      ),
                  ],
                  const SectionTitle('نتيجة المكالمة'),
                  GridView.count(
                    crossAxisCount: 2,
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    crossAxisSpacing: 10,
                    mainAxisSpacing: 10,
                    childAspectRatio: 3,
                    children: [
                      for (final o in callOutcomes)
                        InkWell(
                          onTap: () => setState(() => _outcome = o.key),
                          borderRadius: BorderRadius.circular(10),
                          child: AnimatedContainer(
                            duration: const Duration(milliseconds: 180),
                            alignment: Alignment.center,
                            padding: const EdgeInsets.symmetric(horizontal: 6),
                            decoration: BoxDecoration(
                              color: _outcome == o.key ? _colorOf(o).withValues(alpha: 0.2) : Pal.card,
                              border: Border.all(color: _outcome == o.key ? _colorOf(o) : Pal.border),
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Text(o.label, textAlign: TextAlign.center, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontWeight: FontWeight.w700, color: _outcome == o.key ? _colorOf(o) : Pal.text)),
                          ),
                        ),
                    ],
                  ),
                  if (_picked?.kind == 'follow_up') ...[
                    const SizedBox(height: 10),
                    OutlinedButton.icon(onPressed: _pickRemind, icon: const Icon(Icons.event), label: Text(_remindAt == null ? 'اختر موعد ${Terms.al(Session.terms["followup"])}' : prettyDate(_remindAt!))),
                  ],
                  const SizedBox(height: 12),
                  TextField(controller: _notes, maxLines: 3, onEditingComplete: _saveNotes, decoration: const InputDecoration(labelText: 'ملاحظات')),
                  const SizedBox(height: 12),
                  FilledButton(onPressed: (_busy || _outcome == null) ? null : _submit, child: Text(_busy ? 'جارٍ التسجيل…' : (_picked?.kind == 'booked' ? Session.terms['act_book'] : 'تم'))),
                  const SizedBox(height: 8),
                  TextButton(onPressed: _closeLead, child: Text(Session.terms['act_close'], style: const TextStyle(color: Pal.error))),
                  if (_events.isNotEmpty) ...[
                    const SectionTitle('السجل'),
                    for (final e in _events)
                      ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        leading: const Icon(Icons.circle, size: 8, color: Pal.primary),
                        title: Text(e.label),
                        subtitle: Text([e.time, e.repName].whereType<String>().join(' • '), style: const TextStyle(color: Pal.muted, fontSize: 12)),
                      ),
                  ],
                ]),
    );
  }
}
