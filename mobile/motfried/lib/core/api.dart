import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'models.dart';
import 'session.dart';

/// The backend's mobile API. Override at build time: --dart-define=API_BASE=https://host/api/mobile
const apiBase = String.fromEnvironment(
  'API_BASE',
  defaultValue: 'https://backend-production-2bac.up.railway.app/api/mobile',
);
/// The installed build's number and name. Read from Android at start ([loadAppVersion]), so a local build never reports a
/// stale number (and is offered its own version as an update); the CI's --dart-define values stand in until then.
int appVersionCode = const int.fromEnvironment('APP_BUILD', defaultValue: 0);
String appVersionName = const String.fromEnvironment('APP_VERSION', defaultValue: '');

Future<void> loadAppVersion() async {
  try {
    final m = await const MethodChannel('motfried/setup').invokeMethod<Map>('version');
    final code = (m?['code'] as num?)?.toInt() ?? 0;
    final name = '${m?['name'] ?? ''}';
    if (code > 0) appVersionCode = code;
    if (name.isNotEmpty) appVersionName = name;
  } catch (_) {
    // no native side (tests): the build's own values stay
  }
}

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

/// All the app says when the company's subscription does not allow work. Why (ending, overdue, expired) is told on the
/// web dashboard only, to those who pay.
const workPaused = 'العمل على التطبيق متوقف حاليًا — تواصل مع الإدارة';

class SubscriptionException implements Exception {
  SubscriptionException(this.code);
  final String code;
  @override
  String toString() => workPaused;
}

/// Plain JSON over HTTP with a bearer token, like the original app's ApiClient.
class Api {
  static String? token;
  /// One client for every request, so the connection to the server is kept open between them (no new TLS handshake
  /// for each call).
  @visibleForTesting
  static http.Client client = http.Client();
  static void Function()? onExpired;

  static Future<Map<String, dynamic>> request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool auth = true,
  }) async {
    final uri = Uri.parse('$apiBase$path');
    // the token this request carries: a 401 ends that session once, however many requests were out with it
    final sent = auth ? token : null;
    final headers = <String, String>{
      'Content-Type': 'application/json',
      'X-App-Version': '$appVersionCode',
      if (sent != null) 'Authorization': 'Bearer $sent',
    };
    final encoded = body == null ? null : jsonEncode(body);
    http.Response res;
    try {
      switch (method) {
        case 'POST':
          res = await client.post(uri, headers: headers, body: encoded ?? '{}').timeout(const Duration(seconds: 20));
        case 'PATCH':
          res = await client.patch(uri, headers: headers, body: encoded ?? '{}').timeout(const Duration(seconds: 20));
        case 'DELETE':
          res = await client.delete(uri, headers: headers).timeout(const Duration(seconds: 20));
        default:
          res = await client.get(uri, headers: headers).timeout(const Duration(seconds: 20));
      }
    } catch (_) {
      throw ApiException(0, 'تعذّر الاتصال بالخادم — تحقّق من الاتصال بالإنترنت', const {});
    }
    return _decode(res, sent);
  }

  /// A multipart/form-data POST (text fields and, optionally, one file), with the same token, errors and sign-out on
  /// 401 as [request]. Used for the complaint box's picture.
  static Future<Map<String, dynamic>> upload(
    String path, {
    required Map<String, String> fields,
    String fileField = 'file',
    List<int>? fileBytes,
    String? fileName,
  }) async {
    final sent = token;
    final req = http.MultipartRequest('POST', Uri.parse('$apiBase$path'))
      ..headers.addAll({'X-App-Version': '$appVersionCode', if (sent != null) 'Authorization': 'Bearer $sent'})
      ..fields.addAll(fields);
    if (fileBytes != null && fileBytes.isNotEmpty) {
      req.files.add(http.MultipartFile.fromBytes(fileField, fileBytes, filename: fileName ?? 'image.jpg'));
    }
    http.Response res;
    try {
      res = await http.Response.fromStream(await client.send(req).timeout(const Duration(seconds: 60)));
    } catch (_) {
      throw ApiException(0, 'تعذّر الاتصال بالخادم — تحقّق من الاتصال بالإنترنت', const {});
    }
    return _decode(res, sent);
  }

  static Map<String, dynamic> _decode(http.Response res, String? sent) {
    Map<String, dynamic> json = {};
    if (res.body.isNotEmpty) {
      try {
        final decoded = jsonDecode(utf8.decode(res.bodyBytes));
        if (decoded is Map<String, dynamic>) json = decoded;
      } catch (_) {}
    }
    if (res.statusCode == 401 && sent != null) {
      // only the first 401 of this session signs the rep out; the ones still on their way just fail
      if (token == sent) {
        token = null;
        onExpired?.call();
      }
      throw SessionExpired();
    }
    // 402 Payment Required / 403 Forbidden with subscription codes
    if (res.statusCode == 402 || (res.statusCode == 403 && (json['code'] == 'SUBSCRIPTION_REQUIRED' || json['code'] == 'SUBSCRIPTION_EXPIRED' || json['code'] == 'SUBSCRIPTION_CANCELLED' || json['code'] == 'PAYMENT_PENDING' || json['code'] == 'PAYMENT_FAILED' || json['code'] == 'READ_ONLY' || json['code'] == 'COMPANY_SUSPENDED'))) {
      throw SubscriptionException(json['code'] ?? 'SUBSCRIPTION_RESTRICTED');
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
    await Session.saveCallRecording(j['callRecording']);
    await Session.savePlanFollowup(j['planFollowup']);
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
  if (e is SubscriptionException) return e.toString();
  return fallback;
}
