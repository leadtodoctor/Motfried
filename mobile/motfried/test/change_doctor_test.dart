import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:motfried/core/api.dart';
import 'package:motfried/core/session.dart';
import 'package:motfried/screens/booking_screen.dart';
import 'package:motfried/screens/lead_work_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// «تغيير الدكتور» on a lead: the rep picks another doctor, is told what happens to the appointment, and may book at once;
/// a client who already visited goes on in the new registration the server made.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late int doctor;
  late bool visited;
  final sent = <Map<String, dynamic>>[];

  http.Response json(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200);
  Map<String, dynamic> lead(int id) =>
      {'id': id, 'name': 'سارة', 'phone': '01000001001', 'status': 'interested', 'doctorName': doctor == 1 ? 'د. مصطفى' : 'د. عبدالله', 'version': id == 5 ? 1 : 2};

  setUp(() async {
    doctor = 1;
    visited = false;
    sent.clear();
    SharedPreferences.setMockInitialValues({});
    await Session.init();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('flutter.baseflow.com/permissions/methods'), (c) async => 1);
    Api.client = MockClient((req) async {
      final path = req.url.path;
      if (path.endsWith('/my/entitlement')) return json({'state': 'active', 'allowed': {'read': true, 'work': true}});
      if (path.endsWith('/doctor-targets')) {
        return json({'currentDoctorId': 1, 'currentDoctorName': 'د. مصطفى', 'activeBookingAt': '2030-01-05 16:00', 'visited': visited, 'doctors': [{'id': 2, 'name': 'د. عبدالله', 'city': 'طنطا'}]});
      }
      if (path.endsWith('/doctor')) {
        sent.add(Map<String, dynamic>.from(jsonDecode(req.body) as Map));
        doctor = 2;
        return json({'ok': true, 'version': visited, 'lead': lead(visited ? 6 : 5)});
      }
      final one = RegExp(r'/leads/(\d+)$').firstMatch(path);
      if (one != null) return json({'lead': lead(int.parse(one.group(1)!))});
      return json({});
    });
  });

  Future<void> change(WidgetTester t) async {
    t.view.physicalSize = const Size(1080, 2400);
    t.view.devicePixelRatio = 2.5;
    addTearDown(t.view.reset);
    await t.pumpWidget(const MaterialApp(home: LeadWorkScreen(leadId: 5)));
    await t.pumpAndSettle();
    expect(find.textContaining('د. مصطفى'), findsOneWidget);
    await t.tap(find.text('تغيير الدكتور'));
    await t.pumpAndSettle();
    expect(find.text('طنطا'), findsOneWidget);
    await t.tap(find.text('د. عبدالله'));
    await t.pumpAndSettle();
    expect(find.textContaining('سيُلغى موعده الحالي'), findsOneWidget);
    await t.tap(find.text('تحويل'));
    await t.pumpAndSettle();
    expect(sent, [{'doctorId': 2}]);
  }

  testWidgets('the lead moves to the doctor picked, then opens the booking', (t) async {
    await change(t);
    await t.tap(find.text('نعم'));
    await t.pumpAndSettle();
    expect(find.byType(BookingScreen), findsOneWidget);
    await t.pump(const Duration(seconds: 5));
  });

  testWidgets('a client who already visited goes on in the new registration', (t) async {
    visited = true;
    await change(t);
    expect(find.textContaining('v2'), findsOneWidget);
    expect(find.textContaining('د. عبدالله'), findsWidgets);
    await t.pump(const Duration(seconds: 5));
  });
}
