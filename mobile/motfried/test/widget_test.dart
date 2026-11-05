import 'package:flutter_test/flutter_test.dart';
import 'package:motfried/core/helpers.dart';

void main() {
  test('Egyptian numbers go to WhatsApp in international form', () {
    expect(waNumber('01012345678'), '201012345678');
    expect(waNumber('+20 101 234 5678'), '201012345678');
  });
}
