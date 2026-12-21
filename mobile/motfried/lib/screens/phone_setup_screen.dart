import 'package:flutter/material.dart';
import 'package:permission_handler/permission_handler.dart';

import '../core/device_calls.dart';
import '../core/helpers.dart';
import '../core/phone_setup.dart';
import '../core/session.dart';
import '../core/terms.dart';
import '../core/theme.dart';

/// «تجهيز الهاتف»: the few settings without which Android stops the app in the background, one step each, with
/// its state read again whenever the rep comes back from the system screen.
class PhoneSetupScreen extends StatefulWidget {
  const PhoneSetupScreen({super.key});
  @override
  State<PhoneSetupScreen> createState() => _PhoneSetupScreenState();
}

class _PhoneSetupScreenState extends State<PhoneSetupScreen> with WidgetsBindingObserver {
  SetupState? _s;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _load();
  }

  Future<void> _load() async {
    final s = await PhoneSetup.state();
    if (mounted) setState(() => _s = s);
  }

  Future<void> _autostart() async {
    final r = await PhoneSetup.openAutostart();
    if (!mounted) return;
    if (r == 'none') {
      toast(context, 'لم نجد هذه الإعدادات على هاتفك؛ ابحث في الإعدادات عن «التشغيل التلقائي»');
    }
    // Android cannot tell whether the switch is on: the rep says so
    final done = await confirm(
      context,
      'التشغيل التلقائي',
      r == 'app_settings'
          ? 'فعّل «التشغيل التلقائي» أو «السماح بالعمل في الخلفية» لتطبيق متفرّد من صفحة التطبيق، ثم ارجع هنا. هل فعّلته؟'
          : 'فعّل مفتاح «متفرّد» في قائمة التشغيل التلقائي ثم ارجع هنا. هل فعّلته؟',
      yes: 'نعم، فعّلته',
    );
    if (done) await Session.setAutostartDone();
    _load();
  }

  Widget _step({required int n, required String title, required String why, required bool done, required String action, required VoidCallback onTap}) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Row(children: [
          CircleAvatar(
            radius: 16,
            backgroundColor: done ? Pal.teal.withValues(alpha: 0.15) : Pal.high,
            child: done ? Icon(Icons.check, color: Pal.teal, size: 18) : Text('$n', style: const TextStyle(fontWeight: FontWeight.w800)),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: const TextStyle(fontWeight: FontWeight.w700)),
              const SizedBox(height: 2),
              Text(why, style: TextStyle(color: Pal.muted, fontSize: 12)),
            ]),
          ),
          const SizedBox(width: 8),
          if (done)
            Text('تم', style: TextStyle(color: Pal.teal, fontWeight: FontWeight.w700))
          else
            TextButton(onPressed: onTap, child: Text(action)),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final s = _s;
    return Scaffold(
      appBar: AppBar(title: const Text('تجهيز الهاتف')),
      body: s == null
          ? const Center(child: CircularProgressIndicator())
          : ListView(padding: const EdgeInsets.all(16), children: [
              Text(
                'لكي تصل مكالماتك إلى الشركة وتصلك تنبيهات المتابعات والتطبيق مغلق، أكمل الخطوات التالية مرة واحدة.',
                style: TextStyle(color: Pal.muted),
              ),
              const SizedBox(height: 12),
              _step(n: 1, title: 'سجل المكالمات والاتصال', why: 'لاحتساب مكالماتك والاتصال من داخل التطبيق.', done: s.calls, action: 'اسمح', onTap: () async {
                await DeviceCalls.request();
                _load();
              }),
              _step(n: 2, title: 'الإشعارات', why: 'لتنبيهك بمواعيد المتابعة.', done: s.notifications, action: 'اسمح', onTap: () async {
                final r = await Permission.notification.request();
                if (r.isPermanentlyDenied) await openAppSettings();
                _load();
              }),
              _step(n: 3, title: 'العمل في الخلفية', why: 'بدونه يوقف Android رفع المكالمات بعد غلق التطبيق.', done: !s.batteryRestricted, action: 'اسمح', onTap: PhoneSetup.requestBattery),
              if (s.autostartNeeded)
                _step(n: 4, title: 'التشغيل التلقائي', why: 'هاتفك يمنع التطبيقات من العمل وحدها ما لم تسمح بذلك.', done: s.autostartDone, action: 'افتح', onTap: _autostart),
              _step(
                n: s.autostartNeeded ? 5 : 4,
                title: 'اسم المتصل فوق شاشة الاتصال',
                why: 'يظهر اسم ${Terms.al(Session.terms.client)} و${Terms.al(Session.terms.unit)} و${Terms.al(Session.terms.campaign)} أثناء الرنين. فعّل «الظهور فوق التطبيقات» لمتفرّد.',
                done: s.overlay,
                action: 'افتح',
                onTap: PhoneSetup.requestOverlay,
              ),
              const SizedBox(height: 16),
              if (s.missing == 0)
                Card(
                  child: ListTile(
                    leading: Icon(Icons.verified, color: Pal.teal),
                    title: Text('هاتفك جاهز'),
                    subtitle: Text('تُرفع مكالماتك كل 15 دقيقة تقريبًا حتى والتطبيق مغلق.'),
                  ),
                ),
            ]),
    );
  }
}
