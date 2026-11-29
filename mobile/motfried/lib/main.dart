import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'core/api.dart';
import 'core/crash_report.dart';
import 'core/session.dart';
import 'core/theme.dart';
import 'screens/login_screen.dart';
import 'screens/shell.dart';
import 'screens/work_line_screen.dart';
import 'widgets/loading_curtain.dart';

final navKey = GlobalKey<NavigatorState>();

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  CrashReport.install();
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(
    statusBarColor: Colors.transparent,
    statusBarIconBrightness: Brightness.dark,
    systemNavigationBarColor: Pal.card,
    systemNavigationBarIconBrightness: Brightness.dark,
  ));
  await Session.init();
  Api.onExpired = () async {
    await Session.clear();
    navKey.currentState?.pushAndRemoveUntil(MaterialPageRoute(builder: (_) => const LoginScreen(expired: true)), (_) => false);
  };
  runApp(const MotfriedApp());
}

class MotfriedApp extends StatelessWidget {
  const MotfriedApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'متفرّد',
      navigatorKey: navKey,
      debugShowCheckedModeBanner: false,
      theme: buildTheme(),
      locale: const Locale('ar', 'EG'),
      supportedLocales: const [Locale('ar', 'EG')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      builder: (context, child) => Directionality(textDirection: TextDirection.rtl, child: LoadingCurtain(child: child!)),
      home: !Session.signedIn
          ? const LoginScreen()
          : (Session.workLineChosen ? const Shell() : const WorkLineScreen()),
    );
  }
}
