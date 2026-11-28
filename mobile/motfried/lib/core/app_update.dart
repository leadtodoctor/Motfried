import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'theme.dart';

/// Tells the rep when the platform has published a newer build than the one on the phone (the old app's update
/// dialog). Asked at most every six hours; "later" skips that build until the next check. Never blocks the work.
class AppUpdate {
  static const _checkedKey = 'updateCheckedAt';
  static bool _shown = false;

  static Future<void> check(BuildContext context) async {
    if (_shown) return;
    final p = await SharedPreferences.getInstance();
    final last = p.getInt(_checkedKey) ?? 0;
    final now = DateTime.now().millisecondsSinceEpoch;
    if (now - last < const Duration(hours: 6).inMilliseconds) return;
    Map<String, dynamic> m;
    try {
      m = await Api.get('/downloads/version.json');
    } catch (_) {
      return; // nothing published, or no internet: ask again next time
    }
    await p.setInt(_checkedKey, now);
    final code = (m['versionCode'] as num?)?.toInt() ?? 0;
    final url = '${m['url'] ?? ''}';
    if (code <= appVersionCode || url.isEmpty || !context.mounted) return;
    _shown = true;
    final notes = '${m['notes'] ?? ''}'.trim();
    final go = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        backgroundColor: Pal.high,
        title: Text('تحديث متاح: ${m['versionName'] ?? code}'),
        content: Text(notes.isEmpty ? 'نزّل النسخة الجديدة من التطبيق ثم ثبّتها.' : notes),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('لاحقًا')),
          FilledButton(onPressed: () => Navigator.pop(c, true), style: FilledButton.styleFrom(minimumSize: const Size(96, 44)), child: const Text('تحديث')),
        ],
      ),
    );
    if (go == true) await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
  }
}
