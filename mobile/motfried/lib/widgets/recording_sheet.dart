import 'dart:io';

import 'package:flutter/material.dart';

import '../core/device_calls.dart';
import '../core/helpers.dart';
import '../core/recording_consent.dart';
import '../core/recording_matcher.dart';
import '../core/recording_queue.dart';
import '../core/recording_uploader.dart';
import '../core/session.dart';
import '../core/theme.dart';
import 'auto_record_help.dart';

enum _Step { searching, found, choose, none, permission, unsupported, uploading, uploaded, failed }

/// After the rep records a call's result: finds the call's recording, shows it, and uploads it once the rep confirms.
/// Always skippable; the result is already recorded whatever happens here.
class RecordingSheet extends StatefulWidget {
  const RecordingSheet({super.key, required this.leadId, required this.phone, required this.call});
  final int leadId;
  final String phone;
  final CallWindow call;

  /// Opens the sheet for the lead's call made since [openedAt]. Nothing opens when the call log shows the call was not
  /// answered (no recording can exist), or, with [onlyConnected], when the log does not show an answered call at all.
  static Future<void> maybeShow(BuildContext context, {required int leadId, required String phone, required DateTime openedAt, bool onlyConnected = false}) async {
    if (!Platform.isAndroid) return;
    // the company records no calls («تسجيل المكالمات» off in its settings): the result is sent without one
    if (!Session.callRecording) return;
    final call = await _window(phone, openedAt);
    if (call == null) return;
    if (onlyConnected && !call.fromCallLog) return;
    if (!context.mounted) return;
    if (!await RecordingConsent.ensure(context)) return;
    if (!context.mounted) return;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Pal.card,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (_) => RecordingSheet(leadId: leadId, phone: phone, call: call),
    );
  }

  /// The call from the phone's log (exact times), or the time since the rep pressed «اتصال». Null when the log shows
  /// the call to this lead was not answered.
  static Future<CallWindow?> _window(String phone, DateTime openedAt) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    if (await DeviceCalls.hasPermission()) {
      final rows = await DeviceCalls.since(openedAt.subtract(const Duration(minutes: 2)));
      final tail = digits(phone).replaceAll('+', '');
      final key = tail.length > 8 ? tail.substring(tail.length - 8) : tail;
      final mine = rows.where((e) => key.isNotEmpty && digits(e.number ?? '').contains(key)).toList()
        ..sort((a, b) => (b.timestamp ?? 0).compareTo(a.timestamp ?? 0));
      if (mine.isNotEmpty) {
        final e = mine.first;
        final dur = e.duration ?? 0;
        if (dur <= 0) return null;
        final start = e.timestamp ?? openedAt.millisecondsSinceEpoch;
        return CallWindow(startMs: start, endMs: start + dur * 1000, durationSec: dur, number: e.number ?? phone, direction: DeviceCalls.direction(e.callType), fromCallLog: true);
      }
    }
    return CallWindow(startMs: openedAt.millisecondsSinceEpoch, endMs: now, number: phone);
  }

  @override
  State<RecordingSheet> createState() => _RecordingSheetState();
}

class _RecordingSheetState extends State<RecordingSheet> {
  _Step _step = _Step.searching;
  List<Candidate> _candidates = [];
  RecordingFile? _selected;
  String? _note;

  @override
  void initState() {
    super.initState();
    _start();
  }

  Future<void> _start() async {
    if (!await DeviceRecordingCompatibility.audioAllowed()) {
      if (mounted) setState(() => _step = _Step.permission);
      return;
    }
    await _search();
  }

  /// The dialer may still be writing the file: looks again after 3, 6 and 10 seconds.
  Future<void> _search() async {
    setState(() {
      _step = _Step.searching;
      _note = null;
    });
    const waits = [0, 3, 6, 10];
    final from = DateTime.fromMillisecondsSinceEpoch(widget.call.startMs).subtract(const Duration(minutes: 2));
    for (final w in waits) {
      if (w > 0) await Future.delayed(Duration(seconds: w));
      if (!mounted) return;
      final files = await RecordingUploader.candidates(from, DateTime.now().add(const Duration(minutes: 1)));
      final r = RecordingMatcher.match(widget.call, files, sent: await RecordingQueue.knownUris());
      if (!mounted) return;
      if (r.status == MatchStatus.matched) {
        // the file clearly belongs to this call: it goes up at once, nobody has to press «رفع»
        setState(() {
          _candidates = r.candidates;
          _selected = r.best!.file;
          _step = _Step.found;
        });
        await _upload();
        return;
      }
      if (r.candidates.isNotEmpty && w == waits.last) {
        setState(() {
          _candidates = r.candidates;
          _selected = r.best!.file;
          _step = _Step.choose;
        });
        return;
      }
    }
    if (mounted) setState(() => _step = _Step.none);
  }

