import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:motfried/core/api.dart';
import 'package:motfried/core/helpers.dart';
import 'package:motfried/core/session.dart';
import 'package:motfried/screens/subscription_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _expired = {
  'state': 'expired',
  'allowed': {'read': false, 'write': false, 'billing': true, 'work': false},
};

void main() {
  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    await Session.init();
    await Session.saveEntitlement(_expired);
  });

  test('a refusal over the subscription does not repeat the server\'s words about it', () async {
    Api.client = MockClient((_) async => http.Response(
        jsonEncode({'code': 'SUBSCRIPTION_EXPIRED', 'message': 'Your subscription has expired. Renew to continue.'}), 402));
    try {
      await Api.get('/leads');
      fail('the request was accepted');
    } catch (e) {
      expect(errorText(e), workPaused);
    }
  });

  testWidgets('a blocked action and the screen after signing in never mention the subscription', (t) async {
    late BuildContext ctx;
    await t.pumpWidget(MaterialApp(home: Builder(builder: (c) {
      ctx = c;
      return const SubscriptionScreen();
    })));
    expect(find.text(workPaused), findsOneWidget);
    expect(requireWork(ctx), isFalse);
    await t.pump();
    expect(find.text(workPaused), findsNWidgets(2));
    for (final word in ['اشتراك', 'الدفع', 'تجريبي']) {
      expect(find.textContaining(word), findsNothing);
    }
    await t.pump(const Duration(seconds: 5));
  });
}
