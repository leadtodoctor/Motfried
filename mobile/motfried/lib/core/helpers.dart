import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';
import 'api.dart';
import 'device_calls.dart';
import 'models.dart';
import 'theme.dart';
import 'session.dart';
import 'terms.dart';

String digits(String s) => s.replaceAll(RegExp(r'[^0-9+]'), '');

const _calls = MethodChannel('motfried/calls');

/// Calls the number straight from the app, on the work SIM when the phone can tell which one it is. When the call
/// permission is refused or the phone cannot place the call itself, its dialer opens with the number typed in.
Future<void> dial(BuildContext context, String phone) async {
  final number = digits(phone);
  if (Platform.isAndroid) {
    try {
      if (await DeviceCalls.hasPermission() || await DeviceCalls.request()) {
        final r = await _calls.invokeMethod<String>('place', {'phone': number, 'workLine': Session.workLine});
        if (r == 'placed') return;
      }
    } catch (_) {
      // an older build without the channel, or a phone that refuses: the dialer below still works
    }
  }
  final ok = await launchUrl(Uri.parse('tel:$number'));
  if (!ok && context.mounted) toast(context, 'تعذّر فتح الاتصال');
}

/// Egyptian mobile numbers go to WhatsApp in international form.
String waNumber(String phone) {
  var d = digits(phone).replaceAll('+', '');
  if (d.startsWith('00')) d = d.substring(2);
  if (d.startsWith('0')) d = '20${d.substring(1)}';
  return d;
}

const _whatsappKey = 'whatsappPackage';
const _whatsappNames = {'com.whatsapp': 'واتساب', 'com.whatsapp.w4b': 'واتساب للأعمال'};

/// The WhatsApp apps on the phone (WhatsApp, WhatsApp Business).
Future<List<String>> whatsappApps() async {
  if (!Platform.isAndroid) return const [];
  try {
    return ((await _calls.invokeMethod<List<dynamic>>('whatsappApps')) ?? const []).map((e) => '$e').toList();
  } catch (_) {
    return const [];
  }
}

/// Asks which WhatsApp the chats open in and remembers it (asked once, when the phone has both; changed from the
/// account page or by a long press on a WhatsApp button). Returns the package, or null when the rep backs out.
Future<String?> chooseWhatsapp(BuildContext context, {bool force = false}) async {
  final apps = await whatsappApps();
  final p = await SharedPreferences.getInstance();
  final saved = p.getString(_whatsappKey);
  if (apps.isEmpty) return null;
  if (apps.length == 1) return apps.first;
  if (!force && saved != null && apps.contains(saved)) return saved;
  if (!context.mounted) return null;
  final picked = await showDialog<String>(
    context: context,
    builder: (c) => AlertDialog(
      backgroundColor: Pal.high,
      title: const Text('تفتح المحادثات على أي واتساب؟'),
      content: Column(mainAxisSize: MainAxisSize.min, children: [
        for (final a in apps)
          ListTile(
            leading: const Icon(Icons.chat_rounded, color: Pal.whatsapp),
            title: Text(_whatsappNames[a] ?? a),
            trailing: a == saved ? const Icon(Icons.check_rounded) : null,
            onTap: () => Navigator.pop(c, a),
          ),
        const SizedBox(height: 6),
        Text('سنتذكر اختيارك. لتغييره لاحقًا اضغط مطولًا على زر واتساب أو من صفحة حسابي.', style: TextStyle(color: Pal.muted, fontSize: 12)),
      ]),
    ),
  );
  if (picked != null) await p.setString(_whatsappKey, picked);
  return picked;
}

/// The chosen WhatsApp's name, for the account page.
Future<String?> chosenWhatsappName() async {
  final apps = await whatsappApps();
  if (apps.length < 2) return null;
  final saved = (await SharedPreferences.getInstance()).getString(_whatsappKey);
  return saved == null ? 'لم يُحدَّد' : (_whatsappNames[saved] ?? saved);
}

Future<void> openWhatsapp(BuildContext context, String phone, {String? text, String? url}) async {
  final uri = (url != null && url.isNotEmpty)
      ? Uri.parse(url)
      : Uri.parse('https://wa.me/${waNumber(phone)}${text == null ? '' : '?text=${Uri.encodeComponent(text)}'}');
  // in the WhatsApp the rep chose, when the phone has both
  final pkg = await chooseWhatsapp(context);
  if (pkg != null) {
    try {
      if (await _calls.invokeMethod<bool>('openWhatsapp', {'url': uri.toString(), 'package': pkg}) == true) return;
    } catch (_) {}
  }
  final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
  if (!ok && context.mounted) toast(context, 'تعذّر فتح واتساب');
}

