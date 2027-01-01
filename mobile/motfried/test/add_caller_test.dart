import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:motfried/core/api.dart';
import 'package:motfried/core/session.dart';
import 'package:motfried/screens/add_caller_screen.dart';
import 'package:motfried/screens/booking_screen.dart';
import 'package:motfried/screens/lead_work_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A number that called and is no lead: added with a name and, if the rep likes, a status that goes its usual way.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final sent = <(String, Map<String, dynamic>)>[];
  http.Response? result;

  http.Response json(Object o, [int code = 200]) => http.Response.bytes(utf8.encode(jsonEncode(o)), code);

  setUp(() async {
    sent.clear();
    result = null;
    SharedPreferences.setMockInitialValues({});
    await Session.init();
    final l = {'id': 7, 'name': 'سارة', 'phone': '01011112222', 'status': 'new'};
    Api.client = MockClient((req) async {
      final path = req.url.path;
      if (req.method == 'POST') {
        sent.add((path.split('/').last, Map<String, dynamic>.from(jsonDecode(req.body) as Map)));
        if (path.endsWith('/leads')) return json({'ok': true, 'lead': l}, 201);
        return result ?? json({'id': 1}, 201);
      }
      if (path.endsWith('/my/add-targets')) return json({'campaigns': [{'id': 3, 'name': 'حملة', 'mine': true}], 'doctors': []});
      if (path.endsWith('/services')) return json({'services': []});
      return json({'lead': l});
    });
  });

  Future<void> open(WidgetTester t, {bool onCall = true}) async {
    t.view.physicalSize = const Size(1080, 3200);
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(home: AddCallerScreen(phone: '01011112222', onCall: onCall)));
    await t.pumpAndSettle();
  }

  Future<void> save(WidgetTester t) async {
    await t.enterText(find.byType(TextField).first, 'سارة');
    await t.tap(find.byIcon(Icons.person_add_alt_1_rounded));
    await t.pumpAndSettle();
  }

  /// The notice at the top goes by itself; a test may not end while its timer runs.
  Future<void> noticeGone(WidgetTester t) => t.pump(const Duration(seconds: 5));

  testWidgets('a name is all it needs: the lead is added and its page opens', (t) async {
    await open(t);
    await t.tap(find.byIcon(Icons.person_add_alt_1_rounded));
    await t.pumpAndSettle();
    expect(sent, isEmpty); // no name yet
    await save(t);
    expect(sent.single.$1, 'leads');
    expect(sent.single.$2, {'name': 'سارة', 'phone': '01011112222', 'campaignId': 3, 'fromCall': true});
    expect(find.byType(LeadWorkScreen), findsOneWidget);
    await noticeGone(t);
  });

  testWidgets('a status is recorded as the result of the call', (t) async {
    await open(t);
    await t.tap(find.text(Session.terms.outcome('interested')));
    await save(t);
    expect(sent.map((s) => s.$1), ['leads', 'call-results']);
    expect(sent.last.$2, containsPair('outcome', 'interested'));
    expect(sent.last.$2, containsPair('leadId', 7));
    await noticeGone(t);
  });

  testWidgets('a follow-up is not saved before its day and hour', (t) async {
    await open(t);
    await t.tap(find.text(Session.terms.outcome('follow_up')));
    await t.pumpAndSettle();
    Navigator.of(t.element(find.byType(AddCallerScreen))).pop(); // the time sheet, closed without a time
    await t.pumpAndSettle();
    await save(t);
    expect(sent, isEmpty);
    await noticeGone(t);
  });

  testWidgets('a booking opens the booking form', (t) async {
    await open(t);
    await t.tap(find.text(Session.terms.outcome('booked')));
    await save(t);
    expect(sent.single.$2, containsPair('forBooking', true));
    expect(find.byType(BookingScreen), findsOneWidget);
    await noticeGone(t);
  });

  testWidgets('a refused status leaves the lead added, says why, and opens its page', (t) async {
    result = json({'error': 'خارج مواعيد العمل', 'message': 'خارج مواعيد العمل'}, 400);
    await open(t);
    await t.tap(find.text(Session.terms.outcome('interested')));
    await save(t);
    expect(find.byType(LeadWorkScreen), findsOneWidget);
    expect(find.textContaining('خارج مواعيد العمل'), findsOneWidget);
    await t.pump(const Duration(seconds: 13));
    await t.pumpAndSettle();
  });
}
