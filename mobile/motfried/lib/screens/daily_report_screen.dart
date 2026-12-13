import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/device_calls.dart';
import '../core/helpers.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'package:url_launcher/url_launcher.dart';
import '../widgets/motion.dart';

/// The day's numbers, taken from the phone's own call log, ready to copy and send to the manager.
class DailyReportScreen extends StatefulWidget {
  const DailyReportScreen({super.key});
  @override
  State<DailyReportScreen> createState() => DailyReportScreenState();
}

class DailyReportScreenState extends State<DailyReportScreen> {
  DayStats _s = DayStats();
  int _bookings = 0;
  bool _perm = true;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> reload() => _load();

  Future<void> _load() async {
    final perm = await DeviceCalls.hasPermission();
    var s = DayStats();
    if (perm) s = await DeviceCalls.today();
    var b = 0;
    try {
      b = ((await Api.get('/my/bookings-made'))['count'] as num?)?.toInt() ?? 0;
    } catch (_) {}
    if (mounted) setState(() {
          _perm = perm;
          _s = s;
          _bookings = b;
        });
  }

  String get _text {
    final d = DateTime.now();
    return 'تقرير ${Session.name} — ${d.day}/${d.month}/${d.year}\n'
        'مكالمات صادرة: ${_s.outgoing}\n'
        'تم الرد: ${_s.answered}\n'
        'لم يرد: ${_s.noAnswer}\n'
        'واردة: ${_s.incoming}\n'
        'فائتة: ${_s.missed}\n'
        'مدة المحادثة: ${duration(_s.talkSeconds)}\n'
        'مدة الرنين: ${duration(_s.ringAllSeconds)}\n'
        'الوقت على الخط (رنين + محادثة): ${duration(_s.lineSeconds)}\n'
        'منها صادرة: ${duration(_s.outgoingLineSeconds)} — واردة: ${duration(_s.incomingLineSeconds)}\n'
        'بداية العمل: ${_clock(_s.workStartAt)}\n'
        'نهاية آخر مكالمة: ${_clock(_s.workEndAt)}\n'
        'ساعات العمل الفعلية: ${duration(_s.activeWorkSeconds)}\n'
        '${_s.ringAverage == null ? '' : 'متوسط الرنين: ${_s.ringAverage} ث\n'}'
        '${Session.terms.bookings}: $_bookings';
  }

  Future<void> _sync() async {
    if (!Session.canWork) { toast(context, 'يتطلب اشتراكاً نشطاً للمزامنة مع الخادم'); return; }
    setState(() => _busy = true);
    try {
      if (!_perm) _perm = await DeviceCalls.request();
      final n = await DeviceCalls.sync();
      await DeviceCalls.pushDailyStats();
      if (mounted) toast(context, n < 0 ? 'نحتاج إلى إذن سجل المكالمات' : 'تم الإرسال إلى الخادم ✓');
    } catch (e) {
      if (mounted) toast(context, errorText(e));
    }
    if (mounted) setState(() => _busy = false);
    _load();
  }

  Future<void> _sendWhatsapp() async {
    final ok = await launchUrl(Uri.parse('https://wa.me/?text=${Uri.encodeComponent(_text)}'), mode: LaunchMode.externalApplication);
    if (!ok && mounted) toast(context, 'تعذّر فتح واتساب');
  }

  static String _clock(DateTime? t) {
    if (t == null) return '—';
    final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
    return '$h:${t.minute.toString().padLeft(2, '0')} ${t.hour < 12 ? 'ص' : 'م'}';
  }

