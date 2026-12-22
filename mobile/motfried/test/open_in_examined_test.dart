import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:motfried/core/api.dart';
import 'package:motfried/core/helpers.dart';
import 'package:motfried/core/live.dart';
import 'package:motfried/core/session.dart';
import 'package:motfried/screens/followups_screen.dart';
import 'package:motfried/screens/lead_work_screen.dart';
import 'package:motfried/screens/plan_panel.dart';
import 'package:motfried/screens/shell.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// «تم الكشف» on a lead's page brings the rep to that lead's own card in the «تم الكشف» list.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  var plans = true;

  http.Response json(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200);
  Map<String, dynamic> aCase(int i, String state) =>
      {'caseId': i, 'caseName': 'case $i', 'phone': '0100000${1000 + i}', 'visitDay': '2026-11-07', 'leadId': i, 'state': state, 'lastOutcomeLabel': 'x'};

  setUp(() async {
    plans = true;
    SharedPreferences.setMockInitialValues({});
    await Session.init();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('flutter.baseflow.com/permissions/methods'), (c) async => 1);
    Api.client = MockClient((req) async {
      final path = req.url.path;
      if (path.endsWith('/my/followups/counts')) return json({'examined': 40});
      if (path.endsWith('/my/followups')) {
        return json({
          'items': [for (var i = 1; i <= 40; i++) {'leadId': i, 'leadName': 'visit $i', 'leadPhone': '0100000${1000 + i}', 'bookingId': i, 'at': '2026-11-07 19:30:00'}],
        });
      }
      if (path.endsWith('/my/plan-followups')) {
        if (!plans) return json({'counts': {}, 'cases': []});
        final tab = req.url.queryParameters['tab'];
        return json({
          'counts': {'pending': 40, 'started': 30, 'closed': 0},
          'cases': [
            if (tab == 'pending') for (var i = 1; i <= 40; i++) aCase(i, 'pending'),
            if (tab == 'started') for (var i = 101; i <= 130; i++) aCase(i, 'started'),
          ],
        });
      }
      final lead = RegExp(r'/leads/(\d+)$').firstMatch(path);
      if (lead != null) {
        final id = int.parse(lead.group(1)!);
        final l = {'id': id, 'name': 'lead $id', 'phone': '0100000${1000 + id}', 'status': 'examined'};
        return json({...l, 'lead': l});
      }
      return json({});
    });
  });

  Future<GlobalKey<FollowUpsScreenState>> open(WidgetTester t) async {
    final key = GlobalKey<FollowUpsScreenState>();
    await t.pumpWidget(MaterialApp(home: Scaffold(body: FollowUpsScreen(key: key))));
    await t.pumpAndSettle();
    return key;
  }

  void expectAt(WidgetTester t, String text) {
    final framed = find.byWidgetPredicate((w) => w is FoundFrame && w.on);
    expect(framed, findsOneWidget);
    expect(find.descendant(of: framed, matching: find.text(text)), findsOneWidget);
    final y = t.getTopLeft(framed).dy;
    expect(y, inInclusiveRange(0, 500));
  }

  testWidgets('a client who has not started: the list scrolls to the card', (t) async {
    final key = await open(t);
    key.currentState!.openExamined(CaseFocus(20, '01000001020'));
    await t.pumpAndSettle();
    expectAt(t, 'case 20');
    // asked for again with the list open and searched: the search goes, the other card is found
    await t.enterText(find.byType(TextField, skipOffstage: false).first, 'case 3');
    await t.pumpAndSettle(const Duration(milliseconds: 500));
    key.currentState!.openExamined(CaseFocus(30, '01000001030'));
    await t.pumpAndSettle();
    expectAt(t, 'case 30');
  });

  testWidgets('a client who started the plan is found in that tab', (t) async {
    final key = await open(t);
    key.currentState!.openExamined(CaseFocus(115, '01000001115'));
    await t.pumpAndSettle();
    expectAt(t, 'case 115');
  });

  testWidgets('a client in none of the lists: said so, on «لم يبدأ»', (t) async {
    final key = await open(t);
    key.currentState!.openExamined(CaseFocus(999, '01099999999'));
    await t.pump();
    await t.pump(const Duration(milliseconds: 600));
    await t.pump(const Duration(milliseconds: 600));
    expect(find.text(notInExamined), findsOneWidget);
    expect(find.text('case 1', skipOffstage: false), findsOneWidget);
    await t.pumpAndSettle(const Duration(seconds: 5));
  });

  testWidgets('a company without plans: the visit is found', (t) async {
    plans = false;
    final key = await open(t);
    key.currentState!.openExamined(CaseFocus(25, '01000001025'));
    await t.pumpAndSettle();
    expectAt(t, 'visit 25');
  });

  testWidgets('from the lead opened off the list itself, the button leads back to its card', (t) async {
    await t.pumpWidget(const MaterialApp(home: Shell()));
    await t.pump(const Duration(seconds: 1));
    Navigator.of(t.element(find.byType(Shell))).push(MaterialPageRoute(builder: (_) => const LeadWorkScreen(leadId: 20)));
    await t.pump();
    await t.pump(const Duration(seconds: 1));
    await t.tap(find.text(Session.terms.outcome('examined')).hitTestable());
    for (var i = 0; i < 12; i++) {
      await t.pump(const Duration(milliseconds: 300));
    }
    expect(find.byType(LeadWorkScreen), findsNothing);
    expectAt(t, 'case 20');

    // the card itself opens the lead; its button comes back to the card, whatever the list does on return
    await t.tap(find.text('case 20'));
    await t.pump();
    await t.pump(const Duration(seconds: 1));
    await t.tap(find.descendant(of: find.byType(LeadWorkScreen), matching: find.text(Session.terms.outcome('examined'))).first);
    for (var i = 0; i < 12; i++) {
      await t.pump(const Duration(milliseconds: 300));
    }
    expect(find.byType(LeadWorkScreen), findsNothing);
    expectAt(t, 'case 20');
    await t.pumpWidget(const SizedBox());
    Live.stop();
    await t.pump(const Duration(minutes: 2));
  });
}
