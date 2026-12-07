import 'dart:convert';

/// The company's own words (entities, statuses, button verbs), sent by the server at sign-in and by
/// GET /api/mobile/my/terms. Every screen reads them from here, so a word the company renames in its
/// dashboard settings shows on the Setter's phone too. Missing words fall back to the original clinic words.
class Terms {
  Terms([Map<String, dynamic>? raw]) {
    if (raw != null) {
      raw.forEach((k, v) {
        if (v is String && v.trim().isNotEmpty) _w[k] = v.trim();
      });
    }
  }

  final Map<String, String> _w = Map.of(_clinic);

  String operator [](String key) => _w[key] ?? key;

  /// The word for a stored lead status or reminder outcome; an unknown value shows as it is.
  String outcome(String value) => _w[value.startsWith('reminder_') ? value : 'status_$value'] ?? value;

  /// "دكتور" → "الدكتور"; a word that already has the article, or several words, stays as it is.
  static String al(String w) => w.startsWith('ال') || w.contains(' ') ? w : 'ال$w';

  String get unit => this['unit'];
  String get units => this['units'];
  String get client => this['client'];
  String get clients => this['clients'];
  String get campaign => this['campaign'];
  String get service => this['service'];
  String get booking => this['booking'];
  String get bookings => this['bookings'];
  String get lead => this['lead'];
  String get leads => this['leads'];
  String get followups => this['followups'];
  String get reminder => this['reminder'];
  String get visit => this['visit'];

  String toJson() => jsonEncode(_w);
  static Terms fromJson(String? s) {
    if (s == null) return Terms();
    try {
      return Terms(Map<String, dynamic>.from(jsonDecode(s) as Map));
    } catch (_) {
      return Terms();
    }
  }

  // The clinic template (backend industry/industries.ts), for a company that sent none.
  static const _clinic = <String, String>{
    'unit': 'دكتور', 'units': 'الأطباء', 'campaign': 'حملة', 'campaigns': 'الحملات', 'client': 'عميل', 'clients': 'العملاء',
    'service': 'خدمة', 'services': 'الخدمات', 'booking': 'حجز', 'bookings': 'الحجوزات', 'attended': 'تم الكشف',
    'rep': 'Call Center', 'reps': 'Call Center', 'team_lead': 'رئيس فريق', 'plan': 'الخطة العلاجية',
    'lead': 'ليد', 'leads': 'الليدز', 'place': 'عيادة', 'places': 'العيادات', 'visit': 'كشف', 'visits': 'الكشوفات',
    'case': 'حالة', 'cases': 'الحالات', 'followup': 'متابعة', 'followups': 'المتابعات', 'reminder': 'مكالمة التذكير',
    'pool': 'المخزون', 'media_buyer': 'ميديا باير',
    'act_book': 'احجز', 'act_follow': 'تابع', 'act_call': 'اتصل', 'act_whatsapp': 'واتساب', 'act_close': 'أغلق الليد',
    'status_new': 'لم يُتصل به بعد', 'status_no_answer': 'لم يرد', 'status_very_interested': 'مهتم جداً', 'status_interested': 'مهتم',
    'status_not_interested': 'غير مهتم', 'status_booked': 'تم الحجز', 'status_examined': 'تم الكشف', 'status_no_show': 'لم يحضر',
    'status_follow_up': 'متابعة لاحقة', 'status_unreachable': 'مغلق - لا يرد',
    'reminder_confirmed': 'أكّد الحضور', 'reminder_no_answer': 'لم يرد', 'reminder_cancelled': 'ألغى الحجز',
    'reminder_rescheduled': 'طلب التأجيل', 'attendance_pending': 'يحتاج تسجيل',
  };
}