  Future<void> _allow() async {
    if (await DeviceRecordingCompatibility.audioAllowed(ask: true)) {
      await _search();
    } else if (mounted) {
      setState(() => _note = 'بدون الإذن يمكنك اختيار الملف يدويًا');
    }
  }

  Future<void> _pick() async {
    RecordingFile? f;
    try {
      f = await RecordingChannel.pick();
    } catch (_) {
      if (mounted) setState(() => _note = 'لا يوجد منتقي ملفات على هذا الجهاز');
      return;
    }
    if (f == null || !mounted) return;
    if (!RecordingMatcher.pickedFits(f, widget.call)) {
      setState(() => _note = 'هذا الملف أقدم من المكالمة؛ اختر تسجيل هذه المكالمة');
      return;
    }
    if ((await RecordingQueue.knownUris()).contains(f.uri)) {
      setState(() => _note = 'هذا التسجيل مرفوع بالفعل');
      return;
    }
    setState(() {
      _selected = f;
      _candidates = [Candidate(f!, 0)];
      _step = _Step.found;
      _note = null;
    });
  }

  Future<void> _upload() async {
    final f = _selected;
    if (f == null) return;
    setState(() => _step = _Step.uploading);
    final c = widget.call;
    final when = c.fromCallLog ? c.startMs : (f.writtenMs > 0 ? f.writtenMs : DateTime.now().millisecondsSinceEpoch);
    final task = await RecordingQueue.add(RecordingTask(
      localId: '${DateTime.now().microsecondsSinceEpoch}',
      leadId: widget.leadId,
      deviceCallId: when,
      phone: c.number.isNotEmpty ? c.number : widget.phone,
      direction: c.direction,
      durationSec: c.durationSec > 0 ? c.durationSec : f.durationMs ~/ 1000,
      occurredAt: when,
      uri: f.uri,
      name: f.name,
      mime: f.mime,
      ext: f.ext,
      size: f.size,
      discoveredAt: DateTime.now().millisecondsSinceEpoch,
    ));
    final ok = await RecordingQueue.send(task);
    if (!mounted) return;
    setState(() {
      _step = ok ? _Step.uploaded : _Step.failed;
      _note = ok ? null : task.error;
    });
    if (ok) {
      await Future.delayed(const Duration(milliseconds: 1200));
      if (mounted) Navigator.pop(context);
    }
  }

  String _clock(int ms) {
    final t = DateTime.fromMillisecondsSinceEpoch(ms);
    final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
    return '$h:${t.minute.toString().padLeft(2, '0')} ${t.hour < 12 ? 'ص' : 'م'}';
  }

  String _len(int ms) {
    final s = ms ~/ 1000;
    return '${s ~/ 60}:${(s % 60).toString().padLeft(2, '0')}';
  }

