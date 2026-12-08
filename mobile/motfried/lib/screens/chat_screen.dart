import 'dart:async';
import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/live.dart';
import '../core/helpers.dart';
import '../core/theme.dart';

/// One message of the Setter's conversation with the company's CRM Admins.
class ChatMsg {
  ChatMsg(Map<String, dynamic> j)
      : id = (j['id'] as num?)?.toInt() ?? 0,
        mine = j['side'] == 'asker',
        sender = '${j['senderName'] ?? ''}',
        body = '${j['body'] ?? ''}',
        at = DateTime.tryParse('${j['at'] ?? ''}')?.toLocal() ?? DateTime.now();
  final int id;
  final bool mine;
  final String sender;
  final String body;
  final DateTime at;
}

/// المحادثة مع الـ CRM Admin: the Setter writes, the company's CRM Admins answer from the dashboard. The screen checks for
/// new messages every few seconds while it is open.
class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key});
  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _msgs = <ChatMsg>[];
  final _text = TextEditingController();
  final _scroll = ScrollController();
  Timer? _timer;
  StreamSubscription<void>? _live;
  /// Ticks since the last fetch while the live line is up: once every 30 s anyway, in case an announcement was missed.
  int _quiet = 0;
  bool _loading = true;
  bool _sending = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
    // a new message arrives over the live line; the slow poll only covers a line that is down
    _live = Live.chatMessages.listen((_) => _load());
    _timer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (!Live.connected.value || ++_quiet >= 6) {
        _quiet = 0;
        _load();
      }
    });
  }

  @override
  void dispose() {
    _live?.cancel();
    _timer?.cancel();
    _text.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final after = _msgs.isEmpty ? '' : '?after=${_msgs.last.id}';
      final r = await Api.get('/chat$after');
      final rows = ((r['messages'] as List?) ?? const []).map((e) => ChatMsg(Map<String, dynamic>.from(e as Map))).toList();
      if (!mounted) return;
      final seen = _msgs.map((m) => m.id).toSet();
      final fresh = rows.where((m) => !seen.contains(m.id)).toList();
      setState(() {
        _msgs.addAll(fresh);
        _loading = false;
        _error = null;
      });
      if (fresh.isNotEmpty) _toEnd();
    } catch (e) {
      if (mounted) setState(() {
            _loading = false;
            _error = errorText(e);
          });
    }
  }

  void _toEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) _scroll.animateTo(_scroll.position.maxScrollExtent, duration: const Duration(milliseconds: 250), curve: Curves.easeOut);
    });
  }

  Future<void> _send() async {
    final body = _text.text.trim();
    if (body.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      final r = await Api.post('/chat', {'body': body});
      final m = ChatMsg(Map<String, dynamic>.from(r['message'] as Map));
      if (!mounted) return;
      setState(() {
        if (!_msgs.any((x) => x.id == m.id)) _msgs.add(m);
        _text.clear();
      });
      _toEnd();
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    if (mounted) setState(() => _sending = false);
  }

  String _time(DateTime t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('المحادثة مع مسؤول الشركة')),
      body: Column(children: [
        if (_error != null) Container(width: double.infinity, color: Pal.high, padding: const EdgeInsets.all(8), child: Text(_error!, style: TextStyle(color: Pal.error, fontSize: 12))),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _msgs.isEmpty
                  ? Center(child: Padding(padding: EdgeInsets.all(24), child: Text('اكتب رسالتك لمسؤول الشركة وسيرد عليك قريبًا.', textAlign: TextAlign.center, style: TextStyle(color: Pal.muted))))
                  : ListView.builder(
                      controller: _scroll,
                      padding: const EdgeInsets.all(12),
                      itemCount: _msgs.length,
                      itemBuilder: (_, i) {
                        final m = _msgs[i];
                        return Align(
                          alignment: m.mine ? AlignmentDirectional.centerStart : AlignmentDirectional.centerEnd,
                          child: Container(
                            margin: const EdgeInsets.only(bottom: 8),
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                            constraints: BoxConstraints(maxWidth: MediaQuery.of(context).size.width * 0.78),
                            decoration: BoxDecoration(
                              color: m.mine ? Pal.primaryFill : Pal.card,
                              border: m.mine ? null : Border.all(color: Pal.border),
                              borderRadius: BorderRadius.circular(14),
                            ),
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              if (!m.mine) Text(m.sender, style: TextStyle(color: Pal.primary, fontSize: 11, fontWeight: FontWeight.w700)),
                              Text(m.body, style: TextStyle(color: m.mine ? Pal.onPrimary : Pal.text, fontSize: 14)),
                              const SizedBox(height: 2),
                              Text(_time(m.at), style: TextStyle(color: m.mine ? Pal.onPrimary.withValues(alpha: 0.7) : Pal.muted, fontSize: 10)),
                            ]),
                          ),
                        );
                      },
                    ),
        ),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(10, 6, 10, 10),
            child: Row(children: [
              Expanded(
                child: TextField(
                  controller: _text,
                  minLines: 1,
                  maxLines: 4,
                  maxLength: 2000,
                  decoration: const InputDecoration(hintText: 'اكتب رسالة…', counterText: ''),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filled(onPressed: _sending ? null : _send, icon: const Icon(Icons.send)),
            ]),
          ),
        ),
      ]),
    );
  }
}
