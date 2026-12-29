import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:motfried/core/helpers.dart';

void main() {
  late BuildContext ctx;

  Future<void> open(WidgetTester t) => t.pumpWidget(MaterialApp(
        home: Scaffold(body: Builder(builder: (c) {
          ctx = c;
          return const SizedBox.expand();
        })),
      ));

  testWidgets('a notice shows at the top of the screen and goes by itself', (t) async {
    await open(t);
    toast(ctx, 'حُدّثت البيانات ✓');
    await t.pump();
    expect(t.getBottomLeft(find.text('حُدّثت البيانات ✓')).dy, lessThan(120));
    await t.pump(const Duration(seconds: 5));
    expect(find.text('حُدّثت البيانات ✓'), findsNothing);
  });

  testWidgets('a new notice takes the place of the one before it, and ✕ closes it', (t) async {
    await open(t);
    toast(ctx, 'الأولى');
    await t.pump();
    toast(ctx, 'الثانية');
    await t.pump();
    expect(find.text('الأولى'), findsNothing);
    expect(find.text('الثانية'), findsOneWidget);
    await t.tap(find.byTooltip('إغلاق'));
    await t.pump();
    expect(find.text('الثانية'), findsNothing);
  });

  testWidgets('a notice shows over an open sheet and outlives it', (t) async {
    await open(t);
    showModalBottomSheet<void>(context: ctx, builder: (_) => const SizedBox(height: 200, child: Text('ورقة')));
    await t.pumpAndSettle();
    toast(ctx, 'تم التسجيل ✓');
    Navigator.of(ctx).pop();
    await t.pump();
    await t.pump(const Duration(seconds: 1));
    expect(find.text('ورقة'), findsNothing);
    expect(find.text('تم التسجيل ✓'), findsOneWidget);
    await t.pump(const Duration(seconds: 4));
  });
}
