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
          title: Text(mandatory ? 'لازم تحدّث التطبيق' : 'تحديث متاح: $name', style: const TextStyle(fontWeight: FontWeight.w800, color: Pal.heading)),
          content: Text(
            mandatory
                ? 'النسخة دي إجبارية وعشان تكمّل الشغل لازم تنزّلها وتثبّتها${notes.isEmpty ? '' : '.\n\n$notes'}'
                : (notes.isEmpty ? 'نزّل النسخة الجديدة من التطبيق ثم ثبّتها.' : notes),
            style: const TextStyle(height: 1.6),
          ),
          actions: [
            if (!mandatory) TextButton(onPressed: () => Navigator.pop(c), child: const Text('لاحقًا', style: TextStyle(color: Pal.muted))),
            FilledButton(
              onPressed: () => launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication),
              style: FilledButton.styleFrom(minimumSize: const Size(120, 46)),
              child: Text(mandatory ? 'نزّل $name' : 'تحديث'),
            ),
          ],
        ),
      ),
    );
    _open = false;
  }
}
