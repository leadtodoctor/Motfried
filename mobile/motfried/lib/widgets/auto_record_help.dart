import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/recording_queue.dart';
import '../core/theme.dart';

/// How to turn on the phone dialer's «record calls automatically», in the words of this phone's brand. Android lets only
/// the dialer record calls; once it records every call, Motfried finds each lead's recording and uploads it alone.
class AutoRecordHelp {
  static Future<void> show(BuildContext context) async {
    var brand = '';
    try {
      final d = await RecordingChannel.device();
      brand = '${d['manufacturer'] ?? d['brand'] ?? ''}'.toLowerCase();
    } catch (_) {}
    if (!context.mounted) return;
    final steps = _steps(brand);
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Pal.card,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(24))),
      builder: (c) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 18, 20, 16),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('تشغيل تسجيل المكالمات تلقائيًا', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: Pal.heading)),
            const SizedBox(height: 8),
            Text(
              'لا يسمح نظام Android بتسجيل المكالمات إلا لتطبيق الاتصال الأصلي. فعّل التسجيل التلقائي مرة واحدة، وبعدها يعثر متفرّد على تسجيل كل مكالمة مع ليد ويرفعه تلقائيًا.',
              style: TextStyle(color: Pal.muted, fontSize: 13.5),
            ),
            const SizedBox(height: 14),
            for (final (i, s) in steps.indexed)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  CircleAvatar(radius: 12, backgroundColor: Pal.high, child: Text('${i + 1}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700))),
                  const SizedBox(width: 10),
                  Expanded(child: Text(s, style: const TextStyle(fontSize: 14))),
                ]),
              ),
            const SizedBox(height: 6),
            Text('إذا لم يتضمّن تطبيق الاتصال خيار التسجيل، فهذا الهاتف لا يدعم تسجيل المكالمات (مثل بعض الهواتف التي تستخدم Google Phone).',
                style: TextStyle(color: Pal.muted, fontSize: 12.5)),
            const SizedBox(height: 14),
            FilledButton.icon(
              onPressed: () => launchUrl(Uri.parse('tel:')),
              icon: const Icon(Icons.dialpad),
              label: const Text('افتح تطبيق الاتصال'),
              style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(48)),
            ),
            TextButton(onPressed: () => Navigator.pop(c), child: Text('حسنًا', style: TextStyle(color: Pal.muted))),
          ]),
        ),
      ),
    );
  }

  static List<String> _steps(String brand) {
    if (brand.contains('samsung')) {
      return ['افتح تطبيق «الهاتف» ← النقاط الثلاث ← «الإعدادات».', '«تسجيل المكالمات» ← فعّل «تسجيل المكالمات تلقائيًا».', 'اختر «كل المكالمات».'];
    }
    if (brand.contains('xiaomi') || brand.contains('redmi') || brand.contains('poco')) {
      return ['افتح تطبيق «الهاتف» ← النقاط الثلاث أو ⚙️ ← «الإعدادات».', '«تسجيل المكالمات» ← فعّل «تسجيل المكالمات تلقائيًا».', 'اختر «كل الأرقام».'];
    }
    if (brand.contains('huawei') || brand.contains('honor')) {
      return ['افتح تطبيق «الهاتف» ← النقاط الثلاث ← «الإعدادات».', 'إن وُجد خيار «تسجيل المكالمات تلقائيًا» ففعّله، وإلا فاضغط زر «تسجيل» أثناء كل مكالمة.'];
    }
    if (brand.contains('oppo') || brand.contains('realme') || brand.contains('oneplus')) {
      return ['افتح تطبيق «الهاتف» ← ⚙️ «الإعدادات».', '«تسجيل المكالمات» ← فعّل «التسجيل التلقائي للمكالمات».', 'اختر «كل المكالمات».'];
    }
    if (brand.contains('vivo') || brand.contains('iqoo')) {
      return ['افتح تطبيق «الهاتف» ← ⚙️ «الإعدادات».', '«تسجيل المكالمات» ← فعّل «تسجيل كل المكالمات تلقائيًا».'];
    }
    if (brand.contains('infinix') || brand.contains('tecno') || brand.contains('itel')) {
      return ['افتح تطبيق «الهاتف» ← النقاط الثلاث ← «الإعدادات».', '«تسجيل المكالمات» ← فعّل «التسجيل التلقائي».'];
    }
    return ['افتح تطبيق «الهاتف» ← «الإعدادات».', 'ابحث عن «تسجيل المكالمات» وفعّل «تسجيل المكالمات تلقائيًا» لكل المكالمات.'];
  }
}
