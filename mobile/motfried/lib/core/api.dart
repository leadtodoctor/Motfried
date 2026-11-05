import 'dart:convert';
import 'package:http/http.dart' as http;

/// The backend's mobile API. Override at build time: --dart-define=API_BASE=https://host/api/mobile
const apiBase = String.fromEnvironment(
  'API_BASE',
  defaultValue: 'https://backend-production-2bac.up.railway.app/api/mobile',
);
const appVersionCode = 1;
const appVersionName = '1.0.0';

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
  String toString() => 'الجلسة انتهت، سجّل دخول تاني';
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
      throw ApiException(0, 'مقدرناش نتصل بالسيرفر — اتأكد من النت', const {});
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
    if (res.statusCode < 200 || res.statusCode > 299) {
      final raw = json['error'] ?? json['message'];
      final msg = raw is List ? raw.join('، ') : (raw?.toString() ?? 'حصلت مشكلة (${res.statusCode})');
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
}

String errorText(Object e, [String fallback = 'حصلت مشكلة، حاول تاني']) {
  if (e is ApiException) return e.message;
  if (e is SessionExpired) return e.toString();
  return fallback;
}
