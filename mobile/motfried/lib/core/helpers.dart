import 'dart:async';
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
import '../widgets/booking_slot_picker.dart';

String digits(String s) => s.replaceAll(RegExp(r'[^0-9+]'), '');

/// Arabic (٠-٩) and Persian (۰-۹) digits as ASCII: an Arabic keyboard types the former.
String asciiDigits(String s) => s.replaceAllMapped(RegExp('[٠-٩۰-۹]'), (m) {
      final c = m[0]!.codeUnitAt(0);
      return '${c >= 0x06F0 ? c - 0x06F0 : c - 0x0660}';
    });

/// Arabic the way people type it (the same folding the server does): spaces, tatweel and diacritics dropped, the alef
/// forms, the ya forms and ة/ه made one letter, Latin lower-cased, digits made ASCII. "عبد الله" finds "عبدالله".
const _fold = {
  ' ': '', '\t': '', 'ـ': '',
  'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ء': '',
  'ى': 'ي', 'ی': 'ي', 'ئ': 'ي', 'ؤ': 'و', 'ة': 'ه',
  'ً': '', 'ٌ': '', 'ٍ': '', 'َ': '', 'ُ': '', 'ِ': '', 'ّ': '', 'ْ': '', 'ٰ': '',
};
String foldSearch(String s) {
  final b = StringBuffer();
  for (final ch in asciiDigits(s.toLowerCase()).split('')) {
    b.write(_fold[ch] ?? ch);
  }
  return b.toString();
}

/// A phone number's national digits: "+2010…", "002010…", "2010…" and "010…" all give "10…".
/// One number for matching calls, however it was dialled (+20, 0 or nothing in front): its last nine digits. The same
/// rule everywhere a call is matched to a lead or a private number, and in SyncWorker.kt's privateKey.
String callKey(String? phone) {
  final d = asciiDigits(phone ?? '').replaceAll(RegExp(r'\D'), '');
  return d.length > 9 ? d.substring(d.length - 9) : d;
}

String phoneKey(String s) => asciiDigits(s).replaceAll(RegExp(r'\D'), '').replaceFirst(RegExp(r'^(00)?20(?=1\d{6,})'), '').replaceFirst(RegExp(r'^0+'), '');

/// Whether what the rep typed finds a row: one of its names (Arabic-folded), or, when the query is a number, one of
/// its numbers whatever form either was written in.
bool searchMatches(String query, Iterable<String?> texts, Iterable<String?> phones) {
  final q = foldSearch(query.trim());
  if (q.isEmpty) return true;
  if (texts.any((t) => t != null && foldSearch(t).contains(q))) return true;
  final typed = asciiDigits(query.trim());
  if (!RegExp(r'^[\d\s+\-()]+$').hasMatch(typed)) return false;
  final raw = typed.replaceAll(RegExp(r'\D'), '');
  final key = phoneKey(typed);
  final needle = key.length >= 3 ? key : raw;
  if (needle.isEmpty) return false;
  return phones.any((p) => p != null && p.isNotEmpty && (asciiDigits(p).replaceAll(RegExp(r'\D'), '').contains(raw) || phoneKey(p).contains(needle)));
}

/// Waits until the rep stops typing before a search goes to the server.
class Debouncer {
  Debouncer([this.delay = const Duration(milliseconds: 350)]);
  final Duration delay;
  Timer? _t;
  void call(void Function() f) {
    _t?.cancel();
    _t = Timer(delay, f);
  }

  void cancel() => _t?.cancel();
}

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

/// The server refused a call to a lead: today's tries (or the whole chase) are used up, or the lead left the rep.
class CallRefused implements Exception {
  CallRefused(this.message, this.lead);
  final String message;
  /// The lead as the server counts it now (its «محاولة n من m»), when it sent one.
  final Lead? lead;
  @override
  String toString() => message;
}

/// Tells the server a call to this lead is starting, before the phone rings: the attempt counts at once, for this rep and
/// (live) for everybody, and the server refuses a call past the day's allowance. Returns the lead as the server now counts
/// it, or null when the server could not be reached in a few seconds (the call still goes ahead; the phone's own log
/// counts it once it syncs). Throws [CallRefused] when the server says no.
///
/// The wait is short on purpose: on a weak line the rep used to stare at a button that did nothing for five seconds and
/// press it again (a second attempt counted, sometimes a second call). After [dialWait] the phone rings anyway; the
/// request still reaches the server and counts the try.
const dialWait = Duration(milliseconds: 2500);

