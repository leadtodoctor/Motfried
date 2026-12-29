import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:motfried/core/api.dart';
import 'package:motfried/core/session.dart';
import 'package:motfried/screens/plan_panel.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A case's card shows every note written on it, the newest under those before it.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() async {
    SharedPreferences.setMockInitialValues({'name': 'rep'});
    await Session.init();
  });

  Future<void> open(WidgetTester t, Map<String, dynamic> more) async {
    Api.client = MockClient((req) async => http.Response.bytes(
        utf8.encode(jsonEncode({
          'counts': {'pending': 1},
          'cases': [
            {'caseId': 1, 'caseName': 'case 1', 'visitDay': '2026-11-10', 'state': 'pending', 'lastOutcomeLabel': 'سيبدأ', 'lastNote': 'second', ...more},
          ],
        })),
        200));
    await t.pumpWidget(const MaterialApp(home: Scaffold(body: SingleChildScrollView(child: PlanPanel(fallback: [])))));
    await t.pumpAndSettle();
  }

  testWidgets('the new note is under the earlier one, each with its day and result', (t) async {
    await open(t, {
      'notes': [
        {'note': 'second', 'byName': 'rep', 'day': '2026-11-25', 'outcomeLabel': 'سيبدأ'},
        {'note': 'first', 'byName': 'manager', 'day': '2026-11-12', 'outcomeLabel': null},
      ],
    });
    expect(t.getTopLeft(find.text('second')).dy, greaterThan(t.getTopLeft(find.text('first')).dy));
    expect(find.text('25/11/2026 · سيبدأ'), findsOneWidget);
    expect(find.text('12/11/2026 · manager'), findsOneWidget);
    expect(find.textContaining('آخر ملاحظة'), findsNothing);
  });

  testWidgets('a server that sends the last note only: it still shows', (t) async {
    await open(t, {});
    expect(find.text('آخر ملاحظة: second'), findsOneWidget);
  });
}
