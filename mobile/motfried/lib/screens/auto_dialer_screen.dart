import 'dart:async';

import 'package:flutter/material.dart';

import '../core/api.dart';
import '../core/models.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'lead_work_screen.dart';

/// The auto-dialer: rings the rep's leads one after another. Each lead opens on the usual lead screen, which places
/// the call at once and closes once a result is recorded; then the next lead follows after a short countdown the rep
/// can pause. Before every ring the lead is fetched fresh, and one that was reached in the meantime, closed, taken
/// away, or already called as often as today allows is announced and skipped rather than rung off a stale list.
class AutoDialerScreen extends StatefulWidget {
  const AutoDialerScreen({super.key, required this.leads});
  final List<Lead> leads;

  /// The leads the server says to call now, in its own calling order.
  static List<Lead> queueFrom(List<Lead> leads) => leads.where((l) => l.nextAction?.action == 'call').toList();

  @override
  State<AutoDialerScreen> createState() => _AutoDialerScreenState();
}

enum _Phase { checking, countdown, paused, done }

class _AutoDialerScreenState extends State<AutoDialerScreen> {
  static const _countdownSeconds = 4;

  int _index = 0;
  _Phase _phase = _Phase.checking;
  String? _notice;
  int _left = _countdownSeconds;
  Timer? _timer;
  int _called = 0;
  int _skipped = 0;
  bool _stopped = false;
  /// One lead at a time, however fast the buttons are tapped.
  bool _running = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _run());
  }

  @override
  void dispose() {
    _stopped = true;
    _timer?.cancel();
    super.dispose();
  }

  Lead? get _queued => _index < widget.leads.length ? widget.leads[_index] : null;

  /// Why a lead loaded a while ago should not be rung now, or null when it still should.
  String? _skipReason(Lead fresh, Lead queued) {
    if (fresh.activeBookingId != null) return 'لديه حجز';
    final next = fresh.nextAction;
    if (fresh.chasing && next != null && next.action != 'call') return next.label.isNotEmpty ? next.label : 'استنفد محاولات اليوم';
    if (queued.chasing && !fresh.chasing) return 'تم التواصل معه';
    return null;
  }

  /// Checks the current lead and opens it (the lead screen rings it), then decides what follows.
  Future<void> _run() async {
    _timer?.cancel();
    if (_running) return;
    _running = true;
    try {
      await _step();
    } finally {
      _running = false;
    }
  }

  Future<void> _step() async {
    final queued = _queued;
    if (queued == null) {
      if (mounted) setState(() => _phase = _Phase.done);
      return;
    }
    setState(() {
      _phase = _Phase.checking;
      _notice = null;
    });

    var fresh = queued;
    String? skip;
    try {
      final r = await Api.get('/leads/${queued.id}');
      Session.setCallWindow(r['callWindow']);
      fresh = Lead(Map<String, dynamic>.from(r['lead'] as Map));
      skip = _skipReason(fresh, queued);
    } on ApiException catch (e) {
      // only the server's own "not yours any more" is a reason to skip; a network failure rings the queued copy
      if (e.status == 404 || e.status == 403) skip = 'لم يعد في قائمتك';
    } catch (_) {}
    if (!mounted || _stopped) return;

    // the working hours ended: the session stops instead of skipping through every lead
    if (!Session.callOpen) {
      setState(() {
        _phase = _Phase.done;
        _notice = Session.closedHoursText;
      });
      return;
    }

    if (skip != null) {
      setState(() {
        _skipped++;
        _notice = 'تخطّي ${queued.displayName}: $skip';
      });
      await Future.delayed(const Duration(milliseconds: 1600));
      if (!mounted || _stopped) return;
      _index++;
      return _step();
    }

    _called++;
    final recorded = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: fresh.id, autoDial: true, position: '${_index + 1} / ${widget.leads.length}')),
    );
    if (!mounted || _stopped) return;
    _index++;
    if (_queued == null) {
      setState(() => _phase = _Phase.done);
    } else if (recorded == true) {
      _startCountdown();
    } else {
      // left the lead without a result: the session waits for the rep instead of ringing the next one
      setState(() => _phase = _Phase.paused);
    }
  }

  void _startCountdown() {
    setState(() {
      _phase = _Phase.countdown;
      _left = _countdownSeconds;
    });
    _timer = Timer.periodic(const Duration(seconds: 1), (t) {
      if (!mounted) {
        t.cancel();
        return;
      }
      if (_left <= 1) {
        t.cancel();
        _run();
      } else {
        setState(() => _left--);
      }
    });
  }

  void _pause() {
    _timer?.cancel();
    setState(() => _phase = _Phase.paused);
  }

  @override
  Widget build(BuildContext context) {
    final next = _queued;
    return Scaffold(
      appBar: AppBar(title: const Text('الاتصال التلقائي')),
      body: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          LinearProgressIndicator(value: widget.leads.isEmpty ? 1 : _index / widget.leads.length, minHeight: 6, borderRadius: BorderRadius.circular(6)),
          const SizedBox(height: 8),
          Text('${next == null ? widget.leads.length : _index + 1} من ${widget.leads.length} · اتصلت بـ $_called · تخطّيت $_skipped', style: TextStyle(color: Pal.muted)),
          const Spacer(),
          if (_phase == _Phase.done) ...[
            Icon(Session.callOpen ? Icons.check_circle : Icons.lock_clock, color: Session.callOpen ? Pal.teal : Pal.warn, size: 64),
            const SizedBox(height: 12),
            Text(Session.callOpen ? 'انتهت قائمة الاتصال' : Session.closedHoursText, textAlign: TextAlign.center, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
            const SizedBox(height: 6),
            Text('اتصلت بـ $_called، وتخطّيت $_skipped', textAlign: TextAlign.center, style: TextStyle(color: Pal.muted)),
          ] else if (_phase == _Phase.checking) ...[
            const Center(child: CircularProgressIndicator()),
            const SizedBox(height: 16),
            Text(_notice ?? 'جارٍ تجهيز ${next?.displayName ?? ''}…', textAlign: TextAlign.center, style: const TextStyle(fontSize: 16)),
          ] else ...[
            Text(_phase == _Phase.countdown ? 'العميل التالي خلال $_left' : 'متوقف مؤقتًا', textAlign: TextAlign.center, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            const SizedBox(height: 14),
            if (next != null)
              Card(
                child: ListTile(
                  leading: const Icon(Icons.person_outline),
                  title: Text(next.displayName, style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Align(alignment: AlignmentDirectional.centerStart, child: CopyPhone(next.phone)),
                ),
              ),
          ],
          const Spacer(),
          if (_phase == _Phase.countdown) ...[
            FilledButton.icon(onPressed: () { _timer?.cancel(); _run(); }, icon: const Icon(Icons.call), label: const Text('اتصل الآن')),
            const SizedBox(height: 8),
            OutlinedButton.icon(onPressed: _pause, icon: const Icon(Icons.pause), label: const Text('إيقاف مؤقت')),
          ] else if (_phase == _Phase.paused) ...[
            FilledButton.icon(onPressed: _run, icon: const Icon(Icons.play_arrow), label: const Text('متابعة')),
            const SizedBox(height: 8),
            OutlinedButton(onPressed: () { _index++; _run(); }, child: const Text('تخطَّ هذا العميل')),
          ],
          const SizedBox(height: 8),
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(_phase == _Phase.done ? 'رجوع' : 'إنهاء الاتصال التلقائي', style: TextStyle(color: _phase == _Phase.done ? Pal.text : Pal.error)),
          ),
        ]),
      ),
    );
  }
}
