import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/device_calls.dart';
import '../core/helpers.dart';
import '../core/session.dart';
import '../core/theme.dart';
import '../widgets/common.dart';
import 'work_line_screen.dart';

/// The day's numbers, taken from the phone's own call log, ready to copy and send to the manager.
class DailyReportScreen extends StatefulWidget {
  const DailyReportScreen({super.key});
  @override
  State<DailyReportScreen> createState() => _DailyReportScreenState();
}

class _DailyReportScreenState extends State<DailyReportScreen> {
  DayStats _s = DayStats();
  int _bookings = 0;
  bool _perm = true;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final perm = await DeviceCalls.hasPermission();
    var s = DayStats();
    if (perm) s = DeviceCalls.statsFor(await DeviceCalls.since(DeviceCalls.startOfToday()));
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
        'مدة المكالمات: ${duration(_s.talkSeconds)}\n'
        'حجوزات: $_bookings';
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

  Future<void> _changeLine() async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => const WorkLineScreen(pop: true)));
    _load();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('التقرير اليومي')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (!_perm) const Card(child: ListTile(leading: Icon(Icons.phone_locked, color: Pal.warn), title: Text('الأرقام فارغة لأن إذن سجل المكالمات غير مفعّل'))),
        GridView.count(
          crossAxisCount: 2,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          crossAxisSpacing: 12,
          mainAxisSpacing: 12,
          childAspectRatio: 1.9,
          children: [
            StatTile('صادرة', '${_s.outgoing}'),
            StatTile('تم الرد', '${_s.answered}'),
            StatTile('لم يرد', '${_s.noAnswer}'),
            StatTile('واردة', '${_s.incoming}'),
            StatTile('فائتة', '${_s.missed}'),
            StatTile('مدة المكالمات', duration(_s.talkSeconds)),
            StatTile('حجوزات', '$_bookings'),
          ],
        ),
        const SizedBox(height: 16),
        Card(child: Padding(padding: const EdgeInsets.all(14), child: Text(_text, style: const TextStyle(height: 1.7)))),
        const SizedBox(height: 12),
        GreenButton('نسخ التقرير', Icons.copy, () => copy(context, _text), color: Pal.primaryFill, fg: Pal.onPrimary),
        const SizedBox(height: 10),
        OutlinedButton.icon(onPressed: _busy ? null : _sync, icon: const Icon(Icons.sync), label: Text(_busy ? 'جارٍ الإرسال…' : 'مزامنة مع الخادم')),
        const SizedBox(height: 10),
        OutlinedButton.icon(onPressed: _changeLine, icon: const Icon(Icons.sim_card_outlined), label: const Text('تغيير خط العمل')),
      ]),
    );
  }
}