Future<Lead?> startLeadCall(int leadId, String phone) async {
  try {
    final r = await Api.post('/leads/$leadId/dial', {'phone': digits(phone)}).timeout(dialWait);
    final l = r['lead'];
    return l is Map ? Lead(Map<String, dynamic>.from(l)) : null;
  } on ApiException catch (e) {
    final l = e.body['lead'];
    if (e.status == 409 || e.code == 'CALLS_USED_UP') throw CallRefused(e.message, l is Map ? Lead(Map<String, dynamic>.from(l)) : null);
    if (e.status == 404 && e.message.contains('قائمتك')) throw CallRefused(e.message, null);
    return null;
  } catch (_) {
    return null;
  }
}

/// «اتصل» on a lead: counted by the server first ([startLeadCall]), then rung. False when the server refused the call
/// (the reason is shown); [onLead] gets the lead as the server counts it either way, so the card updates at once.
/// The lead whose call is being started from a list (its button shows a spinner); a second press meanwhile is ignored.
final ValueNotifier<int?> dialingLead = ValueNotifier(null);

Future<bool> dialLead(BuildContext context, int leadId, String phone, {void Function(Lead lead)? onLead}) async {
  if (dialingLead.value != null) return false;
  dialingLead.value = leadId;
  HapticFeedback.lightImpact();
  try {
    try {
      final fresh = await startLeadCall(leadId, phone);
      if (fresh != null) onLead?.call(fresh);
    } on CallRefused catch (e) {
      if (e.lead != null) onLead?.call(e.lead!);
      if (context.mounted) toast(context, e.message);
      return false;
    }
    if (!context.mounted) return false;
    await dial(context, phone);
    return true;
  } finally {
    dialingLead.value = null;
  }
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

OverlayEntry? _topToastEntry;
Timer? _topToastTimer;

/// Same look as [toast], but shown at the very top of the screen (under the status bar), so it never covers
/// the bottom of the page. It sits on the root overlay, so it outlives the screen that showed it. The rep can close it
/// at once with its ✕, a tap, or a swipe sideways or up; otherwise it goes by itself after [duration].
void topToast(BuildContext context, String msg, {Duration duration = const Duration(seconds: 4)}) {
  final overlay = Overlay.maybeOf(context, rootOverlay: true);
  if (overlay == null) return toast(context, msg);
  final theme = Theme.of(context).snackBarTheme;
  final dir = Directionality.maybeOf(context) ?? TextDirection.rtl;
  _topToastTimer?.cancel();
  _topToastEntry?.remove();
  late final OverlayEntry entry;
  void close() {
    if (_topToastEntry == entry) {
      _topToastTimer?.cancel();
      entry.remove();
      _topToastEntry = null;
    }
  }
  entry = OverlayEntry(
    builder: (ctx) => Positioned(
      top: MediaQuery.of(ctx).padding.top + 8,
      left: 12,
      right: 12,
      child: Directionality(
        textDirection: dir,
        child: Dismissible(
          key: ObjectKey(entry),
          direction: DismissDirection.horizontal,
          onDismissed: (_) => close(),
          child: Dismissible(
            key: ValueKey(entry.hashCode),
            direction: DismissDirection.up,
            onDismissed: (_) => close(),
            child: Material(
              color: theme.backgroundColor ?? Pal.high,
              elevation: 6,
              shape: theme.shape ?? RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
              child: InkWell(
                borderRadius: BorderRadius.circular(14),
                onTap: close,
                child: Padding(
                  padding: const EdgeInsetsDirectional.fromSTEB(16, 6, 4, 6),
                  child: Row(children: [
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 8),
                        child: Text(msg, style: theme.contentTextStyle),
                      ),
                    ),
                    IconButton(
                      onPressed: close,
                      tooltip: 'إغلاق',
                      visualDensity: VisualDensity.compact,
                      icon: Icon(Icons.close_rounded, size: 20, color: theme.contentTextStyle?.color ?? Pal.muted),
                    ),
                  ]),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
  _topToastEntry = entry;
  overlay.insert(entry);
  _topToastTimer = Timer(duration, close);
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

/// «آخر متابعة» in a line: «اليوم 3:20 م», «أمس 9:05 ص», or «الأحد 13 ديسمبر 4:00 م».
String followupTime(DateTime t) {
  final now = DateTime.now();
  final days = DateTime(now.year, now.month, now.day).difference(DateTime(t.year, t.month, t.day)).inDays;
  final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
  final clock = '$h:${t.minute.toString().padLeft(2, '0')} ${t.hour >= 12 ? 'م' : 'ص'}';
  if (days == 0) return 'اليوم $clock';
  if (days == 1) return 'أمس $clock';
  return '${_days[t.weekday - 1]} ${t.day} ${_months[t.month - 1]}${t.year != now.year ? ' ${t.year}' : ''} $clock';
}

DateTime? parseWall(String s) {
  if (s.isEmpty) return null;
  return DateTime.tryParse(s.replaceFirst(' ', 'T').replaceAll('Z', ''));
}

String duration(int seconds) {
  if (seconds <= 0) return '٠';
  final h = seconds ~/ 3600, m = (seconds % 3600) ~/ 60, s = seconds % 60;
  if (h > 0) return '$h س $m د $s ث';
  if (m > 0) return '$m د $s ث';
  return '$s ث';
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

String _plain(String s) => s
    .replaceAll(RegExp('[أإآ]'), 'ا')
    .replaceAll('ة', 'ه')
    .replaceAll('ى', 'ي')
    .replaceAll(RegExp('[\u064B-\u0652]'), '')
    .replaceAll(RegExp(r'\s+'), ' ')
    .trim();

/// Words in a ready message's title that say which state of a lead it was written for.
const _messageWords = <String, List<String>>{
  'booked': ['تاكيد'],
  'won': ['تاكيد', 'شكر'],
  'no_answer': ['لم يرد', 'عدم الرد', 'ما ردش'],
  'unreachable': ['لم يرد', 'عدم الرد', 'ما ردش'],
  'very_interested': ['تذكير', 'متابعه', 'مهتم جدا'],
  'interested': ['تذكير', 'متابعه'],
  'follow_up': ['متابعه', 'تذكير'],
  'no_show': ['لم يحضر', 'غياب'],
  'examined': ['شكر', 'بعد الزياره', 'بعد الكشف'],
  'not_interested': ['غير مهتم', 'اعتذار'],
};

/// The ready message that fits a lead's state: a message titled with the status itself (e.g. «مهتم»), else one whose
/// title says what it is for (an interested client gets the reminder, an unanswered call the «لم يرد» message…).
Map<String, dynamic>? messageForStatus(List<Map<String, dynamic>> messages, String? kind, {String? label}) {
  if (messages.isEmpty) return null;
  String title(Map<String, dynamic> m) => _plain('${m['title'] ?? ''}');
  if (label != null && label.trim().isNotEmpty) {
    final l = _plain(label);
    for (final m in messages) {
      if (title(m) == l) return m;
    }
  }
  for (final w in _messageWords[kind] ?? const <String>[]) {
    final k = _plain(w);
    for (final m in messages) {
      if (title(m).contains(k)) return m;
    }
  }
  return null;
}

/// The lead's ready messages (its campaign's, else its doctor's), already filled with its data; empty when none.
Future<List<Map<String, dynamic>>> readyMessages(int leadId) async {
  try {
    final r = await Api.get('/leads/$leadId/doctor-messages');
    return ((r['messages'] as List?) ?? const []).map((e) => Map<String, dynamic>.from(e as Map)).toList();
  } catch (_) {
    return const [];
  }
}

/// The WhatsApp button of a lead: opens the chat with the message that fits its status typed in, or an empty chat.
Future<void> whatsappByStatus(BuildContext context, Lead l) async {
  final m = messageForStatus(await readyMessages(l.id), l.status, label: l.statusLabel);
  if (!context.mounted) return;
  if (m == null) return messageOnWhatsapp(context, l);
  return messageOnWhatsapp(context, l, url: '${m['whatsappUrl'] ?? ''}', text: '${m['text'] ?? ''}');
}

/// Closing a lead by hand, from the lead or from the list: the rep says why, and it leaves the working list. It claims
/// no call, so it works whether or not the client was reached. True once closed.
Future<bool> closeLeadFlow(BuildContext context, Lead l, {String? notes}) async {
  if (!requireWork(context)) return false;
  if (l.activeBookingId != null) {
    toast(context, 'لهذا ${Terms.al(Session.terms.client)} ${Session.terms.booking} قائم؛ ألغِه أولًا من بطاقة ${Terms.al(Session.terms.booking)}');
    return false;
  }
  // Locked by its last «لم يرد»: it is already closed as unreachable; this close only takes it off the list.
  if (l.locked) {
    if (!await confirm(context, 'إغلاق ${l.displayName}', 'أُغلق بعد آخر محاولة ولم يرد. سيختفي من قائمتك ويبقى في السجل.', yes: 'أغلقه')) return false;
    if (!context.mounted) return false;
  }
  final reason = l.locked ? 'unreachable' : await showModalBottomSheet<String>(
    context: context,
    backgroundColor: Pal.high,
    builder: (c) => SafeArea(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        ListTile(
          title: Text('إغلاق ${l.displayName}', style: const TextStyle(fontWeight: FontWeight.w800)),
          subtitle: Text('يخرج من قائمة العمل وتُلغى متابعاته. ما السبب؟', style: TextStyle(color: Pal.muted)),
        ),
        ListTile(leading: Icon(Icons.thumb_down_alt_outlined, color: Pal.error), title: Text(statusLabelOf('not_interested')), onTap: () => Navigator.pop(c, 'not_interested')),
        ListTile(leading: Icon(Icons.phone_disabled_outlined, color: Pal.warn), title: const Text('لا يرد أو الرقم غير صحيح'), onTap: () => Navigator.pop(c, 'unreachable')),
        ListTile(leading: const Icon(Icons.close), title: const Text('تراجع'), onTap: () => Navigator.pop(c)),
      ]),
    ),
  );
  if (reason == null || !context.mounted) return false;
  try {
    await Api.post('/leads/${l.id}/close', {'reason': reason, if (notes != null) 'notes': notes});
    if (context.mounted) toast(context, 'أُغلق ${Terms.al(Session.terms.lead)} ✓');
    return true;
  } catch (e) {
    if (context.mounted) toast(context, errorText(e, 'تعذّر إغلاق ${Terms.al(Session.terms.lead)}'));
    return false;
  }
}


/// A new appointment day and time: any day, even one gone by (the call center may move a visit after the fact). With
/// [leadId] the day buttons and the 15-minute boxes show the bookings its doctor already has.
Future<DateTime?> pickSlot(BuildContext context, {String? title, int? leadId}) =>
    pickBookingSlot(context, title: title, leadId: leadId, initial: null);

/// A list that stays where the rep left it. Opening a lead (or anything) from a long list and coming back used to show
/// the top of the screen, and the rep had to scroll down again to find the lead: the list fetched again on return, and
/// the search box at its top took the focus back and pulled the list up to show it. Give the list [scroll]; call
/// [keep] before leaving it, then [back] with the list's fetch when the rep returns.
class ListPlace {
  final scroll = ScrollController();
  double? _at;

  /// The list's position, when exactly one list is on screen with [scroll] (two are for a moment while one fades
  /// into the other).
  ScrollPosition? get _pos => scroll.positions.length == 1 ? scroll.positions.first : null;

  /// Before another screen opens over the list: where it is now. The search box gives up the focus, so it does not take
  /// it back (and scroll the list up to itself) when the rep returns.
  void keep() {
    FocusManager.instance.primaryFocus?.unfocus();
    _at = _pos?.pixels;
  }

  /// Back on the list: put it where it was, at once and again after [reload] (the list's fresh fetch) ends. Only a list
  /// that went back to its top is moved, never one the rep has scrolled since.
  Future<void> back([Future<void>? reload]) async {
    final at = _at;
    _at = null;
    if (at == null || at < 1) {
      await reload;
      return;
    }
    _put(at);
    if (reload != null) {
      await reload;
      _put(at);
    }
  }

  void _put(double at) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final p = _pos;
      if (p == null || p.pixels > 1 || !p.hasContentDimensions) return;
      p.jumpTo(at.clamp(p.minScrollExtent, p.maxScrollExtent));
    });
  }

  /// Opens [page] over the list and brings the list back where it was; [reload] is the list's fetch on return.
  Future<T?> open<T>(BuildContext context, Widget page, {Future<void> Function()? reload}) async {
    keep();
    final r = await Navigator.push<T>(context, MaterialPageRoute(builder: (_) => page));
    await back(reload?.call());
    return r;
  }

  void dispose() => scroll.dispose();
}
