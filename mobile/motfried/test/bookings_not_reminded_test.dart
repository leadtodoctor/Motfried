import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:motfried/core/api.dart';
import 'package:motfried/core/session.dart';
import 'package:motfried/screens/followups_screen.dart';
import 'package:motfried/widgets/common.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// «لم يتم التذكير» in «الحجوزات»: the bookings with no result for the reminder call, the visits gone past among them.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  String wall(DateTime d) => d.toIso8601String().substring(0, 16).replaceFirst('T', ' ');
  Map<String, dynamic> booking(int id, String name, DateTime at, {String? outcome, String status = 'scheduled', bool late = false}) =>
      {'leadId': id, 'leadName': name, 'leadPhone': '0100000000$id', 'bookingId': id, 'bookingStatus': status, 'at': wall(at), 'reminderOutcome': outcome, 'reminderLate': late};

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    await Session.init();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('flutter.baseflow.com/permissions/methods'), (c) async => 1);
    final now = DateTime.now();
    final items = [
      booking(1, 'past uncalled', now.subtract(const Duration(minutes: 10)), late: true),
      booking(2, 'next uncalled', now.add(const Duration(days: 1)), late: true),
      booking(3, 'confirmed', now.add(const Duration(days: 1)), outcome: 'reminder_confirmed'),
      booking(4, 'silent', now.add(const Duration(days: 1)), outcome: 'reminder_no_answer'),
      booking(5, 'cancelled', now.add(const Duration(days: 1)), status: 'cancelled'),
    ];
    Api.client = MockClient((req) async => http.Response.bytes(utf8.encode(jsonEncode(req.url.path.endsWith('/counts') ? {'bookings': 5} : {'items': items})), 200));
  });

  RoundedRectangleBorder? frame(WidgetTester t, String name) =>
      t.widget<Card>(find.ancestor(of: find.text(name), matching: find.byType(Card)).first).shape as RoundedRectangleBorder?;

  testWidgets('counts and shows the bookings nobody recorded a reminder for, a passed one unfolded', (t) async {
    t.view.physicalSize = const Size(1200, 4000);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(const MaterialApp(home: Scaffold(body: FollowUpsScreen())));
    await t.pumpAndSettle();
    await t.tap(find.text(Session.terms.bookings));
    await t.pumpAndSettle();
    // under «الكل» the passed one is folded away
    expect(find.text('past uncalled'), findsNothing);
    // a booking whose reminder call is due wears no frame; «لم يرد» keeps its own
    expect(frame(t, 'next uncalled'), isNull);
    expect(frame(t, 'silent'), isNotNull);

    final pill = find.byWidgetPredicate((w) => w is FilterPill && w.label == 'لم يتم التذكير');
    expect(t.widget<FilterPill>(pill).count, 2);
    await t.tap(pill);
    await t.pumpAndSettle();
    expect(find.text('past uncalled'), findsOneWidget);
    expect(find.text('next uncalled'), findsOneWidget);
    expect(frame(t, 'past uncalled'), isNull);
    for (final name in ['confirmed', 'silent', 'cancelled']) {
      expect(find.text(name), findsNothing);
    }
    expect(find.textContaining('مواعيد فاتت'), findsNothing);
  });
}
