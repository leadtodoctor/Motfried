import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:motfried/core/api.dart';
import 'package:motfried/core/session.dart';
import 'package:motfried/screens/plan_panel.dart';
import 'package:motfried/widgets/common.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// «تم الكشف» sorts every case it holds by the visit, the oldest ones included, whether or not they were called.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  http.Response json(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200);
  Map<String, dynamic> aCase(int i, String name, String day, {bool called = false, bool due = true}) =>
      {'caseId': i, 'caseName': name, 'phone': '0100000000$i', 'visitDay': day, 'leadId': i, 'state': 'pending', 'due': due, if (called) 'lastOutcomeLabel': 'لم يرد'};

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    await Session.init();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('flutter.baseflow.com/permissions/methods'), (c) async => 1);
    Api.client = MockClient((req) async => json({
          'counts': {'pending': 4, 'due': 3},
          'cases': [
            aCase(1, 'oldest', '2025-03-01', called: true),
            aCase(2, 'put off', '2025-09-01', called: true, due: false),
            aCase(3, 'older', '2026-10-20'),
            aCase(4, 'newest', '2026-12-20'),
          ],
        }));
  });

  List<String> order(WidgetTester t) {
    final names = ['oldest', 'put off', 'older', 'newest'].where((n) => find.text(n).evaluate().isNotEmpty).toList();
    return names..sort((a, b) => t.getTopLeft(find.text(a)).dy.compareTo(t.getTopLeft(find.text(b)).dy));
  }

  testWidgets('both orders run over the whole list, and over «حان موعدها»', (t) async {
    await t.pumpWidget(const MaterialApp(home: Scaffold(body: SingleChildScrollView(child: PlanPanel(fallback: [])))));
    await t.pumpAndSettle();
    expect(order(t), ['newest', 'older', 'put off', 'oldest']);

    await t.ensureVisible(find.byType(SortToggle));
    await t.tap(find.byType(SortToggle));
    await t.pumpAndSettle();
    expect(order(t), ['oldest', 'put off', 'older', 'newest']);

    await t.tap(find.text('حان موعدها'));
    await t.pumpAndSettle();
    expect(order(t), ['oldest', 'older', 'newest']);
  });
}
