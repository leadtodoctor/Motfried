import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'theme.dart';

/// Tells the rep when the platform has published a newer build than the one on the phone, and installs it in place.
///
/// The check runs every time the app is opened or comes back to the front (one small request). A normal update is
/// offered as a dialog that can be put off, and it returns at most every six hours. A **mandatory** update (the
/// platform admin turned it on) cannot be put off: the dialog stays until the new build is installed, and it comes back
/// on every open until then. Offline, nothing is shown and nothing is blocked.
///
/// «تحديث» downloads the build inside the app with a progress bar, asks once for Android's «install from this source»
/// switch, and opens the installer on it, as the original app did. When that cannot work (an older phone, a refused
/// link) the browser download is offered instead.
class AppUpdate {
  static const _shownKey = 'updateShownAt';
  static const _ch = MethodChannel('motfried/update');
  static bool _open = false;

  static Future<Map<String, dynamic>?> _manifest() async {
    try {
      return await Api.get('/downloads/version.json');
    } catch (_) {
      return null; // nothing published, or no internet
    }
  }

  static Future<void> check(BuildContext context) async {
    if (_open) return;
    final m = await _manifest();
    if (m == null) return;
    final code = (m['versionCode'] as num?)?.toInt() ?? 0;
    final url = '${m['url'] ?? ''}';
    if (code <= appVersionCode || url.isEmpty || !context.mounted) return;
    final mandatory = m['mandatory'] == true;
    final p = await SharedPreferences.getInstance();
    if (!mandatory) {
      final last = p.getInt(_shownKey) ?? 0;
      if (DateTime.now().millisecondsSinceEpoch - last < const Duration(hours: 6).inMilliseconds) return;
      await p.setInt(_shownKey, DateTime.now().millisecondsSinceEpoch);
    }
    if (!context.mounted) return;
    await _show(context, m);
  }

  /// «تحقق من التحديث»: asked by the rep, so the six-hour pause does not apply, and they are told when they are current.
  static Future<void> checkNow(BuildContext context) async {
    if (_open) return;
    final m = await _manifest();
    if (!context.mounted) return;
    final code = (m?['versionCode'] as num?)?.toInt() ?? 0;
    if (m == null) {
      _say(context, 'تعذّر التحقق الآن، حاول مرة أخرى');
    } else if (code <= appVersionCode || '${m['url'] ?? ''}'.isEmpty) {
      _say(context, 'لديك أحدث نسخة ($appVersionName)');
    } else {
      await _show(context, m);
    }
  }

  static void _say(BuildContext context, String text) =>
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(text), behavior: SnackBarBehavior.floating, backgroundColor: Pal.high));

  static Future<void> _show(BuildContext context, Map<String, dynamic> m) async {
    _open = true;
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (c) => _UpdateDialog(manifest: m),
    );
    _open = false;
  }

  /// A link without its scheme (as an older server sent it) gets https.
  static Uri? _uriOf(String raw) {
    final v = raw.trim();
    final uri = Uri.tryParse(RegExp(r'^https?://', caseSensitive: false).hasMatch(v) ? v : 'https://${v.replaceFirst(RegExp(r'^/+'), '')}');
    return uri != null && uri.host.isNotEmpty ? uri : null;
  }

  /// The browser download, for when the in-app one cannot work.
  static Future<void> _browser(BuildContext c, String raw) async {
    final uri = _uriOf(raw);
    var ok = false;
    if (uri != null) {
      try {
        ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
      } catch (_) {
        ok = false;
      }
    }
    if (!ok && c.mounted) _say(c, 'تعذّر فتح رابط التنزيل. تأكد من وجود متصفح على الجهاز ثم أعد المحاولة.');
  }
}

enum _Step { offer, downloading, needPermission, installing, failed }

class _UpdateDialog extends StatefulWidget {
  const _UpdateDialog({required this.manifest});
  final Map<String, dynamic> manifest;
  @override
  State<_UpdateDialog> createState() => _UpdateDialogState();
}

class _UpdateDialogState extends State<_UpdateDialog> with WidgetsBindingObserver {
  _Step _step = _Step.offer;
  int _read = 0, _total = -1;
  String? _error;
  Timer? _poll;

