import 'package:flutter/material.dart';

import 'api.dart';
import 'session.dart';
import 'theme.dart';

/// The one-time notice a rep accepts before the first call recording leaves the phone: the app records nothing
/// itself, the company will hear the dialer's own recording, and informing the other party is the rep's duty
/// where the law asks for it. Accepted once per sign-in on this phone; the server keeps the first acceptance time.
class RecordingConsent {
  static Future<bool> ensure(BuildContext context) async {
    if (Session.recordingConsent) return true;
    if (!context.mounted) return false;
    final ok = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (c) => AlertDialog(
        backgroundColor: Pal.high,
        title: const Text('تسجيل المكالمات'),
        content: const SingleChildScrollView(
          child: Text(
            'سيُرفَع تسجيل المكالمة الذي حفظه هاتفك إلى شركتك لتراجعه الإدارة.\n\n'
            'لا يسجّل التطبيق أي مكالمة بنفسه، ويمكنك تخطّي رفع أي تسجيل.\n\n'
            'قد يشترط القانون في بعض الحالات إبلاغ الطرف الآخر بأن المكالمة مسجَّلة أو الحصول على موافقته، '
            'وأنت المسؤول عن الالتزام بذلك.',
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('ليس الآن')),
          FilledButton(onPressed: () => Navigator.pop(c, true), style: FilledButton.styleFrom(minimumSize: const Size(96, 44)), child: const Text('أوافق')),
        ],
      ),
    );
    if (ok != true) return false;
    await Session.setRecordingConsent();
    // the server only keeps the time; a failure here never blocks the upload
    Api.post('/recordings/consent').catchError((_) => <String, dynamic>{});
    return true;
  }
}
