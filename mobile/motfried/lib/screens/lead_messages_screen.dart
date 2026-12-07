import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

/// The second screen of working a lead. Once the result is recorded the rep lands here: the ready WhatsApp messages,
/// the one that fits the result first. Its own «تم» finishes the lead, which is also when an auto-dial session moves on.
/// Opened without a result (from the lead screen's «الرسائل الجاهزة») it is just the list of messages.
class LeadMessagesScreen extends StatefulWidget {
  const LeadMessagesScreen({super.key, required this.leadId, this.kind, this.label, this.recorded = true, this.position});
  final int leadId;
  /// What the result means to the system (interested, no_answer, booked…): picks the fitting message.
  final String? kind;
  /// The result as the company names it («مهتم»).
  final String? label;
  /// A result was just recorded (the screen says so and its button reads «تم»).
  final bool recorded;
  /// "3 / 12" in an auto-dial session.
  final String? position;

  @override
  State<LeadMessagesScreen> createState() => _LeadMessagesScreenState();
}

class _LeadMessagesScreenState extends State<LeadMessagesScreen> {
  Lead? _lead;
  List<Map<String, dynamic>> _messages = [];
  bool _loading = true;
  String? _error;
  /// Messages opened in WhatsApp from here, ticked on their cards.
  final Set<String> _sent = {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final r = await Api.get('/leads/${widget.leadId}');
      final lead = Lead(Map<String, dynamic>.from(r['lead'] as Map));
      // read after the result: a booking's messages come back filled with the visit just booked
      final messages = await readyMessages(widget.leadId);
      if (!mounted) return;
      setState(() {
        _lead = lead;
        _messages = messages;
        _loading = false;
      });
    } catch (e) {
      if (mounted) setState(() {
            _loading = false;
            _error = errorText(e);
          });
    }
  }

  String _keyOf(Map<String, dynamic> m) => '${m['id'] ?? m['title']}';

  /// A ready message: to the main number, or (when the lead has one) the other number, as the rep picks.
  Future<void> _send(Map<String, dynamic> m) async {
    final l = _lead;
    if (l == null) return;
    var to = 'main';
    if (l.altPhone != null) {
      final picked = await showModalBottomSheet<String>(
        context: context,
        backgroundColor: Pal.high,
        builder: (c) => SafeArea(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            ListTile(title: Text('${m['title'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w800)), subtitle: const Text('تُفتح على واتساب مكتوبة وجاهزة، إلى أي رقم؟')),
            ListTile(leading: const Icon(Icons.phone_android_rounded), title: const Text('الرقم الأساسي'), subtitle: Text(l.messagingPhone, textDirection: TextDirection.ltr), onTap: () => Navigator.pop(c, 'main')),
            ListTile(leading: const Icon(Icons.phone_rounded), title: Text(l.altName == null ? 'الرقم الآخر' : 'الرقم الآخر (${l.altName})'), subtitle: Text(l.altPhone!, textDirection: TextDirection.ltr), onTap: () => Navigator.pop(c, 'alt')),
          ]),
        ),
      );
      if (picked == null || !mounted) return;
      to = picked;
    }
    if (to == 'alt') {
      await openWhatsapp(context, l.altPhone!, text: '${m['text'] ?? ''}');
      Api.post('/leads/${l.id}/whatsapp-sent').catchError((_) => <String, dynamic>{});
    } else {
      await messageOnWhatsapp(context, l, url: '${m['whatsappUrl'] ?? ''}', text: '${m['text'] ?? ''}');
    }
    if (mounted) setState(() => _sent.add(_keyOf(m)));
  }

  void _done() => Navigator.pop(context, true);

  Widget _messageCard(Map<String, dynamic> m, {bool featured = false}) {
    final sent = _sent.contains(_keyOf(m));
    final text = '${m['text'] ?? ''}';
    return Card(
      shape: featured ? RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: const BorderSide(color: Pal.whatsapp, width: 1.4)) : null,
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => _send(m),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 10, 12),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(child: Text('${m['title'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15))),
              if (sent) const Padding(padding: EdgeInsetsDirectional.only(end: 6), child: Chip2('أُرسلت ✓', color: Pal.whatsapp)),
              const Icon(Icons.send_rounded, color: Pal.whatsapp),
            ]),
            if (featured && text.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text(text, maxLines: 5, overflow: TextOverflow.ellipsis, style: TextStyle(color: Pal.muted, fontSize: 13, height: 1.6)),
            ],
          ]),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = _lead;
    final label = widget.label ?? l?.statusLabel;
    final fits = l == null ? null : messageForStatus(_messages, widget.kind ?? l.status, label: label);
    final name = l?.displayName ?? Terms.al(Session.terms.lead);
    return Scaffold(
      appBar: AppBar(
        automaticallyImplyLeading: !widget.recorded,
        title: Text(widget.position == null ? name : '$name · ${widget.position}'),
      ),
      body: _error != null
          ? ErrorBox(_error!, _load)
          : _loading || l == null
              ? const Center(child: CircularProgressIndicator())
              : ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 24), children: [
                  if (widget.recorded)
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(color: Pal.teal.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(16)),
                      child: Row(children: [
                        Icon(Icons.check_circle_rounded, color: Pal.teal, size: 30),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(label == null || label.isEmpty ? 'سُجّلت النتيجة' : 'سُجّلت النتيجة: $label', style: TextStyle(color: Pal.teal, fontWeight: FontWeight.w800, fontSize: 15)),
                            const SizedBox(height: 2),
                            Text('أرسل رسالة واتساب إن احتجت، ثم اضغط «تم»', style: TextStyle(color: Pal.muted, fontSize: 12.5)),
                          ]),
                        ),
                      ]),
                    ),
                  if (fits != null) ...[
                    SectionTitle(label == null || label.isEmpty ? 'الرسالة المناسبة' : 'الرسالة المناسبة لـ«$label»'),
                    _messageCard(fits, featured: true),
                  ] else ...[
                    const SizedBox(height: 14),
                    GreenButton('افتح محادثة واتساب', Icons.chat, () => messageOnWhatsapp(context, l),
                        color: Pal.whatsapp, fg: Colors.black, onLongPress: () => chooseWhatsapp(context, force: true)),
                  ],
                  SectionTitle('كل الرسائل الجاهزة'),
                  if (_messages.isEmpty)
                    EmptyBox('لا توجد رسائل جاهزة لهذا ${Terms.al(Session.terms.lead)}؛ تُضاف من لوحة التحكم في ${Terms.al(Session.terms.campaign)}.')
                  else
                    for (final m in _messages)
                      if (!identical(m, fits)) Padding(padding: const EdgeInsets.only(bottom: 8), child: _messageCard(m)),
                ]),
      bottomNavigationBar: SafeArea(
        minimum: const EdgeInsets.fromLTRB(16, 8, 16, 12),
        child: FilledButton(onPressed: _done, child: Text(widget.recorded ? 'تم' : 'رجوع')),
      ),
    );
  }
}
