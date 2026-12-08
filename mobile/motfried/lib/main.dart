import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'core/api.dart';
import 'core/call_privacy.dart';
import 'core/recording_queue.dart';
import 'core/crash_report.dart';
import 'core/session.dart';
import 'core/theme.dart';
import 'screens/login_screen.dart';
import 'screens/shell.dart';
import 'screens/work_line_screen.dart';
import 'core/sign_out.dart';

final navKey = GlobalKey<NavigatorState>();

/// Status and navigation bar colours that match the chosen look.
void _systemBars() {
  SystemChrome.setSystemUIOverlayStyle(SystemUiOverlayStyle(
    statusBarColor: Colors.transparent,
    statusBarIconBrightness: AppLook.dark ? Brightness.light : Brightness.dark,
    systemNavigationBarColor: Pal.bg,
    systemNavigationBarIconBrightness: AppLook.dark ? Brightness.light : Brightness.dark,
  ));
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  CrashReport.install();

  // the three reads before the first frame run side by side (the old app opened at once; every wait here is time on the
  // launch screen)
  await Future.wait([loadAppVersion(), Session.init(), AppLook.load()]);
  // a change of account on this phone empties the caches of what the previous one left
  Session.onAccountChange.addAll([RecordingQueue.reset, CallPrivacy.reset]);
  _systemBars();
  Api.onExpired = () async {
    // the server already refused the token: no need to tell it
    await signOut(tellServer: false);
    navKey.currentState?.pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen(expired: true)), (_) => false);
  };
  runApp(const MotfriedApp());
}

/// Rebuilds the whole app when the Setter picks another look. Every screen reads its colours from [Pal] while it builds,
/// so after the theme changes every element is marked to build again; screens keep their state (tab, scroll, typed text).
class MotfriedApp extends StatefulWidget {
  const MotfriedApp({super.key});
  @override
  State<MotfriedApp> createState() => _MotfriedAppState();
}

class _MotfriedAppState extends State<MotfriedApp> {
  @override
  void initState() {
    super.initState();
    AppLook.changes.addListener(_onLook);
  }

  @override
  void dispose() {
    AppLook.changes.removeListener(_onLook);
    super.dispose();
  }

  void _onLook() {
    _systemBars();
    setState(() {});
    void rebuild(Element e) {
      e.markNeedsBuild();
      e.visitChildren(rebuild);
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final root = WidgetsBinding.instance.rootElement;
      if (root != null) {
        rebuild(root);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'متفرّد',
      navigatorKey: navKey,
      debugShowCheckedModeBanner: false,
      theme: buildTheme(),
      themeAnimationDuration: const Duration(milliseconds: 350),
      locale: const Locale('ar', 'EG'),
      supportedLocales: const [Locale('ar', 'EG')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      builder: (context, child) => Directionality(textDirection: TextDirection.rtl, child: child!),
      home: !Session.signedIn
          ? const LoginScreen()
          : (Session.workLineChosen ? const Shell() : const WorkLineScreen()),
    );
  }
}
