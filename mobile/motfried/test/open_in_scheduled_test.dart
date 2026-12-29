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

/// Recording «متابعة لاحقة» on a lead, or tapping that status on its page, brings the rep to the lead's own card in the
/// «متابعة لاحقة» list.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  var status = 'follow_up';

  http.Response json(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200);
  // 1–40 are ahead, 41–80 are late
  Map<String, dynamic> item(int i) {
    final now = DateTime.now().toUtc();
    final at = i <= 40 ? now.add(Duration(days: 1 + i)) : now.subtract(Duration(days: i));
    return {'leadId': i, 'leadName': 'later $i', 'leadPhone': '0100000${1000 + i}', 'status': 'follow_up', 'reminderId': i, 'at': at.toIso8601String()};
  }

  setUp(() async {
    status = 'follow_up';
    SharedPreferences.setMockInitialValues({});
    await Session.init();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('flutter.baseflow.com/permissions/methods'), (c) async => 1);
    Api.client = MockClient((req) async {
      final path = req.url.path;
      if (path.endsWith('/my/followups/counts')) return json({'scheduled': 80});
      if (path.endsWith('/my/followups')) return json({'items': [for (var i = 1; i <= 80; i++) item(i)]});
      if (path.endsWith('/my/entitlement')) return json({'state': 'active', 'allowed': {'read': true, 'work': true}});
      if (path.endsWith('/call-results')) status = '${(jsonDecode(req.body) as Map)['outcome']}';
      final lead = RegExp(r'/leads/(\d+)$').firstMatch(path);
      if (lead != null) {
        final id = int.parse(lead.group(1)!);
        final l = {'id': id, 'name': 'lead $id', 'phone': '0100000${1000 + id}', 'status': status};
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
    expect(t.getTopLeft(framed).dy, inInclusiveRange(0, 500));
  }

  testWidgets('a follow-up ahead: the list scrolls to the card, whatever was searched before', (t) async {
    final key = await open(t);
    key.currentState!.openScheduled(CaseFocus(20, '01000001020'));
    await t.pumpAndSettle();
    expectAt(t, 'later 20');
    // the search box is at the top, out of the lazy list by now
    await t.fling(find.byType(ListView).first, const Offset(0, 5000), 8000);
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField).first, 'later 3');
    await t.pumpAndSettle();
    key.currentState!.openScheduled(CaseFocus(25, '01000001025'));
    await t.pumpAndSettle();
    expectAt(t, 'later 25');
  });

  testWidgets('a late one: its folded section opens', (t) async {
    final key = await open(t);
    key.currentState!.openScheduled(CaseFocus(60, '01000001060'));
    await t.pumpAndSettle();
    expectAt(t, 'later 60');
  });

  testWidgets('a lead not in the list: said so', (t) async {
    final key = await open(t);
    key.currentState!.openScheduled(CaseFocus(999, '01099999999'));
    await t.pump();
    await t.pump(const Duration(milliseconds: 600));
    expect(find.text(notInScheduled), findsOneWidget);
    expect(find.byWidgetPredicate((w) => w is FoundFrame && w.on), findsNothing);
    await t.pumpAndSettle(const Duration(seconds: 5));
  });

  testWidgets('from the lead, the button leads to its card, also when opened off the list itself', (t) async {
    await t.pumpWidget(const MaterialApp(home: Shell()));
    await t.pump(const Duration(seconds: 1));
    Navigator.of(t.element(find.byType(Shell))).push(MaterialPageRoute(builder: (_) => const LeadWorkScreen(leadId: 20)));
    await t.pump();
    await t.pump(const Duration(seconds: 1));
    final chip = find.descendant(of: find.byType(LeadWorkScreen), matching: find.text(Session.terms.outcome('follow_up')));
    await t.tap(chip.first);
    for (var i = 0; i < 12; i++) {
      await t.pump(const Duration(milliseconds: 300));
    }
    expect(find.byType(LeadWorkScreen), findsNothing);
    expectAt(t, 'later 20');

    await t.tap(find.text('later 20'));
    await t.pump();
    await t.pump(const Duration(seconds: 1));
    await t.tap(chip.first);
    for (var i = 0; i < 12; i++) {
      await t.pump(const Duration(milliseconds: 300));
    }
    expect(find.byType(LeadWorkScreen), findsNothing);
    expectAt(t, 'later 20');
    await t.pumpWidget(const SizedBox());
    Live.stop();
    await t.pump(const Duration(minutes: 2));
  });

  /// Opens lead 20 as an interested one, over the app, and records «متابعة لاحقة» on it for tomorrow.
  Future<void> postpone(WidgetTester t, {bool autoDial = false}) async {
    status = 'interested';
    t.view.physicalSize = const Size(1000, 4000);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(const MaterialApp(home: Shell()));
    await t.pump(const Duration(seconds: 1));
    Navigator.of(t.element(find.byType(Shell))).push(MaterialPageRoute(builder: (_) => LeadWorkScreen(leadId: 20, autoDial: autoDial)));
    await t.pump();
    await t.pump(const Duration(seconds: 1));
    await t.tap(find.descendant(of: find.byType(LeadWorkScreen), matching: find.text(Session.terms.outcome('follow_up'))).first);
    await t.pump();
    await t.pump(const Duration(seconds: 1));
    Navigator.of(t.element(find.text('متى نتصل به؟'))).pop(DateTime.now().add(const Duration(days: 1)));
    for (var i = 0; i < 4; i++) {
      await t.pump(const Duration(milliseconds: 300));
    }
    await t.tap(find.widgetWithText(FilledButton, 'تم'));
    for (var i = 0; i < 20; i++) {
      await t.pump(const Duration(milliseconds: 300));
    }
    expect(status, 'follow_up');
  }

  Future<void> leave(WidgetTester t) async {
    await t.pumpWidget(const SizedBox());
    Live.stop();
    await t.pump(const Duration(minutes: 2));
  }

  testWidgets('recording «متابعة لاحقة» takes the rep to the card', (t) async {
    await postpone(t);
    expect(find.byType(LeadWorkScreen), findsNothing);
    final framed = find.byWidgetPredicate((w) => w is FoundFrame && w.on);
    expect(find.descendant(of: framed, matching: find.text('later 20')), findsOneWidget);
    await leave(t);
  });

  testWidgets('in an auto-dial session the rep stays on the lead', (t) async {
    await postpone(t, autoDial: true);
    expect(find.byType(LeadWorkScreen), findsOneWidget);
    await leave(t);
  });
}