  Widget _row(IconData icon, Color color, String label, String value) => Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 11),
        child: Row(children: [
          Icon(icon, size: 19, color: color),
          const SizedBox(width: 12),
          Expanded(child: Text(label, style: const TextStyle(fontWeight: FontWeight.w600))),
          Text(value, style: mono.copyWith(fontWeight: FontWeight.w800, fontSize: 16, color: Pal.heading)),
        ]),
      );

  @override
  Widget build(BuildContext context) {
    final d = DateTime.now();
    final rate = _s.outgoing == 0 ? 0 : (_s.answered * 100 / _s.outgoing).round();
    return SafeArea(
      child: RefreshIndicator(
        onRefresh: _load,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 24), children: staggered([
          ScreenHeader('التقرير اليومي', subtitle: '${d.day}/${d.month}/${d.year} · من سجل مكالمات هاتفك'),
          if (!_perm)
            Container(
              margin: const EdgeInsets.only(bottom: 12),
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: Pal.warn.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(18), border: Border.all(color: Pal.warn.withValues(alpha: 0.35))),
              child: Row(children: [
                Icon(Icons.phone_locked, color: Pal.warn),
                SizedBox(width: 12),
                Expanded(child: Text('لا تظهر الأرقام لأن إذن سجل المكالمات غير مفعّل')),
              ]),
            ),
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(26),
              gradient: LinearGradient(begin: AlignmentDirectional.topStart, end: AlignmentDirectional.bottomEnd, colors: [Pal.heroTop, Pal.card]),
              border: Border.all(color: Pal.border),
            ),
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('مكالمات صادرة', style: TextStyle(color: Pal.muted)),
                  CountUp(_s.outgoing, style: mono.copyWith(fontSize: 46, fontWeight: FontWeight.w800, color: Pal.heading, height: 1.1)),
                  Text('مدة الكلام ${duration(_s.talkSeconds)}', style: TextStyle(color: Pal.muted, fontSize: 13)),
                ]),
              ),
              RingGauge(
                value: rate / 100,
                size: 96,
                stroke: 10,
                color: Pal.teal,
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text('$rate%', style: mono.copyWith(fontSize: 20, fontWeight: FontWeight.w800, color: Pal.heading)),
                  Text('نسبة الرد', style: TextStyle(color: Pal.muted, fontSize: 11)),
                ]),
              ),
            ]),
          ),
          const SizedBox(height: 12),
          Card(
            child: Column(children: [
              _row(Icons.call_received_rounded, Pal.teal, 'تم الرد', '${_s.answered}'),
              const Divider(indent: 16, endIndent: 16),
              _row(Icons.phone_missed_rounded, Pal.warn, 'لم يرد', '${_s.noAnswer}'),
              const Divider(indent: 16, endIndent: 16),
              _row(Icons.call_received_outlined, Pal.accent, 'واردة', '${_s.incoming}'),
              const Divider(indent: 16, endIndent: 16),
              _row(Icons.call_missed_rounded, Pal.error, 'فائتة', '${_s.missed}'),
              const Divider(indent: 16, endIndent: 16),
              _row(Icons.event_available_rounded, Pal.primary, Session.terms.bookings, '$_bookings'),
            ]),
          ),
          const SizedBox(height: 12),
          Card(
            child: Column(children: [
              _row(Icons.play_circle_outline_rounded, Pal.teal, 'بداية العمل', _clock(_s.workStartAt)),
              const Divider(indent: 16, endIndent: 16),
              _row(Icons.stop_circle_outlined, Pal.muted, 'نهاية آخر مكالمة', _clock(_s.workEndAt)),
              const Divider(indent: 16, endIndent: 16),
              _row(Icons.schedule_rounded, Pal.primary, 'ساعات العمل الفعلية', duration(_s.activeWorkSeconds)),
              const Divider(indent: 16, endIndent: 16),
              _row(Icons.phone_in_talk_rounded, Pal.teal, 'الوقت على الخط (رنين + محادثة)', duration(_s.lineSeconds)),
              const Divider(indent: 16, endIndent: 16),
              _row(Icons.call_made_rounded, Pal.primary, 'منها مكالمات صادرة', duration(_s.outgoingLineSeconds)),
              const Divider(indent: 16, endIndent: 16),
              _row(Icons.call_received_rounded, Pal.accent, 'منها مكالمات واردة', duration(_s.incomingLineSeconds)),
              const Divider(indent: 16, endIndent: 16),
              _row(Icons.record_voice_over_rounded, Pal.teal, 'مدة المحادثة', duration(_s.talkSeconds)),
              const Divider(indent: 16, endIndent: 16),
              _row(Icons.notifications_active_rounded, Pal.warn, 'مدة الرنين', duration(_s.ringAllSeconds)),
              const Divider(indent: 16, endIndent: 16),
              _row(Icons.ring_volume_rounded, Pal.accent, _s.ringSamples > 0 ? 'متوسط الرنين (${_s.ringSamples} مكالمة)' : 'متوسط الرنين', _s.ringAverage == null ? '—' : '${_s.ringAverage} ث'),
            ]),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 8, 4, 0),
            child: Text('ساعات العمل الفعلية: كل مكالمة صادرة أو واردة من بدء الرنين حتى انتهائها، مضافًا إليها فترات الانتظار بين نهاية المكالمة وبداية التالية إذا لم تتجاوز 15 دقيقة. الوقت على الخط: الرنين والمحادثة فقط. متوسط الرنين: المكالمات الصادرة التي رُدَّ عليها، من بدء الاتصال حتى الرد.',
                style: TextStyle(color: Pal.muted, fontSize: 11.5, height: 1.5)),
          ),
          const SectionTitle('نص التقرير'),
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(color: Pal.ink, borderRadius: BorderRadius.circular(18), border: Border.all(color: Pal.border)),
            child: SelectableText(_text, style: TextStyle(height: 1.8, color: Pal.text)),
          ),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(child: GreenButton('نسخ', Icons.copy_rounded, () => copy(context, _text), color: Pal.primaryFill, fg: Pal.onPrimary)),
            const SizedBox(width: 10),
            Expanded(child: GreenButton('واتساب', Icons.send_rounded, _sendWhatsapp, color: Pal.whatsapp, fg: Colors.black)),
          ]),
          const SizedBox(height: 10),
          OutlinedButton.icon(onPressed: _busy ? null : _sync, icon: const Icon(Icons.sync_rounded), label: Text(_busy ? 'جارٍ الإرسال…' : 'إرسال الأرقام إلى الشركة الآن')),
        ])),
      ),
    );
  }
}
