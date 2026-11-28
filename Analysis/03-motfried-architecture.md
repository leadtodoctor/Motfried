# 03 — معمارية متفرّد الحالية

> فحص للقراءة فقط للكود عند الـ commit `022fb7a` (2026-11-28). كل ادعاء مرفق بمساره.
> **مهم:** يوجد عمل سابق مستوحى من Salestrail بعنوان **Call Intelligence** في `docs/call-intelligence/` (6 ملفات، commits `227a598` و`022fb7a` بتاريخ اليوم). هذا التقرير يعتبره **خط الأساس** ولا يكرره.

## 1. الصورة العامة

```
web (Next.js)  ──cookie httpOnly──┐
                                  ├──► backend (NestJS + TypeORM) ──► MySQL (Railway)
mobile/motfried (Flutter) ─Bearer─┘          │                └──► Railway Bucket (تسجيلات، روابط موقّعة)
                                             ├──► Google Sheets API (سحب الليدز)
                                             └──► Gmail SMTP (nodemailer) / Stripe
```

| الجزء | الحجم | ملاحظات |
|---|---|---|
| `backend/src` | 46 controller، **298 endpoint**، 36 migration | NestJS، TypeORM (`synchronize:false` في الإنتاج — `app.module.ts:142`) |
| `web/app` | 51 ملف `page.tsx` (مجموعات `(app)` و`(platform)` و`(public)`) | Next.js + Motion |
| `mobile/motfried/lib` | 31 ملف Dart، **5,180 سطر** | Flutter، 7 حزم فقط (`pubspec.yaml`) |
| `mobile/legacy-android` | 50 ملف Kotlin، 14,125 سطر | مرجع التطبيق القديم |

## 2. الخادم (backend)

### 2.1 الطبقات
- `src/modules/` (28): البنية العامة — auth، companies، memberships، rbac، billing/plans/subscriptions/payments، users، **mobile** (واجهة تطبيق الـ Setter).
- `src/features/` (27): منطق المنتج — leads، campaigns، distribution، bookings، followups، lead-statuses، call-log، **call-analytics**، **recordings**، clinic-portal، doctor-report، finance، media، performance، chat، onboarding، usage، app-release، public-form.
- `src/domain/`: الكيانات — `core/` (lead، lead-phone، campaign، doctor، doctor-sheet، lead-status، service، upload…)، `history/` (call-log-entry، call-recording، call-result، booking، booking-event، reminder، claim-attempt، lead-handover)، `finance/`، `performance/`، `clinic-portal/`.
- `src/common/`: guards (jwt، company، permissions، roles، subscription)، tenant، phone، sheet، terms (المصطلحات الديناميكية)، validation، mail.

### 2.2 المصادقة والصلاحيات **[مُتحقَّق]**
- JWT مدته 7 أيام افتراضياً (`modules/auth/auth.module.ts:32`)؛ الويب في cookie `httpOnly` + `sameSite=lax` (`auth.controller.ts:187`)؛ الموبايل Bearer.
- **إبطال الجلسات** عبر `users.token_version`: الخروج أو تغيير كلمة المرور يرفع العدّاد فيبطل كل التوكنات (`auth.service.ts:110`، الاستراتيجية تقارن `payload.tv`).
- الموبايل: هاتف + كلمة مرور فقط (`modules/mobile/mobile-auth.service.ts:48`)؛ الويب: OTP بالبريد + تأكيد البريد + استعادة كلمة المرور بتوكن له `jti` وغرض منفصل.
- RBAC بصلاحيات نصية: `leads.work`، `leads.manage`، `recordings.manage`، `accounts.*`، `billing.*`، `finance.*`، `media.view`…
- عزل المستأجرين: `@TenantApi()` + `tenantScope(user)`؛ الشركة دائماً من التوكن.
- حماية عامة: `helmet()` (`app.setup.ts:22`)، CORS بقائمة سماح (`main.ts:55`)، Throttler عام 100/دقيقة + حدود خاصة لكل endpoint حساس.

### 2.3 واجهة الموبايل `/api/mobile` **[مُتحقَّق — 47 مساراً]**
الدخول/الخروج/كلمة المرور · `my/worklist`، `my/claim`، `my/target`، `my/terms`، `my/entitlement` · `leads` (+activity، history، reopen، whatsapp-sent، written-contact، doctor-messages) · `call-results` · `bookings` (+attendance، reminder-call/message، today) · `reminders` · `my/followups` (+counts) · `my/plan-followups` · `daily-stats` · `call-log/sync|recent|note|untrack` · `device-status` · `recordings/presign|confirm` · `downloads/app-latest.apk|version.json` · `mobile/chat`.

### 2.4 منطق أعمال مميز (غير موجود في Salestrail)
- **تحقق من المكالمة الحقيقية** (`NEEDS_REAL_CALL`): الخادم يرفض نتيجة مكالمة ما لم يظهر في سجل المكالمات المرفوع اتصال حقيقي بالليد، وإلا يطلب "تواصل كتابي" مع ملاحظة (`lead_work_screen.dart:146-160`).
- توزيع الليدز وحجزها (claim)، سياسة اتصال لكل شركة (مصادر احتياطية، ساعات عمل، عدد محاولات، الحالة النهائية)، أهداف يومية ومكافآت، حجوزات وحضور، بوابة عيادة وروابط نتائج حملات، مصطلحات ديناميكية لكل مجال.