  Widget _fileTile(RecordingFile f, {bool selectable = false}) {
    final sub = [
      if (f.durationMs > 0) 'المدة ${_len(f.durationMs)}',
      if (f.writtenMs > 0) 'الساعة ${_clock(f.writtenMs)}',
      if (f.size > 0) '${(f.size / 1024 / 1024).toStringAsFixed(1)} MB',
    ].join(' · ');
    final on = _selected?.uri == f.uri;
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      decoration: BoxDecoration(color: on ? Pal.high : Pal.card2, borderRadius: BorderRadius.circular(14), border: Border.all(color: on ? Pal.borderStrong : Pal.border)),
      child: ListTile(
        onTap: selectable ? () => setState(() => _selected = f) : null,
        leading: Icon(selectable ? (on ? Icons.radio_button_checked : Icons.radio_button_off) : Icons.graphic_eq, color: Pal.accent),
        title: Text(f.name, maxLines: 1, overflow: TextOverflow.ellipsis, textDirection: TextDirection.ltr, style: const TextStyle(fontWeight: FontWeight.w600)),
        subtitle: sub.isEmpty ? null : Text(sub, style: TextStyle(color: Pal.muted, fontSize: 12.5)),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final (IconData icon, Color color, String title, String? lead) = switch (_step) {
      _Step.searching => (Icons.search, Pal.accent, 'جارٍ البحث عن التسجيل', 'نبحث عن تسجيل المكالمة الذي حفظه تطبيق الاتصال.'),
      _Step.found => (Icons.check_circle_outline, Pal.teal, 'تم العثور على التسجيل', 'يُرفع الآن تلقائيًا.'),
      _Step.choose => (Icons.playlist_add_check, Pal.warn, 'يحتاج إلى اختيار التسجيل يدويًا', 'وُجد أكثر من ملف محتمل؛ اختر تسجيل هذه المكالمة.'),
      _Step.none => (Icons.search_off, Pal.muted, 'لا يوجد تسجيل لهذه المكالمة', 'هاتفك لم يسجّل المكالمة. فعّل «تسجيل المكالمات تلقائيًا» في تطبيق الاتصال مرة واحدة، وبعدها كل مكالمة تتسجل وتترفع وحدها.'),
      _Step.permission => (Icons.lock_outline, Pal.warn, 'نحتاج إذن قراءة الملفات الصوتية', 'للعثور على تسجيل المكالمة تلقائيًا.'),
      _Step.unsupported => (Icons.block, Pal.error, 'التسجيل غير مدعوم على هذا الجهاز', null),
      _Step.uploading => (Icons.cloud_upload_outlined, Pal.accent, 'جارٍ رفع التسجيل', null),
      _Step.uploaded => (Icons.cloud_done_outlined, Pal.teal, 'تم رفع التسجيل بنجاح', null),
      _Step.failed => (Icons.cloud_off_outlined, Pal.error, 'فشل رفع التسجيل', 'سيُعاد الرفع تلقائيًا عند توفر الإنترنت.'),
    };
    final actions = <Widget>[];
    void primary(String label, VoidCallback onTap) => actions.add(FilledButton(onPressed: onTap, style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(50)), child: Text(label)));
    void secondary(String label, VoidCallback onTap) => actions.add(OutlinedButton(onPressed: onTap, style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(46)), child: Text(label)));
    void skip([String label = 'تخطٍّ']) => actions.add(TextButton(onPressed: () => Navigator.pop(context), child: Text(label, style: TextStyle(color: Pal.muted))));
    switch (_step) {
      case _Step.searching:
        skip();
      case _Step.found:
        primary('رفع التسجيل', _upload);
        secondary('اختيار ملف آخر', _pick);
        skip();
      case _Step.choose:
        primary('رفع المحدد', _upload);
        secondary('اختيار ملف يدويًا', _pick);
        skip();
      case _Step.none:
      case _Step.unsupported:
        primary('كيف أفعّل التسجيل التلقائي؟', () => AutoRecordHelp.show(context));
        secondary('اختيار ملف يدويًا', _pick);
        secondary('البحث مرة أخرى', _search);
        skip('إغلاق');
      case _Step.permission:
        primary('السماح', _allow);
        secondary('اختيار ملف يدويًا', _pick);
        skip();
      case _Step.uploading:
        skip('إغلاق والمتابعة في الخلفية');
      case _Step.uploaded:
        break;
      case _Step.failed:
        primary('إعادة المحاولة', _upload);
        skip('إغلاق');
    }

    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 14, 20, 16 + MediaQuery.of(context).viewInsets.bottom),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Center(child: Container(width: 40, height: 4, decoration: BoxDecoration(color: Pal.border, borderRadius: BorderRadius.circular(4)))),
          const SizedBox(height: 16),
          Row(children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(color: color.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(14)),
              child: Icon(icon, color: color),
            ),
            const SizedBox(width: 12),
            Expanded(child: Text(title, style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: Pal.heading))),
          ]),
          if (lead != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(lead, style: TextStyle(color: Pal.muted, fontSize: 13.5))),
          if (_step == _Step.searching || _step == _Step.uploading)
            Padding(padding: EdgeInsets.only(top: 14), child: LinearProgressIndicator(minHeight: 4, color: Pal.accent, backgroundColor: Pal.high)),
          if (_step == _Step.found && _selected != null) Padding(padding: const EdgeInsets.only(top: 14), child: _fileTile(_selected!)),
          if (_step == _Step.choose)
            Padding(padding: const EdgeInsets.only(top: 14), child: Column(children: [for (final c in _candidates) _fileTile(c.file, selectable: true)])),
          if (_note != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(_note!, style: TextStyle(color: Pal.warn, fontSize: 13))),
          const SizedBox(height: 14),
          for (final a in actions) Padding(padding: const EdgeInsets.only(bottom: 8), child: a),
        ]),
      ),
    );
  }
}
