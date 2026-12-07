import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'theme.dart';

/// Tells the rep when the platform has published a newer build than the one on the phone.
///
/// The check runs every time the app is opened or comes back to the front (never more than the phone can afford: one
/// small request). A normal update is offered as a dialog that can be put off, and it returns at most every six hours.
/// A **mandatory** update (the platform admin turned it on) cannot be put off: the dialog stays until the new build is
/// installed, and it comes back on every open until then. Offline, nothing is shown and nothing is blocked.
class AppUpdate {
  static const _shownKey = 'updateShownAt';
  static bool _open = false;

  static Future<void> check(BuildContext context) async {
    if (_open) return;
    Map<String, dynamic> m;
    try {
      m = await Api.get('/downloads/version.json');
    } catch (_) {
      return; // nothing published, or no internet: try again the next time the app comes forward
    }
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
    _open = true;
    final notes = '${m['notes'] ?? ''}'.trim();
    final name = '${m['versionName'] ?? code}';
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (c) => PopScope(
        canPop: !mandatory,
        child: AlertDialog(
          backgroundColor: Pal.card,
          title: Text(mandatory ? 'يلزم تحديث التطبيق' : 'تحديث متاح: $name', style: TextStyle(fontWeight: FontWeight.w800, color: Pal.heading)),
          content: Text(
            mandatory
                ? 'هذه النسخة إلزامية، ولمتابعة العمل يجب تنزيلها وتثبيتها${notes.isEmpty ? '' : '.\n\n$notes'}'
                : (notes.isEmpty ? 'نزّل النسخة الجديدة من التطبيق ثم ثبّتها.' : notes),
            style: const TextStyle(height: 1.6),
          ),
          actions: [
            if (!mandatory) TextButton(onPressed: () => Navigator.pop(c), child: Text('لاحقًا', style: TextStyle(color: Pal.muted))),
            FilledButton(
              onPressed: () => _download(c, url),
              style: FilledButton.styleFrom(minimumSize: const Size(120, 46)),
              child: Text(mandatory ? 'تنزيل $name' : 'تحديث'),
            ),
          ],
        ),
      ),
    );
    _open = false;
  }

  /// Opens the download in the browser. A link without its scheme (as an older server sent it) gets https, and when
  /// nothing can open it the person is told so instead of the button doing nothing.
  static Future<void> _download(BuildContext c, String raw) async {
    final v = raw.trim();
    final uri = Uri.tryParse(RegExp(r'^https?://', caseSensitive: false).hasMatch(v) ? v : 'https://${v.replaceFirst(RegExp(r'^/+'), '')}');
    var ok = false;
    if (uri != null && uri.host.isNotEmpty) {
      try {
        ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
      } catch (_) {
        ok = false;
      }
    }
    if (!ok && c.mounted) {
      ScaffoldMessenger.maybeOf(c)?.showSnackBar(const SnackBar(content: Text('تعذّر فتح رابط التنزيل. تأكد من وجود متصفح على الجهاز ثم أعد المحاولة.')));
    }
  }
}