## 3. الويب (web)
صفحات التشغيل: leads، campaigns (+wizard)، doctors، bookings، attendance، reminders، overdue، plan-start، distribution، workload، worksheet، reps، **calls**، **call-analytics** (KPIs، heatmap، ترتيب الـ Setters، صحة الأجهزة، مقارنة الفترات)، **recordings**، finance، media، doctor-report، clinic-pages، templates، upload، settings (company، call-policy، lead-statuses، roles)، billing. لوحة المنصة: companies، plans، payments، recordings، app-release، support. عامة: login، register، verify-email، forgot/reset-password، campaign/clinic/dr بالـ slug، privacy.

## 4. تطبيق الـ Setter (Flutter)

### 4.1 الشاشات **[مُتحقَّق]**
`login` ← `work_line` (اختيار الشريحة) ← `shell` (nav_bar): `home`، `leads`، `lead_work` (العمل على ليد + نتيجة المكالمة)، `booking`، `followups`، `daily_report`، `call_history` («سجل مكالماتي»)، `chat`، `subscription`.

### 4.2 الخدمات الأساسية (`lib/core/`)
| الملف | الدور |
|---|---|
| `api.dart` | HTTP + Bearer؛ عنوان الخادم من `--dart-define=API_BASE` (افتراضي HTTPS على Railway)؛ معالجة 401/402/403 للاشتراك |
| `session.dart` | **التوكن في `SharedPreferences`** (نص غير مشفّر) |
| `device_calls.dart` | قراءة سجل المكالمات (`call_log`) ورفع **آخر يومين** إلى `/call-log/sync` |
| `call_privacy.dart` | المكالمات الخاصة (آخر 9 أرقام محلياً) |
| `recording_matcher.dart` / `recording_queue.dart` / `recording_uploader.dart` + `RecordingFinder.kt` | إيجاد ملف تسجيل مسجّل الهاتف عبر MediaStore، مطابقته بدرجة ثقة، طابور رفع دائم بإعادة محاولة |
| `device_status.dart` | تقرير صحة الجهاز كل 10 دقائق كحد أقصى |
| `terms.dart` | المصطلحات الديناميكية من الخادم |

### 4.3 متى تعمل المزامنة **[مُتحقَّق]**
`DeviceCalls.sync()` و`RecordingUploader.run()` تُستدعى **فقط عند فتح الشاشة الرئيسية أو قبل إرسال نتيجة** (`home_screen.dart:77,123`، `lead_work_screen.dart:_post`). **لا توجد أي مهمة خلفية** (لا WorkManager، لا خدمة أمامية، لا BroadcastReceiver).

### 4.4 Android
- الصلاحيات: `INTERNET`، `CALL_PHONE`، `READ_PHONE_STATE`، `READ_CALL_LOG`، `READ_MEDIA_AUDIO`، `READ_EXTERNAL_STORAGE`(≤32)، `POST_NOTIFICATIONS` (مطلوبة لكن **لا يوجد كود إشعارات**).
- `minSdk 26`، `applicationId com.motfried.sales`.
- **نسخة الإصدار موقّعة بمفتاح debug** (`android/app/build.gradle.kts:38`، وما زال تعليق TODO موجوداً).
- CI: `.github/workflows/mobile-apk.yml` يبني APK لـ arm+arm64 مع `--obfuscate` و`--split-debug-info` و`useLegacyPackaging` (ضغط المكتبات).

### 4.5 ما كان في التطبيق القديم ولم يُنقل [مُتحقَّق بالمقارنة مع `mobile/legacy-android`]
| في Kotlin القديم | في Flutter |
|---|---|
| `AutoDialerScreen` + `DialQueue` (اتصال متتابع تلقائي) | ❌ |
| `RingTimeTracker` + `CallStateMonitor` (زمن الرنين أثناء المكالمة) | ❌ |
| `ReminderScheduler` / `ReminderReceiver` / `ReminderDigestReceiver` (إشعارات مواعيد المتابعة وملخص يومي) | ❌ |
| `NewLeadsScheduler` / `NewLeadsReceiver` (تنبيه بوصول ليدز جديدة) | ❌ |
| `BootRestoreReceiver` (`RECEIVE_BOOT_COMPLETED`) | ❌ |
| `AppUpdater` + `UpdateDialog` (تحديث داخل التطبيق) | ⚠️ الخادم يوفّر `version.json` و`app-latest.apk` لكن **لا يوجد كود في Flutter يستخدمهما** |
| `PendingOutcome` (منع ترك الليد دون نتيجة بعد الاتصال) | ❌ لا يوجد `PopScope` في `lead_work_screen.dart` |

## 5. قاعدة البيانات
36 migration إضافية بأسلوب آمن (آخرها `1795800000000-DeviceStatus` و`1795900000000-CallNotes`). جداول محورية: `leads`، `lead_phones`، `campaigns`، `doctors`، `lead_statuses`، `call_results`، `call_log_entries` (فريدة على `device_call_id` لكل مستخدم)، `call_recordings`، `bookings`، `booking_events`، `reminders`، `device_status`، `companies`، `company_memberships`، `users`، `subscriptions`/`plans`.

## 6. الاختبارات والتشغيل
- Jest للخادم (منها `guards.spec.ts`، `jwt-auth.guard.spec.ts`، `auth.service.spec.ts`، `test:tenant`)، Vitest للويب، `flutter test` في CI.
- **لم أشغّل أي اختبار** (لا Flutter ولا node_modules صالحة للبيئة، ولا شبكة).