  bool get _mandatory => widget.manifest['mandatory'] == true;
  String get _url => '${widget.manifest['url'] ?? ''}';
  String get _name => '${widget.manifest['versionName'] ?? widget.manifest['versionCode'] ?? ''}';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _poll?.cancel();
    super.dispose();
  }

  /// Back from Android's settings after allowing installs: go straight on to the installer.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _step == _Step.needPermission) _install();
  }

  Future<void> _start() async {
    final uri = AppUpdate._uriOf(_url);
    if (uri == null) {
      setState(() {
        _step = _Step.failed;
        _error = 'رابط التحديث غير صالح. أبلغ الإدارة.';
      });
      return;
    }
    setState(() {
      _step = _Step.downloading;
      _read = 0;
      _total = -1;
      _error = null;
    });
    try {
      await AppUpdate._ch.invokeMethod('start', {'url': uri.toString(), 'apiBase': apiBase});
    } on MissingPluginException {
      // a build without the native updater: the browser does it
      if (mounted) await AppUpdate._browser(context, _url);
      if (mounted) Navigator.pop(context);
      return;
    } catch (_) {}
    _poll?.cancel();
    _poll = Timer.periodic(const Duration(milliseconds: 300), (_) => _tick());
  }

  Future<void> _tick() async {
    Map<dynamic, dynamic>? p;
    try {
      p = await AppUpdate._ch.invokeMethod<Map<dynamic, dynamic>>('progress');
    } catch (_) {}
    if (!mounted || p == null) return;
    final Map<dynamic, dynamic> q = p;
    final state = '${q['state']}';
    setState(() {
      _read = (q['read'] as num?)?.toInt() ?? 0;
      _total = (q['total'] as num?)?.toInt() ?? -1;
    });
    if (state == 'done') {
      _poll?.cancel();
      await _install();
    } else if (state == 'failed') {
      _poll?.cancel();
      setState(() {
        _step = _Step.failed;
        _error = '${q['error'] ?? 'تعذّر تنزيل التحديث'}';
      });
    }
  }

  Future<void> _install() async {
    final can = await AppUpdate._ch.invokeMethod<bool>('canInstall') ?? false;
    if (!mounted) return;
    if (!can) {
      setState(() => _step = _Step.needPermission);
      return;
    }
    final r = '${await AppUpdate._ch.invokeMethod<Object>('install')}';
    if (!mounted) return;
    // an older native side answered true/false
    final ok = r == 'ok' || r == 'true';
    setState(() {
      _step = ok ? _Step.installing : _Step.failed;
      if (!ok) {
        _error = r == 'missing'
            ? 'حُذف ملف التحديث من الهاتف (مسح الذاكرة المؤقتة). اضغط «أعد المحاولة» لتنزيله من جديد.'
            : 'لم نجد أداة تثبيت التطبيقات على هذا الهاتف. أبلغ الإدارة.';
      }
    });
  }

  String _mb(int bytes) => (bytes / (1024 * 1024)).toStringAsFixed(1);

  @override
  Widget build(BuildContext context) {
    final notes = '${widget.manifest['notes'] ?? ''}'.trim();
    final Widget body = switch (_step) {
      _Step.offer => Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(
            _mandatory
                ? 'هذه النسخة إلزامية، ولمتابعة العمل يجب تثبيتها${notes.isEmpty ? '' : '.\n\n$notes'}'
                : (notes.isEmpty ? 'نسخة أحدث من التطبيق جاهزة للتنزيل.' : notes),
            style: const TextStyle(height: 1.6),
          ),
          const SizedBox(height: 10),
          Text('هذا تحديث للنسخة التي لديك: بياناتك وحسابك كما هي، ولن تحتاج إلى تسجيل الدخول من جديد.', style: TextStyle(color: Pal.muted, fontSize: 12, height: 1.5)),
        ]),
      _Step.downloading => Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(_total > 0 ? 'جارٍ التنزيل… ${(_read * 100 / _total).floor()}٪ (${_mb(_read)} من ${_mb(_total)} ميجا)' : 'جارٍ التنزيل… ${_mb(_read)} ميجا'),
          const SizedBox(height: 10),
          ClipRRect(borderRadius: BorderRadius.circular(99), child: LinearProgressIndicator(value: _total > 0 ? (_read / _total).clamp(0.0, 1.0) : null, minHeight: 6)),
          const SizedBox(height: 8),
          Text('اتركه حتى ينتهي، لن يستغرق وقتًا طويلًا.', style: TextStyle(color: Pal.muted, fontSize: 12)),
        ]),
      _Step.needPermission => Text(
          'نزل التحديث على الهاتف. بقي أن تسمح للتطبيق بتثبيت التحديثات، وهو إذن يُطلب مرة واحدة فقط: اضغط «اسمح وتابع» ثم فعّل «السماح من هذا المصدر» وارجع.',
          style: const TextStyle(height: 1.6),
        ),
      _Step.installing => const Text('فُتحت شاشة التثبيت — اضغط «تحديث». إذا أغلقتها بالخطأ فاضغط «ثبّت الآن» مرة أخرى.', style: TextStyle(height: 1.6)),
      _Step.failed => Text(_error ?? 'تعذّر التحديث', style: TextStyle(color: Pal.error, height: 1.6)),
    };
    final later = !_mandatory && _step != _Step.downloading
        ? TextButton(onPressed: () => Navigator.pop(context), child: Text('لاحقًا', style: TextStyle(color: Pal.muted)))
        : null;
    final List<Widget> actions = switch (_step) {
      _Step.offer => [
          if (later != null) later,
          FilledButton(onPressed: _start, style: FilledButton.styleFrom(minimumSize: const Size(120, 46)), child: Text(_mandatory ? 'تثبيت $_name' : 'تحديث الآن')),
        ],
      _Step.downloading => [],
      _Step.needPermission => [
          if (later != null) later,
          FilledButton(onPressed: () => AppUpdate._ch.invokeMethod('openInstallSettings'), child: const Text('اسمح وتابع')),
        ],
      _Step.installing => [
          if (later != null) later,
          FilledButton(onPressed: _install, child: const Text('ثبّت الآن')),
        ],
      _Step.failed => [
          if (later != null) later,
          TextButton(onPressed: () => AppUpdate._browser(context, _url), child: const Text('تنزيل من المتصفح')),
          FilledButton(onPressed: _start, child: const Text('أعد المحاولة')),
        ],
    };
    return PopScope(
      canPop: !_mandatory && _step != _Step.downloading,
      child: AlertDialog(
        backgroundColor: Pal.card,
        title: Text(_mandatory ? 'يلزم تحديث التطبيق' : 'تحديث جديد ($_name)', style: TextStyle(fontWeight: FontWeight.w800, color: Pal.heading)),
        content: body,
        actions: actions,
      ),
    );
  }
}
