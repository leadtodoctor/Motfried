import 'dart:convert';
import 'package:http/http.dart' as http;
import 'models.dart';
import 'session.dart';

/// The backend's mobile API. Override at build time: --dart-define=API_BASE=https://host/api/mobile
const apiBase = String.fromEnvironment(
  'API_BASE',
  defaultValue: 'https://backend-production-2bac.up.railway.app/api/mobile',
);
const appVersionCode = int.fromEnvironment('APP_BUILD', defaultValue: 51);
/// The version shown in the app; the CI build passes the real one (--dart-define=APP_VERSION).
const appVersionName = String.fromEnvironment('APP_VERSION', defaultValue: '1.0.51');

class ApiException implements Exception {
  ApiException(this.status, this.message, this.body);
  final int status;
  final String message;
  final Map<String, dynamic> body;
  String? get code => body['code'] as String?;
  @override
  String toString() => message;
}

class SessionExpired implements Exception {
  @override
  String toString() => 'انتهت الجلسة، يرجى تسجيل الدخول مرة أخرى';
}

class SubscriptionException implements Exception {
  SubscriptionException(this.code, this.message);
  final String code;
  final String message;
  @override
  String toString() => message;
}

/// Plain JSON over HTTP with a bearer token, like the original app's ApiClient.
class Api {
  static String? token;
  static void Function()? onExpired;

  static Future<Map<String, dynamic>> request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool auth = true,
  }) async {
    final uri = Uri.parse('$apiBase$path');
    final headers = <String, String>{
      'Content-Type': 'application/json',
      'X-App-Version': '$appVersionCode',
      if (auth && token != null) 'Authorization': 'Bearer $token',
    };
    final encoded = body == null ? null : jsonEncode(body);
    http.Response res;
    try {
      switch (method) {
        case 'POST':
          res = await http.post(uri, headers: headers, body: encoded ?? '{}').timeout(const Duration(seconds: 20));
        case 'PATCH':
          res = await http.patch(uri, headers: headers, body: encoded ?? '{}').timeout(const Duration(seconds: 20));
        case 'DELETE':
          res = await http.delete(uri, headers: headers).timeout(const Duration(seconds: 20));
        default:
          res = await http.get(uri, headers: headers).timeout(const Duration(seconds: 20));
      }
    } catch (_) {
      throw ApiException(0, 'تعذّر الاتصال بالخادم — تحقّق من الاتصال بالإنترنت', const {});
    }
    Map<String, dynamic> json = {};
    if (res.body.isNotEmpty) {
      try {
        final decoded = jsonDecode(utf8.decode(res.bodyBytes));
        if (decoded is Map<String, dynamic>) json = decoded;
      } catch (_) {}
    }
    if (res.statusCode == 401 && auth && token != null) {
      onExpired?.call();
      throw SessionExpired();
    }
    // 402 Payment Required / 403 Forbidden with subscription codes
    if (res.statusCode == 402 || (res.statusCode == 403 && (json['code'] == 'SUBSCRIPTION_REQUIRED' || json['code'] == 'SUBSCRIPTION_EXPIRED' || json['code'] == 'SUBSCRIPTION_CANCELLED' || json['code'] == 'PAYMENT_PENDING' || json['code'] == 'PAYMENT_FAILED' || json['code'] == 'READ_ONLY' || json['code'] == 'COMPANY_SUSPENDED'))) {
      throw SubscriptionException(
        json['code'] ?? 'SUBSCRIPTION_RESTRICTED',
        json['message'] ?? 'الاشتراك غير نشط',
      );
    }
    if (res.statusCode < 200 || res.statusCode > 299) {
      final raw = json['error'] ?? json['message'];
      final msg = raw is List ? raw.join('، ') : (raw?.toString() ?? 'حدثت مشكلة (${res.statusCode})');
      throw ApiException(res.statusCode, msg, json);
    }
    return json;
  }

  static Future<Map<String, dynamic>> get(String path) => request('GET', path);
  static Future<Map<String, dynamic>> post(String path, [Map<String, dynamic>? body]) =>
      request('POST', path, body: body ?? {});
  static Future<Map<String, dynamic>> patch(String path, Map<String, dynamic> body) =>
      request('PATCH', path, body: body);
  static Future<Map<String, dynamic>> delete(String path) => request('DELETE', path);

  /// The company's words and status names; an owner may rename them at any time.
  static Future<Map<String, dynamic>?> fetchTerms() async {
    final j = await get('/my/terms');
    await Session.saveStatuses(j['statuses']);
    // a phone signed in before the server sent the joining time learns it here (an older server sends none: kept as is)
    if (j['joinedAt'] != null) await Session.saveJoinedAt(j['joinedAt']);
    final t = j['terms'];
    return t is Map ? Map<String, dynamic>.from(t) : null;
  }

  /// Called on resume and after any 402/403 to keep the UI in sync.
  static Future<Entitlement> fetchEntitlement() async {
    final j = await get('/my/entitlement');
    return Entitlement(j);
  }
}

String errorText(Object e, [String fallback = 'حدثت مشكلة، حاول مرة أخرى']) {
  if (e is ApiException) return e.message;
  if (e is SessionExpired) return e.toString();
  if (e is SubscriptionException) return e.message;
  return fallback;
}
