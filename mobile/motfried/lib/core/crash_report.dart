import 'dart:convert';
import 'dart:ui' show PlatformDispatcher;

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'api.dart';

/// Errors in the app's own code, sent to the server (POST /api/mobile/crash-report) where they are logged, so a problem
/// on a Setter's phone can be found without the phone in hand. A crash that closes the app is reported by the Android
/// side (MotfriedApplication.kt). At most a few reports per run, and never a second copy of the same error.
class CrashReport {
  static int _sent = 0;
  static final Set<String> _seen = {};

  static void install() {
    final previous = FlutterError.onError;
    FlutterError.onError = (details) {
      previous?.call(details);
      send('flutter', details.exceptionAsString(), details.stack);
    };
    PlatformDispatcher.instance.onError = (error, stack) {
      send('dart', error.toString(), stack);
      return true;
    };
  }

  static void send(String kind, String error, StackTrace? stack) {
    final key = '$kind|$error';
    if (_sent >= 5 || !_seen.add(key)) return;
    _sent++;
    final full = '$error\n${stack ?? ''}';
    final body = jsonEncode({
      'kind': kind,
      'where': error.length > 300 ? error.substring(0, 300) : error,
      'app': '$appVersionName ($appVersionCode)',
      'trace': full.length > 30000 ? full.substring(0, 30000) : full,
    });
    http
        .post(Uri.parse('$apiBase/crash-report'), headers: {'Content-Type': 'application/json'}, body: body)
        .timeout(const Duration(seconds: 10))
        .catchError((_) => http.Response('', 0));
  }
}
