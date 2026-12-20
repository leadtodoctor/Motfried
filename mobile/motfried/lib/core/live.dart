import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

import 'api.dart';

/// The live line to the server, so the call center sees a lead's new status, a pull and the pool's count the moment they
/// change instead of on the next refresh.
///
/// It speaks Socket.IO (engine.io v4) over a plain WebSocket, the little of it this needs: open, join the namespace with a
/// ten-minute token from `/chat/socket`, answer the server's pings, read events. The server says which of the rep's leads
/// changed (`leads:mine`, only to the reps concerned), which pools' counts moved (`pool:changed`, as numbers), or, for a
/// change nobody can pin down, that the company's leads changed (`leads:changed`); the screens fetch what they show over
/// HTTP as before. Notes of the rep's own writes are skipped: the screen that made them shows them already. Kept up while
/// the app is in front, reconnected with growing pauses when the line drops; while it is down the shell falls back to a
/// slow poll.
class Live {
  Live._();

  static final _changes = StreamController<void>.broadcast();

  /// Fires when the company's leads changed on the server, and once on every (re)connect, since changes may have been
  /// missed while the line was down.
  static Stream<void> get changes => _changes.stream;

  static final _mine = StreamController<List<LiveLead>>.broadcast();

  /// Some of the rep's leads changed, or left them (taken back to the pool, given to another rep), by someone else.
  static Stream<List<LiveLead>> get mine => _mine.stream;

  static final _pools = StreamController<LivePools>.broadcast();

  /// The pools' counts that moved (by doctor and by campaign); the work tab asks for its pull status only when one of its
  /// own moved.
  static Stream<LivePools> get pools => _pools.stream;

  /// The signed-in user's id, as the server names the author of a change (`by`).
  static String _me = '';

  static final _chat = StreamController<void>.broadcast();

  /// Fires when a chat message reached one of the rep's threads (the server's «chat:message»), so the open chat fetches
  /// it at once instead of polling.
  static Stream<void> get chatMessages => _chat.stream;
  static const _chatMessage = 'chat:message';

  /// True while the line is up and joined.
  static final connected = ValueNotifier<bool>(false);

  static const _leadsChanged = 'leads:changed';
  static const _leadsMine = 'leads:mine';
  static const _poolChanged = 'pool:changed';
  static const _backoff = [2, 5, 10, 30, 60];

  static bool _wanted = false;
  static bool _opening = false;
  static WebSocket? _ws;
  static Timer? _retry;
  static Timer? _watchdog;
  static int _failures = 0;
  static Duration _silence = const Duration(seconds: 50);
  static String _ns = '/chat';
  static String _token = '';

  /// Keep the line up (the app came to the front, or the shell opened).
  static void start() {
    _wanted = true;
    _retry?.cancel();
    _open();
  }

  /// Let it go (the app went to the background, or the rep signed out).
  static void stop() {
    _wanted = false;
    _retry?.cancel();
    _failures = 0;
    _drop();
  }

  static Future<void> _open() async {
    if (!_wanted || _opening || _ws != null || Api.token == null) return;
    _opening = true;
    try {
      final j = await Api.get('/chat/socket');
      _token = '${j['token'] ?? ''}';
      _me = '${j['me'] ?? ''}';
      _ns = '${j['namespace'] ?? '/chat'}';
      var path = '${j['path'] ?? '/socket.io'}';
      if (!path.endsWith('/')) path = '$path/';
      // the same server the app already talks to (the API's own address), never a second host to trust
      final base = Uri.parse(apiBase);
      final url = Uri(
        scheme: base.scheme == 'https' ? 'wss' : 'ws',
        host: base.host,
        port: base.hasPort ? base.port : null,
        path: path,
        queryParameters: const {'EIO': '4', 'transport': 'websocket'},
      );
      final ws = await WebSocket.connect(url.toString()).timeout(const Duration(seconds: 15));
      if (!_wanted) {
        ws.close();
        return;
      }
      _ws = ws;
      _arm();
      ws.listen(
        (data) {
          if (data is String) _frame(data);
        },
        onDone: _lost,
        onError: (_) => _lost(),
        cancelOnError: true,
      );
    } catch (_) {
      _lost();
    } finally {
      _opening = false;
    }
  }

