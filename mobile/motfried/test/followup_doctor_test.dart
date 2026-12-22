import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:motfried/core/api.dart';
import 'package:motfried/core/session.dart';
import 'package:motfried/screens/followups_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A postponed client's card names the doctor beside the service, as a booking's card does.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  http.Response json(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200);

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    await Session.init();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('flutter.baseflow.com/permissions/methods'), (c) async => 1);
    Api.client = MockClient((req) async {
      final path = req.url.path;
      if (path.endsWith('/my/followups/counts')) return json({'scheduled': 2});
      if (path.endsWith('/my/followups') && req.url.queryParameters['kind'] == 'scheduled') {
        return json({
          'items': [
            {'leadId': 1, 'leadName': 'client one', 'leadPhone': '0100000001', 'reminderId': 1, 'at': '2026-11-16 10:00:00', 'doctorName': 'doctor A', 'serviceName': 'braces'},
            {'leadId': 2, 'leadName': 'client two', 'leadPhone': '0100000002', 'reminderId': 2, 'at': '2026-11-16 11:00:00', 'doctorName': 'doctor B'},
          ],
        });
      }
      return json({'items': []});
    });
  });

  testWidgets('the doctor shows on a follow-up that is not a booking', (t) async {
    t.view.physicalSize = const Size(1200, 3000);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(const MaterialApp(home: Scaffold(body: FollowUpsScreen())));
    await t.pumpAndSettle();
    await t.tap(find.text(Session.terms.outcome('follow_up')).first);
    await t.pumpAndSettle();
    expect(find.text('doctor A — braces'), findsOneWidget);
    expect(find.text('doctor B'), findsOneWidget);
  });
}
