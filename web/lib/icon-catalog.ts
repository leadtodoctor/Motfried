/**
 * The icons a company may give its menu pages (إعدادات الشركة ← أيقونات القائمة). All are Material Symbols names the
 * site already loads (no new files to download), grouped so the picker can browse them, each with Arabic words to
 * search by. Far more than there are pages, so every company can find one that fits its own way of working.
 */
export interface IconGroup {
  title: string;
  icons: [name: string, words: string][];
}

export const ICON_GROUPS: IconGroup[] = [
  {
    title: 'عام ولوحات',
    icons: [
      ['dashboard', 'لوحة رئيسية'], ['space_dashboard', 'لوحة'], ['query_stats', 'إحصائيات نظرة عامة'], ['home', 'الرئيسية بيت'],
      ['grid_view', 'شبكة'], ['apps', 'تطبيقات'], ['widgets', 'أدوات'], ['view_quilt', 'تخطيط'], ['explore', 'استكشاف'],
      ['star', 'نجمة مميز'], ['favorite', 'مفضل قلب'], ['bookmark', 'علامة حفظ'], ['flag', 'علم'], ['bolt', 'سريع برق'],
      ['rocket_launch', 'إطلاق صاروخ'], ['auto_awesome', 'سحري'], ['lightbulb', 'فكرة'], ['emoji_objects', 'فكرة مصباح'],
      ['verified', 'موثق'], ['workspace_premium', 'مميز جائزة'], ['diamond', 'ماس'], ['local_fire_department', 'نار ساخن'],
    ],
  },
  {
    title: 'العملاء والأشخاص',
    icons: [
      ['group', 'عملاء ليدز مجموعة'], ['groups', 'فريق'], ['groups_2', 'فريق'], ['groups_3', 'فريق'], ['person', 'شخص عميل'],
      ['person_add', 'إضافة شخص'], ['person_search', 'بحث عن شخص'], ['person_pin', 'شخص'], ['contacts', 'جهات اتصال'],
      ['contact_page', 'بطاقة عميل'], ['badge', 'بطاقة موظف'], ['supervisor_account', 'مشرف'], ['manage_accounts', 'حسابات إدارة'],
      ['account_circle', 'حساب'], ['face', 'وجه'], ['diversity_3', 'تنوع فريق'], ['handshake', 'صفقة مصافحة'],
      ['person_check', 'شخص تم'], ['how_to_reg', 'تسجيل'], ['family_restroom', 'عائلة'], ['escalator_warning', 'عميل'],
      ['support_agent', 'دعم كول سنتر'], ['headset_mic', 'كول سنتر سماعة'], ['record_voice_over', 'متحدث'],
    ],
  },
  {
    title: 'المكالمات والتواصل',
    icons: [
      ['call', 'مكالمة اتصال'], ['phone_in_talk', 'مكالمة جارية'], ['phone_callback', 'رد اتصال'], ['phone_forwarded', 'تحويل اتصال'],
      ['call_made', 'مكالمة صادرة'], ['call_received', 'مكالمة واردة'], ['phone_missed', 'فائتة'], ['ring_volume', 'رنين'],
      ['contact_phone', 'هاتف جهة'], ['smartphone', 'موبايل'], ['phone_iphone', 'هاتف'], ['dialpad', 'لوحة أرقام'],
      ['chat', 'محادثة رسائل'], ['forum', 'منتدى نقاش'], ['sms', 'رسالة نصية'], ['mail', 'بريد'], ['send', 'إرسال'],
      ['notifications', 'إشعارات'], ['notifications_active', 'تنبيه متابعة'], ['mark_chat_unread', 'رسالة جديدة'],
      ['question_answer', 'سؤال جواب'], ['chat_bubble', 'فقاعة'], ['voicemail', 'بريد صوتي'], ['graphic_eq', 'تسجيلات صوت'],
      ['mic', 'ميكروفون'], ['headphones', 'سماعة'], ['speaker_phone', 'سماعة خارجية'], ['quick_phrases', 'نصوص جاهزة'],
    ],
  },
  {
    title: 'المواعيد والوقت',
    icons: [
      ['event', 'حجز موعد'], ['event_available', 'متاح حضور'], ['event_busy', 'مشغول'], ['event_note', 'ملاحظة موعد'],
      ['calendar_month', 'تقويم شهر'], ['calendar_today', 'اليوم'], ['date_range', 'فترة'], ['today', 'اليوم'],
      ['schedule', 'جدول وقت'], ['alarm', 'منبه متأخر'], ['alarm_on', 'منبه'], ['timer', 'مؤقت'], ['hourglass_top', 'انتظار'],
      ['history', 'سجل سابق'], ['update', 'تحديث'], ['pending_actions', 'مهام معلقة'], ['more_time', 'وقت إضافي'],
      ['avg_time', 'متوسط وقت'], ['punch_clock', 'حضور وانصراف'], ['work_history', 'سجل العمل'], ['event_repeat', 'تكرار'],
      ['edit_calendar', 'تعديل موعد'], ['free_cancellation', 'إلغاء'], ['book_online', 'حجز أونلاين'],
    ],
  },
  {
    title: 'المهام والمتابعة',
    icons: [
      ['fact_check', 'مراجعة متابعة'], ['checklist', 'قائمة مهام'], ['task_alt', 'مهمة تمت'], ['task', 'مهمة'],
      ['assignment', 'تكليف'], ['assignment_turned_in', 'تم التكليف'], ['assignment_ind', 'تكليف شخص'], ['pending', 'معلق'],
      ['rule', 'قاعدة'], ['playlist_add_check', 'قائمة تم'], ['done_all', 'تم الكل'], ['check_circle', 'تم'],
      ['flaky', 'نتيجة'], ['inventory', 'جرد'], ['inbox', 'وارد'], ['outbox', 'صادر'], ['move_to_inbox', 'استلام'],
      ['priority_high', 'أولوية'], ['low_priority', 'أولوية منخفضة'], ['label', 'حالة تصنيف'],
      ['bookmark_added', 'أضيف'], ['track_changes', 'تتبع'], ['published_with_changes', 'تحديث'], ['swap_horiz', 'تحويل'],
    ],
  },
  {
    title: 'التقارير والأرقام',
    icons: [
      ['monitoring', 'تحليلات مراقبة'], ['analytics', 'تحليلات'], ['insights', 'رؤى'], ['bar_chart', 'رسم أعمدة'],
      ['stacked_bar_chart', 'أعمدة'], ['pie_chart', 'دائرة'], ['donut_large', 'دائرة'], ['show_chart', 'خط بياني'],
      ['trending_up', 'صعود نمو رواج'], ['trending_down', 'هبوط'], ['leaderboard', 'ترتيب'], ['summarize', 'تقرير ملخص'],
      ['assessment', 'تقييم'], ['table_chart', 'جدول'], ['data_usage', 'استخدام'], ['speed', 'سرعة أداء'],
      ['area_chart', 'مساحة'], ['scatter_plot', 'نقاط'], ['emoji_events', 'كأس أفضل'], ['military_tech', 'وسام'],
      ['grade', 'تقدير'], ['target', 'هدف'],
    ],
  },
  {
    title: 'الملفات والبيانات',
    icons: [
      ['database', 'قاعدة بيانات رفع شيتات'], ['upload_file', 'رفع ملف'], ['cloud_upload', 'رفع سحابة'], ['download', 'تنزيل'],
      ['upload', 'رفع'], ['description', 'ملف وصف'], ['article', 'مقال'], ['folder', 'مجلد'], ['folder_shared', 'مجلد مشترك'],
      ['table_view', 'جدول شيت'], ['grid_on', 'شيت'], ['view_list', 'قائمة'], ['list_alt', 'قائمة'], ['receipt_long', 'فاتورة'],
      ['request_quote', 'عرض سعر'], ['contract', 'عقد'], ['note_alt', 'ملاحظة'], ['sticky_note_2', 'ملاحظة لاصقة'],
      ['print', 'طباعة'], ['share', 'مشاركة'], ['link', 'رابط'], ['attach_file', 'مرفق'], ['sync', 'مزامنة'], ['cloud_sync', 'مزامنة سحابة'],
      ['import_export', 'استيراد تصدير'], ['dataset', 'بيانات'], ['storage', 'تخزين'], ['backup', 'نسخ احتياطي'],
    ],
  },
  {
    title: 'التوزيع والإدارة',
    icons: [
      ['hub', 'توزيع ربط'], ['account_tree', 'شجرة'], ['lan', 'شبكة'], ['device_hub', 'مركز'], ['share_location', 'مشاركة موقع'],
      ['balance', 'حمل العمل توازن'], ['tune', 'ضبط خدمات'], ['settings', 'إعدادات'], ['admin_panel_settings', 'صلاحيات'],
      ['shield_person', 'حماية'], ['security', 'أمان'], ['lock', 'قفل'], ['key', 'مفتاح تسليم'], ['policy', 'سياسة'],
      ['gavel', 'قرار'], ['rule_settings', 'قواعد'], ['manage_history', 'إدارة سجل'], ['build', 'أدوات'], ['construction', 'إنشاء'],
      ['shuffle', 'توزيع عشوائي'], ['call_split', 'تقسيم'], ['alt_route', 'مسار'], ['route', 'مسار'], ['filter_alt', 'فلتر'],
    ],
  },
  {
    title: 'المال والمبيعات',
    icons: [
      ['payments', 'مدفوعات حسابات'], ['account_balance_wallet', 'محفظة'], ['account_balance', 'بنك'], ['attach_money', 'دولار'],
      ['currency_exchange', 'صرف'], ['credit_card', 'بطاقة'], ['savings', 'ادخار'], ['price_change', 'تغيير سعر'],
      ['sell', 'بيع تسعير'], ['shopping_cart', 'سلة'], ['shopping_bag', 'حقيبة'], ['storefront', 'متجر صفحات'], ['store', 'متجر'],
      ['loyalty', 'ولاء'], ['redeem', 'هدية مكافأة'], ['card_giftcard', 'هدية'], ['local_offer', 'عرض'], ['percent', 'نسبة خصم'],
      ['receipt', 'إيصال'], ['point_of_sale', 'نقطة بيع'], ['paid', 'مدفوع'], ['money', 'نقود'], ['wallet', 'محفظة'],
    ],
  },
  {
    title: 'التسويق والإعلانات',
    icons: [
      ['ads_click', 'حملات إعلان نقرة'], ['campaign', 'حملة ميديا إعلان'], ['featured_video', 'فيديو'], ['movie', 'فيلم'],
      ['photo_camera', 'كاميرا'], ['image', 'صورة'], ['brush', 'تصميم'], ['palette', 'ألوان'], ['public', 'عام إنترنت'],
      ['language', 'موقع'], ['travel_explore', 'بحث'], ['thumb_up', 'إعجاب'], ['tag', 'وسم'],
      ['ad_units', 'إعلان موبايل'], ['web', 'ويب'], ['mouse', 'نقرة'], ['newspaper', 'أخبار'], ['podcasts', 'بودكاست'], ['live_tv', 'بث'],
    ],
  },
  {
    title: 'طبي وعيادات',
    icons: [
      ['stethoscope', 'طبيب سماعة'], ['medical_services', 'خدمات طبية'], ['local_hospital', 'مستشفى'], ['health_and_safety', 'صحة'],
      ['healing', 'علاج خطة'], ['medication', 'دواء'], ['vaccines', 'لقاح'], ['dentistry', 'أسنان'], ['ecg_heart', 'قلب'],
      ['monitor_heart', 'نبض'], ['clinical_notes', 'ملاحظات طبية'], ['emergency', 'طوارئ'], ['local_pharmacy', 'صيدلية'],
      ['biotech', 'معمل'], ['science', 'علوم'], ['spa', 'سبا تجميل'], ['face_retouching_natural', 'تجميل'], ['visibility', 'عيون عرض'],
      ['accessibility_new', 'جسم'], ['sentiment_satisfied', 'رضا'], ['psychology', 'نفسي'], ['bloodtype', 'دم'],
    ],
  },
  {
    title: 'عقارات وبيوت ومطابخ',
    icons: [
      ['apartment', 'شقة مبنى'], ['domain', 'مبنى'], ['business', 'شركة'], ['villa', 'فيلا'], ['cottage', 'منزل'],
      ['house', 'بيت'], ['real_estate_agent', 'عقارات وكيل'], ['location_city', 'مدينة'], ['map', 'خريطة'], ['location_on', 'موقع'],
      ['kitchen', 'مطبخ'], ['countertops', 'رخام'], ['blender', 'خلاط'], ['microwave', 'ميكروويف'], ['chair', 'كرسي أثاث'],
      ['weekend', 'كنبة'], ['bed', 'سرير'], ['bathtub', 'حمام'], ['door_front', 'باب'], ['window', 'شباك'],
      ['architecture', 'تصميم معماري'], ['square_foot', 'قياس'], ['straighten', 'مسطرة معاينة'], ['handyman', 'فني'],
      ['format_paint', 'دهان'], ['roofing', 'سقف'], ['foundation', 'أساس'],
    ],
  },
  {
    title: 'تعليم وخدمات',
    icons: [
      ['school', 'تعليم مدرسة'], ['menu_book', 'كتاب'], ['local_library', 'مكتبة'], ['cast_for_education', 'تعليم أونلاين'],
      ['quiz', 'اختبار'], ['co_present', 'محاضرة'], ['sports_esports', 'ألعاب'], ['fitness_center', 'جيم'], ['sports_soccer', 'رياضة'],
      ['restaurant', 'مطعم'], ['local_cafe', 'كافيه'], ['directions_car', 'سيارة'], ['local_shipping', 'شحن'], ['flight', 'سفر'],
      ['hotel', 'فندق'], ['pets', 'حيوانات'], ['child_care', 'أطفال'], ['content_cut', 'حلاقة'], ['local_laundry_service', 'مغسلة'],
      ['cleaning_services', 'تنظيف'], ['electrical_services', 'كهرباء'], ['plumbing', 'سباكة'], ['solar_power', 'طاقة شمسية'],
    ],
  },
  {
    title: 'أخرى',
    icons: [
      ['info', 'معلومات'], ['help', 'مساعدة'], ['search', 'بحث'], ['edit', 'تعديل'], ['add_circle', 'إضافة'],
      ['delete', 'حذف'], ['archive', 'أرشيف'], ['block', 'حظر'], ['warning', 'تحذير'], ['error', 'خطأ'], ['report', 'بلاغ'],
      ['bug_report', 'مشكلة'], ['system_update', 'تحديث التطبيق'], ['download_for_offline', 'تنزيل'],
      ['qr_code_2', 'كود'], ['fingerprint', 'بصمة'], ['wifi', 'واي فاي'], ['bluetooth', 'بلوتوث'], ['battery_full', 'بطارية'],
      ['power_settings_new', 'تشغيل'], ['logout', 'خروج'], ['login', 'دخول'], ['open_in_new', 'فتح'], ['circle', 'دائرة'],
    ],
  },
];

/** Every icon once, in browsing order. */
export const ALL_ICONS: [name: string, words: string][] = (() => {
  const seen = new Set<string>();
  const out: [string, string][] = [];
  for (const g of ICON_GROUPS) for (const [n, w] of g.icons) if (!seen.has(n)) { seen.add(n); out.push([n, w]); }
  return out;
})();

/** Icons whose name or Arabic words contain the search text. */
export function searchIcons(q: string): string[] {
  const s = q.trim().toLowerCase();
  if (!s) return ALL_ICONS.map(([n]) => n);
  return ALL_ICONS.filter(([n, w]) => n.includes(s.replace(/\s+/g, '_')) || w.includes(s)).map(([n]) => n);
}
