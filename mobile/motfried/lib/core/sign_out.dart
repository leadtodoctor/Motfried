import 'api.dart';
import 'live.dart';
import 'phone_setup.dart';
import 'session.dart';
import 'work_end.dart';

/// Ends the session on this phone, the same way from every place that signs out: the server forgets the token (unless
/// it already refused it), the background upload and the follow-up alarms stop, the live line closes, and the account's
/// details go. Work not yet sent stays for the same account (Session.clear).
Future<void> signOut({bool tellServer = true}) async {
  if (tellServer && Api.token != null) {
    try {
      await Api.post('/logout').timeout(const Duration(seconds: 6));
    } catch (_) {}
  }
  Live.stop();
  await PhoneSetup.cancel();
  WorkEnd.forget();
  await Session.clear();
}
