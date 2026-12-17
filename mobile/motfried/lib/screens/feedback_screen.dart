import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/helpers.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import '../widgets/motion.dart';
import 'lead_work_screen.dart';

/// One note from the company's CRM Admin on one of the Setter's calls: a recorded one, or one whose recording never
/// reached the company (missingRecording).
class CallNote {
  CallNote(Map<String, dynamic> j)
      : id = (j['id'] as num).toInt(),
        body = '${j['body'] ?? ''}',
        author = '${j['authorName'] ?? ''}',
        at = j['createdAt'] is num ? DateTime.fromMillisecondsSinceEpoch((j['createdAt'] as num).toInt()) : null,
        read = j['read'] == true,
        missingRecording = j['kind'] == 'missing_recording',
        phone = '${(j['call'] as Map?)?['phone'] ?? ''}',
        callAt = (j['call'] as Map?)?['occurredAt'] is num ? DateTime.fromMillisecondsSinceEpoch(((j['call'] as Map)['occurredAt'] as num).toInt()) : null,
        callSeconds = ((j['call'] as Map?)?['durationSeconds'] as num?)?.toInt() ?? 0,
        leadId = ((j['lead'] as Map?)?['id'] as num?)?.toInt(),
        leadName = '${(j['lead'] as Map?)?['name'] ?? ''}';
  final int id;
  final String body;
  final String author;
  final DateTime? at;
  final bool read;
  final bool missingRecording;
  final String phone;
  final DateTime? callAt;
  final int callSeconds;
  final int? leadId;
  final String leadName;
}

/// How many notes the Setter has not opened yet (0 when offline).
Future<int> unreadCallNotes() async {
  try {
    return ((await Api.get('/my/feedback'))['unread'] as num?)?.toInt() ?? 0;
  } catch (_) {
    return 0;
  }
}

/// «ملاحظات الإدارة»: what the CRM Admin said about the Setter's calls, each with the call and the lead it is about.
/// Opening the screen marks them read.
class FeedbackScreen extends StatefulWidget {
  const FeedbackScreen({super.key});
  @override
  State<FeedbackScreen> createState() => _FeedbackScreenState();
}

class _FeedbackScreenState extends State<FeedbackScreen> {
  List<CallNote> _notes = [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final r = await Api.get('/my/feedback');
      final notes = ((r['items'] as List?) ?? const []).map((e) => CallNote(Map<String, dynamic>.from(e as Map))).toList(); // newest first from the server
      final ordered = Session.inOrder('feedback', notes.reversed);
      if (!mounted) return;
      setState(() {
        _notes = ordered;
        _loading = false;
        _error = null;
      });
      if (notes.any((n) => !n.read)) Api.post('/my/feedback/read').catchError((_) => <String, dynamic>{});
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = errorText(e);
        });
      }
    }
  }

  String _hm(DateTime d) => '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';

  Widget _card(CallNote n) {
    final who = n.leadName.isNotEmpty ? n.leadName : n.phone;
    return Container(
      decoration: BoxDecoration(
        color: Pal.card,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: n.read ? Pal.border : Pal.primaryFill.withValues(alpha: 0.6)),
      ),
      padding: const EdgeInsets.all(14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Avatar(n.author, size: 36),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(n.author, style: TextStyle(fontWeight: FontWeight.w800, color: Pal.heading)),
              if (n.at != null) Text(prettyDate(n.at!), style: TextStyle(color: Pal.muted, fontSize: 12)),
            ]),
          ),
          if (n.missingRecording) ...[Chip2('بدون تسجيل', color: Pal.error), const SizedBox(width: 6)],
          if (!n.read) Chip2('جديدة', color: Pal.primary),
        ]),
        const SizedBox(height: 10),
        Text(n.body, style: const TextStyle(fontSize: 15, height: 1.6)),
        const SizedBox(height: 12),
        Material(
          color: Pal.card2,
          borderRadius: BorderRadius.circular(14),
          child: InkWell(
            borderRadius: BorderRadius.circular(14),
            onTap: n.leadId == null ? null : () => Navigator.push(context, MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: n.leadId!))),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              child: Row(children: [
                Icon(n.missingRecording ? Icons.mic_off_rounded : Icons.call_rounded, size: 18, color: n.missingRecording ? Pal.error : Pal.accent),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(n.missingRecording ? 'المكالمة مع $who، ولم يصل تسجيلها' : 'المكالمة مع $who', style: const TextStyle(fontWeight: FontWeight.w700)),
                    Text(
                      [if (n.callAt != null) '${prettyDate(n.callAt!)} ${_hm(n.callAt!)}', if (n.callSeconds > 0) duration(n.callSeconds), if (n.leadName.isNotEmpty) n.phone].join(' · '),
                      style: TextStyle(color: Pal.muted, fontSize: 12),
                    ),
                  ]),
                ),
                if (n.leadId != null) Icon(Icons.chevron_left, color: Pal.muted),
              ]),
            ),
          ),
        ),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('ملاحظات الإدارة'), actions: [SortToggle(page: 'feedback', onChanged: () => setState(() => _notes = _notes.reversed.toList()))]),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          Text('ملاحظات ${Session.companyName.isEmpty ? 'الإدارة' : Session.companyName} على مكالماتك، ومنها مكالمات لم يصل تسجيلها. اضغط على المكالمة لفتح ${Session.terms.lead}.',
              style: TextStyle(color: Pal.muted, fontSize: 13)),
          const SizedBox(height: 12),
          if (_loading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
          if (_error != null) ErrorBox(_error!, _load),
          if (!_loading && _error == null && _notes.isEmpty) const EmptyBox('لا توجد ملاحظات على مكالماتك بعد.'),
          for (var i = 0; i < _notes.length; i++)
            Reveal(delay: staggerDelay(i), child: Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(_notes[i]))),
        ]),
      ),
    );
  }
}
