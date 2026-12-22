import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:motfried/core/api.dart';
import 'package:motfried/core/session.dart';
import 'package:motfried/screens/followups_screen.dart';
import 'package:motfried/screens/plan_panel.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// «تم الكشف» stays where the rep is reading it when a refresh the app does on its own fails (a call often cuts the data).
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  var online = true;
  var callLog = true;

  http.Response json(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200);

  setUp(() async {
    online = true;
    callLog = true;
    SharedPreferences.setMockInitialValues({});
    await Session.init();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('flutter.baseflow.com/permissions/methods'), (c) async => callLog ? 1 : 0);
    Api.client = MockClient((req) async {
      if (!online) throw http.ClientException('no network');
      final path = req.url.path;
      if (path.endsWith('/my/followups/counts')) return json({'examined': 40});
      if (path.endsWith('/my/followups')) {
        return json({
          'items': [for (var i = 0; i < 40; i++) {'leadId': i, 'leadName': 'visit $i', 'leadPhone': '010000000$i', 'bookingId': i, 'at': '2026-11-07 19:30:00'}],
        });
      }
      return json({
        'counts': {'pending': 40},
        'cases': [for (var i = 0; i < 40; i++) {'caseId': i + 1, 'caseName': 'case $i', 'phone': '010000000$i', 'visitDay': '2026-11-07', 'leadId': i}],
      });
    });
  });

  Future<(GlobalKey<FollowUpsScreenState>, double)> openFarDown(WidgetTester t) async {
    final key = GlobalKey<FollowUpsScreenState>();
    await t.pumpWidget(MaterialApp(home: Scaffold(body: FollowUpsScreen(key: key))));
    await t.pumpAndSettle();
    await t.tap(find.text(Session.terms.outcome('examined')));
    await t.pumpAndSettle();
    expect(find.byType(PlanPanel), findsOneWidget);
    await t.dragFrom(const Offset(400, 560), const Offset(0, -3000));
    await t.pumpAndSettle();
    final at = _pixels(t);
    expect(at, greaterThan(1000));
    return (key, at);
  }

  testWidgets('a refresh that fails, then one that works, leaves the panel and its scroll alone', (t) async {
    final (key, at) = await openFarDown(t);
    final panel = t.state(find.byType(PlanPanel));

    online = false;
    await key.currentState!.reload();
    await t.pumpAndSettle();
    expect(find.byType(PlanPanel), findsOneWidget);
    expect(find.textContaining('visit '), findsNothing);
    expect(_pixels(t), at);

    online = true;
    await key.currentState!.reload();
    await t.pumpAndSettle();
    expect(t.state(find.byType(PlanPanel)), same(panel));
    expect(_pixels(t), at);
  });

  testWidgets('the call-log notice coming up does not build the panel again', (t) async {
    final (key, at) = await openFarDown(t);
    final panel = t.state(find.byType(PlanPanel));
    callLog = false;
    await key.currentState!.reload();
    await t.pumpAndSettle();
    expect(t.state(find.byType(PlanPanel)), same(panel));
    expect(_pixels(t), at);
  });

  testWidgets('a first load that fails still says so', (t) async {
    final key = GlobalKey<FollowUpsScreenState>();
    await t.pumpWidget(MaterialApp(home: Scaffold(body: FollowUpsScreen(key: key))));
    await t.pumpAndSettle();
    online = false;
    await t.tap(find.text(Session.terms.outcome('examined')));
    await t.pumpAndSettle();
    expect(find.text('حاول مرة أخرى'), findsOneWidget);
  });
}

double _pixels(WidgetTester t) => t
    .stateList<ScrollableState>(find.byType(Scrollable))
    .firstWhere((s) => s.position.axis == Axis.vertical && s.widget.controller != null && s.position.maxScrollExtent > 0)
    .position
    .pixels;
