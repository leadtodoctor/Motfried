import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:motfried/core/api.dart';
import 'package:motfried/core/session.dart';
import 'package:motfried/screens/add_lead_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// «إضافة ليد جديد»: the client goes into any campaign and under any doctor of the company, linked to the rep or not.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final sent = <Map<String, dynamic>>[];
  late List<Map<String, dynamic>> campaigns;

  http.Response json(Object o, [int code = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), code);
  Map<String, dynamic> campaign(int id, String name, int? doctorId, String? doctor, {bool mine = false}) =>
      {'id': id, 'name': name, 'doctorId': doctorId, 'doctorName': doctor, 'mine': mine};

  setUp(() async {
    sent.clear();
    campaigns = [campaign(1, 'حملة الزراعة', 1, 'د. مصطفى', mine: true), campaign(2, 'حملة التقويم', 2, 'د. عبدالله')];
    SharedPreferences.setMockInitialValues({});
    await Session.init();
    Api.client = MockClient((req) async {
      final path = req.url.path;
      if (req.method == 'POST') {
        sent.add(Map<String, dynamic>.from(jsonDecode(req.body) as Map));
        return json({'ok': true, 'lead': {'id': 7, 'name': 'سارة', 'phone': '01011112222', 'status': 'new'}}, 201);
      }
      if (path.endsWith('/my/add-targets')) {
        return json({'campaigns': campaigns, 'doctors': [{'id': 1, 'name': 'د. مصطفى'}, {'id': 2, 'name': 'د. عبدالله'}, {'id': 3, 'name': 'د. منى', 'city': 'طنطا'}]});
      }
      return json({'services': []});
    });
  });

  Future<void> open(WidgetTester t) async {
    t.view.physicalSize = const Size(1080, 3200);
    addTearDown(t.view.reset);
    await t.pumpWidget(const MaterialApp(home: AddLeadScreen()));
    await t.pumpAndSettle();
    await t.tap(find.text('ليد عادي'));
    await t.pumpAndSettle();
  }

  Future<void> pick(WidgetTester t, IconData field, String name) async {
    await t.tap(find.byIcon(field));
    await t.pumpAndSettle();
    await t.tap(find.widgetWithText(ListTile, name));
    await t.pumpAndSettle();
  }

  Future<void> save(WidgetTester t) async {
    await t.enterText(find.byType(TextField).at(0), 'سارة');
    await t.enterText(find.byType(TextField).at(1), '01011112222');
    await t.tap(find.byIcon(Icons.person_add_alt_1_rounded));
    await t.pumpAndSettle();
    await t.pump(const Duration(seconds: 5));
  }

  testWidgets('the rep\'s only campaign is picked already, with its doctor', (t) async {
    await open(t);
    expect(find.text('حملة الزراعة'), findsOneWidget);
    expect(find.text('د. مصطفى'), findsOneWidget);
    await save(t);
    expect(sent.single, {'name': 'سارة', 'phone': '01011112222', 'campaignId': 1});
  });

  testWidgets('a campaign the rep is not linked to, under its own doctor', (t) async {
    await open(t);
    await pick(t, Icons.campaign_rounded, 'حملة التقويم');
    expect(find.text('د. عبدالله'), findsOneWidget);
    await save(t);
    expect(sent.single, containsPair('campaignId', 2));
    expect(sent.single.containsKey('doctorId'), false);
  });

  testWidgets('another doctor than the campaign\'s', (t) async {
    await open(t);
    await pick(t, Icons.person_pin_rounded, 'د. منى');
    await save(t);
    expect(sent.single, containsPair('campaignId', 1));
    expect(sent.single, containsPair('doctorId', 3));
  });

  testWidgets('a rep linked to nothing picks first; a doctor with no campaign is enough alone', (t) async {
    campaigns = [for (final c in campaigns) {...c, 'mine': false}];
    await open(t);
    await save(t);
    expect(sent, isEmpty);
    expect(find.textContaining('التي يتبعها'), findsOneWidget);
    await pick(t, Icons.person_pin_rounded, 'د. عبدالله'); // has a campaign: still asked which
    await save(t);
    expect(sent, isEmpty);
    await pick(t, Icons.person_pin_rounded, 'د. منى');
    await save(t);
    expect(sent.single, containsPair('doctorId', 3));
    expect(sent.single.containsKey('campaignId'), false);
  });
}
