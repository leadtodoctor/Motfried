import 'package:call_log/call_log.dart';
import 'package:flutter/material.dart';
import '../core/device_calls.dart';
import '../core/helpers.dart';
import '../core/recording_queue.dart';
import '../core/theme.dart';
import '../widgets/common.dart';

enum _Filter { today, yesterday, outbound, inbound, missed, answered }

const _labels = {
  _Filter.today: 'اليوم',
  _Filter.yesterday: 'أمس',
  _Filter.outbound: 'صادرة',
  _Filter.inbound: 'واردة',
  _Filter.missed: 'فائتة',
  _Filter.answered: 'مُجابة',
};

/// The Setter's own calls on the work line, from the phone's call log, with each call's recording state
/// taken from the upload queue. Nothing leaves the phone from this screen.
class CallHistoryScreen extends StatefulWidget {
  const CallHistoryScreen({super.key});
  @override
  State<CallHistoryScreen> createState() => _CallHistoryScreenState();
}

class _CallHistoryScreenState extends State<CallHistoryScreen> {
  _Filter _f = _Filter.today;
  List<CallLogEntry> _all = [];
  Map<int, RecordingTask> _rec = {};
  bool _perm = true;
  bool _loading = true;
  String? _error;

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
      final perm = await DeviceCalls.hasPermission();
      final from = DeviceCalls.startOfToday().subtract(const Duration(days: 1));
      final rows = perm ? await DeviceCalls.since(from) : <CallLogEntry>[];
      rows.sort((a, b) => (b.timestamp ?? 0).compareTo(a.timestamp ?? 0));
      final tasks = await RecordingQueue.tasks();
      if (!mounted) return;
      setState(() {
        _perm = perm;
        _all = rows;
        _rec = {for (final t in tasks) t.deviceCallId: t};
        _loading = false;
      });
    } catch (_) {
      if (mounted) setState(() {
        _loading = false;
        _error = 'تعذّرت قراءة سجل المكالمات';
      });
    }
  }

  Future<void> _ask() async {
    final ok = await DeviceCalls.request();
    if (!ok && mounted) toast(context, 'لم يُمنح الإذن. فعّله من إعدادات الهاتف');
    _load();
  }

  List<CallLogEntry> get _rows {
    final today = DeviceCalls.startOfToday().millisecondsSinceEpoch;
    bool isToday(CallLogEntry e) => (e.timestamp ?? 0) >= today;
    return _all.where((e) {
      final d = DeviceCalls.direction(e.callType);
      return switch (_f) {
        _Filter.today => isToday(e),
        _Filter.yesterday => !isToday(e),
        _Filter.outbound => isToday(e) && d == 'outbound',
        _Filter.inbound => isToday(e) && d == 'inbound',
        _Filter.missed => isToday(e) && d == 'missed',
        _Filter.answered => isToday(e) && d != 'missed' && (e.duration ?? 0) > 0,
      };
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    final rows = _rows;
    return Scaffold(
      appBar: AppBar(title: const Text('سجل مكالماتي')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              for (final f in _Filter.values)
                Padding(
                  padding: const EdgeInsetsDirectional.only(end: 8),
                  child: ChoiceChip(label: Text(_labels[f]!), selected: _f == f, onSelected: (_) => setState(() => _f = f)),
                ),
            ]),
          ),
          const SizedBox(height: 6),
          Text(_f == _Filter.yesterday ? 'مكالمات أمس على خط العمل' : 'مكالمات اليوم على خط العمل', style: const TextStyle(color: Pal.muted, fontSize: 12)),
          const SizedBox(height: 10),
          if (_loading)
            const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
          else if (_error != null)
            ErrorBox(_error!, _load)
          else if (!_perm)
            Card(
              child: ListTile(
                leading: const Icon(Icons.phone_locked, color: Pal.warn),
                title: const Text('إذن سجل المكالمات غير مفعّل'),
                subtitle: const Text('يحتاج التطبيق هذا الإذن ليعرض مكالماتك.'),
                trailing: TextButton(onPressed: _ask, child: const Text('تفعيل')),
              ),
            )
          else if (rows.isEmpty)
            const EmptyBox('لا توجد مكالمات هنا.')
          else
            for (final e in rows) _CallTile(e, _rec[e.timestamp ?? -1]),
        ]),
      ),
    );
  }
}

class _CallTile extends StatelessWidget {
  const _CallTile(this.e, this.rec);
  final CallLogEntry e;
  final RecordingTask? rec;

  @override
  Widget build(BuildContext context) {
    final d = DeviceCalls.direction(e.callType);
    final dur = e.duration ?? 0;
    final (IconData icon, Color color, String kind) = switch (d) {
      'outbound' => dur > 0 ? (Icons.call_made, Pal.teal, 'صادرة') : (Icons.call_made, Pal.warn, 'صادرة دون رد'),
      'inbound' => (Icons.call_received, Pal.accent, 'واردة'),
      _ => (Icons.call_missed, Pal.error, 'فائتة'),
    };
    final t = DateTime.fromMillisecondsSinceEpoch(e.timestamp ?? 0);
    final time = '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';
    final name = (e.name ?? '').trim();
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        leading: CircleAvatar(backgroundColor: color.withValues(alpha: 0.12), child: Icon(icon, color: color, size: 20)),
        title: Text(name.isEmpty ? (e.number ?? '—') : name, maxLines: 1, overflow: TextOverflow.ellipsis),
        subtitle: Text('$kind · $time${dur > 0 ? ' · ${_dur(dur)}' : ''}${name.isEmpty ? '' : '\n${e.number ?? ''}'}', textDirection: TextDirection.rtl),
        isThreeLine: name.isNotEmpty,
        trailing: _RecordingBadge(rec),
      ),
    );
  }

  static String _dur(int s) => s < 60 ? '$s ث' : '${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')} د';
}

class _RecordingBadge extends StatelessWidget {
  const _RecordingBadge(this.t);
  final RecordingTask? t;
  @override
  Widget build(BuildContext context) {
    final t = this.t;
    if (t == null) return const SizedBox.shrink();
    final (String label, Color c) = switch (t.status) {
      UploadStatus.uploaded => ('التسجيل مرفوع', Pal.teal),
      UploadStatus.uploading => ('جارٍ رفع التسجيل', Pal.accent),
      UploadStatus.failed => ('فشل رفع التسجيل', Pal.error),
      UploadStatus.cancelled => ('أُلغي التسجيل', Pal.muted),
      _ => ('التسجيل بانتظار الرفع', Pal.warn),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(color: c.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(99)),
      child: Text(label, style: TextStyle(color: c, fontSize: 11, fontWeight: FontWeight.w600)),
    );
  }
}