  /// One engine.io frame: 0 open, 1 close, 2 ping, 4 a socket.io packet.
  static void _frame(String f) {
    if (f.isEmpty) return;
    _arm();
    switch (f[0]) {
      case '0':
        try {
          final o = jsonDecode(f.substring(1)) as Map;
          final every = (o['pingInterval'] as num?)?.toInt() ?? 25000;
          final grace = (o['pingTimeout'] as num?)?.toInt() ?? 20000;
          _silence = Duration(milliseconds: every + grace);
          _arm();
        } catch (_) {}
        _send('40$_ns,${jsonEncode({'token': _token})}');
      case '1':
        _lost();
      case '2':
        _send('3');
      case '4':
        _packet(f.substring(1));
    }
  }

  /// One socket.io packet: a type digit, then "/namespace," and the data. 0 joined, 1 left, 2 an event, 4 refused.
  static void _packet(String p) {
    if (p.isEmpty) return;
    final type = p[0];
    var rest = p.substring(1);
    if (rest.startsWith('/')) {
      final comma = rest.indexOf(',');
      rest = comma < 0 ? '' : rest.substring(comma + 1);
    }
    switch (type) {
      case '0':
        _failures = 0;
        connected.value = true;
        _changes.add(null);
      case '1':
      case '4':
        _lost();
      case '2':
        try {
          final a = jsonDecode(rest.substring(rest.indexOf('[')));
          if (a is! List || a.isEmpty) return;
          final data = a.length > 1 && a[1] is Map ? Map<String, dynamic>.from(a[1] as Map) : const <String, dynamic>{};
          if (a.first == _chatMessage) {
            _chat.add(null);
            return;
          }
          if (_onlyMine(data['by'])) return;
          if (a.first == _leadsChanged) _changes.add(null);
          if (a.first == _leadsMine) {
            final leads = ((data['leads'] as List?) ?? const [])
                .whereType<Map>()
                .map((m) => LiveLead((m['id'] as num?)?.toInt() ?? 0, m['owner'] == null ? null : '${m['owner']}', m['owner'] == null || (_me.isNotEmpty && '${m['owner']}' != _me)))
                .where((l) => l.id > 0)
                .toList();
            if (leads.isNotEmpty) _mine.add(leads);
          }
          if (a.first == _poolChanged) _pools.add(LivePools(_counts(data['doctors']), _counts(data['campaigns'])));
        } catch (_) {}
    }
  }

  /// A note whose changes were all the rep's own (this phone, or the dashboard in the same name) needs nothing here.
  static bool _onlyMine(dynamic by) => _me.isNotEmpty && by is List && by.isNotEmpty && by.every((u) => '$u' == _me);

  static Map<String, int> _counts(dynamic m) => m is Map ? {for (final e in m.entries) '${e.key}': (e.value as num?)?.toInt() ?? 0} : const {};

  /// The server pings every 25 s or so; nothing heard for longer than ping + grace means the line is dead.
  static void _arm() {
    _watchdog?.cancel();
    _watchdog = Timer(_silence, _lost);
  }

  static void _send(String s) {
    try {
      _ws?.add(s);
    } catch (_) {
      _lost();
    }
  }

  static void _drop() {
    _watchdog?.cancel();
    final ws = _ws;
    _ws = null;
    connected.value = false;
    ws?.close().catchError((_) {});
  }

  /// The line dropped (or never came up): try again after a pause that grows, while the app still wants it.
  static void _lost() {
    _drop();
    if (!_wanted || (_retry?.isActive ?? false)) return;
    final wait = _backoff[_failures.clamp(0, _backoff.length - 1)];
    _failures++;
    _retry = Timer(Duration(seconds: wait), _open);
  }
}

/// One of the rep's leads as `leads:mine` names it: who holds it now ([gone]: not this rep any more).
class LiveLead {
  const LiveLead(this.id, this.owner, this.gone);
  final int id;
  final String? owner;
  final bool gone;
}

/// The pools' counts that moved: by doctor id ("none": a campaign with no doctor) and by campaign id.
class LivePools {
  const LivePools(this.doctors, this.campaigns);
  final Map<String, int> doctors;
  final Map<String, int> campaigns;
}
