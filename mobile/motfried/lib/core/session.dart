import 'package:shared_preferences/shared_preferences.dart';
import 'api.dart';

/// What the phone remembers between launches: the token, the rep's name, and the chosen work line.
class Session {
  static late SharedPreferences _p;
  static Future<void> init() async {
    _p = await SharedPreferences.getInstance();
    Api.token = _p.getString('token');
  }

  static String? get token => _p.getString('token');
  static String get name => _p.getString('name') ?? '';
  static String get companyName => _p.getString('company') ?? '';
  static bool get signedIn => token != null;
  static bool get workLineChosen => _p.getBool('workLineChosen') ?? false;
  static String? get workLine => _p.getString('workLine');

  static Future<void> save({required String token, required String name, String? company}) async {
    Api.token = token;
    await _p.setString('token', token);
    await _p.setString('name', name);
    if (company != null) await _p.setString('company', company);
  }

  static Future<void> setWorkLine(String? accountId) async {
    await _p.setBool('workLineChosen', true);
    if (accountId == null) {
      await _p.remove('workLine');
    } else {
      await _p.setString('workLine', accountId);
    }
  }

  static Future<void> clear() async {
    Api.token = null;
    final line = _p.getString('workLine');
    final chosen = _p.getBool('workLineChosen') ?? false;
    await _p.clear();
    // The line describes the phone's SIM, not the person, so it survives sign-out.
    if (chosen) await _p.setBool('workLineChosen', true);
    if (line != null) await _p.setString('workLine', line);
  }
}