/// Messages a lead on WhatsApp and records it, so the chase knows its last step was taken.
Future<void> messageOnWhatsapp(BuildContext context, Lead l, {String? text, String? url}) async {
  await openWhatsapp(context, l.messagingPhone, text: text, url: url);
  Api.post('/leads/${l.id}/whatsapp-sent').catchError((_) => <String, dynamic>{});
}

void toast(BuildContext context, String msg) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating, backgroundColor: Pal.high));
}

Future<void> copy(BuildContext context, String text) async {
  await Clipboard.setData(ClipboardData(text: text));
  if (context.mounted) toast(context, 'تم النسخ ✓');
}

/// The server stores appointments as Cairo wall time "yyyy-MM-dd HH:mm".
String wall(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')} '
    '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';

const _days = ['الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد'];
const _months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

String prettyDate(DateTime d) {
  final h = d.hour % 12 == 0 ? 12 : d.hour % 12;
  final ap = d.hour >= 12 ? 'م' : 'ص';
  return '${_days[d.weekday - 1]} ${d.day} ${_months[d.month - 1]} — $h:${d.minute.toString().padLeft(2, '0')} $ap';
}

DateTime? parseWall(String s) {
  if (s.isEmpty) return null;
  return DateTime.tryParse(s.replaceFirst(' ', 'T').replaceAll('Z', ''));
}

String duration(int seconds) {
  if (seconds <= 0) return '٠';
  final m = seconds ~/ 60;
  if (m >= 60) return '${m ~/ 60} س ${m % 60} د';
  return '$m د';
}

/// True when the company's subscription allows writes. When it does not, shows a
/// one-line explanation so every blocked action gives the same, clear reason.
bool requireWork(BuildContext context) {
  if (Session.canWork) return true;
  final state = Session.subState;
  final msg = switch (state) {
    'past_due' => 'الدفع متأخر — يرجى تجديد الاشتراك عبر المدير',
    'payment_pending' => 'جارٍ التحقق من الدفع',
    'payment_failed' => 'فشل الدفع — تواصل مع المدير',
    'cancelled' => 'الاشتراك ملغي',
    'expired' => 'الاشتراك منتهي',
    'suspended' => 'الحساب متوقف',
    'none' => 'لا يوجد اشتراك — تواصل مع المدير',
    _ => 'يتطلب اشتراكاً نشطاً',
  };
  toast(context, '$msg — للقراءة فقط');
  return false;
}

/// No connected call is on record: asks whether the client answered in writing (WhatsApp) and what they said. Returns
/// the channel and the note for the server's contactedVia / contactNote, or null when the rep backs out.
Future<(String, String)?> askWrittenContact(BuildContext context, String clientName) {
  final note = TextEditingController();
  return showDialog<(String, String)>(
    context: context,
    builder: (c) => StatefulBuilder(
      builder: (c, set) => AlertDialog(
        backgroundColor: Pal.high,
        title: const Text('ردّ عليك كتابةً؟'),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('لا توجد مكالمة متصلة مسجّلة مع $clientName. إذا ردّ عليك عبر واتساب فسجّل ذلك هنا واكتب ما قاله.'),
          const SizedBox(height: 10),
          TextField(
            controller: note,
            maxLines: 3,
            onChanged: (_) => set(() {}),
            decoration: InputDecoration(labelText: 'ماذا قال ${Terms.al(Session.terms.client)}؟', hintText: 'أرسل على واتساب أنه سيلغي بسبب السفر…'),
          ),
          const SizedBox(height: 8),
          Text('يُسجّل باسمك على ${Terms.al(Session.terms.lead)} أنه لم تحدث مكالمة وأن ${Terms.al(Session.terms.client)} ردّ كتابةً، وتراه الإدارة. لا تكتب إلا ما حدث فعلًا.',
              style: TextStyle(color: Pal.muted, fontSize: 12, height: 1.5)),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('رجوع')),
          TextButton(
            onPressed: note.text.trim().isEmpty ? null : () => Navigator.pop(c, ('whatsapp', note.text.trim())),
            child: Text(note.text.trim().isEmpty ? 'اكتب ما قاله أولًا' : 'سجّل أنه ردّ كتابةً'),
          ),
        ],
      ),
    ),
  );
}

Future<bool> confirm(BuildContext context, String title, String text, {String yes = 'موافق'}) async {
  final r = await showDialog<bool>(
    context: context,
    builder: (c) => AlertDialog(
      backgroundColor: Pal.high,
      title: Text(title),
      content: Text(text),
      actions: [
        TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('إلغاء')),
        TextButton(onPressed: () => Navigator.pop(c, true), child: Text(yes)),
      ],
    ),
  );
  return r == true;
}
