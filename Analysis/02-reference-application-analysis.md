# 02 — تحليل التطبيق المرجعي Salestrail

> المصدر: `Downloads\Salestrail-APK\split-input\base.apk` (الحزمة الأصلية، SHA-256 يبدأ بـ `54d14ac087aa`) + `split_config.arm64_v8a.apk`.
> المنهج: تحليل ثابت فقط بسكربتات بايثون مكتوبة لهذا الغرض (محلل AXML للـ Manifest، قارئ جداول DEX، قارئ جدول نصوص Hermes v96). **لم يُشغَّل التطبيق ولم يُتصل بخوادمه، ولم تُفكَّك أجسام الدوال.**
> **[مُتحقَّق]** = موجود حرفياً في الملف · **[استنتاج]** = مستنتج من أسماء/نصوص · **[غير معروف]** = يحتاج تفكيك كود أو تشغيل.
> كل المفاتيح والرموز (Sentry DSN وغيرها) **محجوبة عمداً** ولم تُستخدم.

## 1. الهوية والبنية

| البند | القيمة |
|---|---|
| الحزمة | `com.liid.react.android` — الإصدار 1.15.1 (versionCode 325) **[مُتحقَّق]** |
| SDK | minSdk 24 (Android 7) · targetSdk 36 (Android 16) **[مُتحقَّق]** |
| التوزيع | Google Play (split APK، `STAMP_TYPE_DISTRIBUTION_APK`) **[مُتحقَّق]** |
| الإطار | React Native + Hermes (bytecode v96، 30,530 دالة، 44,148 نص) **[مُتحقَّق]** |
| الكود الأصلي (Native) | ~324 كلاس خاص بالتطبيق تحت `com/liid/react/android` من أصل 33,584 كلاس (الباقي مكتبات) **[مُتحقَّق]** |
| الخوادم | `api.liid.com`، `standalone-api.salestrail.io`، `callanalytics.salestrail.io` (+ نسخ dev) **[مُتحقَّق]** |

### نمطان للتشغيل [استنتاج قوي]
الكود مقسوم إلى مسارين متوازيين بالكامل (`*` و`standalone/*`):
1. **نمط CRM-Integrated** (الأقدم): مرتبط بـ Salesforce — شاشات `SalesforceLoginScreen`، "Opportunity Contacts"، "Enter notes, that will be uploaded to CRM".
2. **نمط Standalone** (الحالي): حساب Salestrail مستقل مع لوحة ويب "Call Analytics" — شاشات `Standalone*` وخادم `standalone-api`.

الدرس المعماري: التطبيق **أداة تتبع مكالمات** تغذّي CRM/لوحة تحليلات، وليس CRM كاملاً على الجوال.

## 2. الشاشات والتنقل [مُتحقَّق — أسماء من جدول Hermes]

- **الجذر:** `RootNavigator` ← `UnloggedStack` / `LoggedStack` / `OnboardStack` / `StandaloneStack`.
- **التبويبات (Standalone):** `StandaloneTabs` — لوحة (`StandaloneDashboardScreen`)، يوم (`StandaloneDayScreen`)، اتصال (`StandaloneDialScreen`)، بحث (`StandaloneSearchScreen`/`StandaloneCrmSearchScreen`)، إعدادات/ملف شخصي.
- **المكالمات:** `StandaloneTrackedScreen` / `StandaloneUntrackedScreen` / `StandaloneAddTrackedScreen` (مكالمات محسوبة كعمل وغير محسوبة، وإضافة مكالمة يدوياً).
- **بعد المكالمة:** `StandaloneCallNotesScreen`، `StandaloneCallCrmCustomScreen` (حقول CRM مخصصة)، `StandaloneCallRecordingScreen` (تشغيل التسجيل).
- **الدخول:** `StandaloneLoginScreen`، `StandaloneLoginSignupScreen`، `StandaloneVerificationScreen` (OTP)، `StandaloneExtensionLoginScreen` (ربط امتداد المتصفح بمسح QR)، `ProviderLoginScreen` (Google/Office).
- **التهيئة:** `OnboardScreen`، `StandalonePermissionScreen`، `WelcomeScreen`، `LicenseScreen`.
- **أخرى (نمط CRM):** `TasksScreen`، `MeetingScreen`، `CalendarSettings`، `FormScreen`، `CameraScreen` (كروت الأعمال)، `ListsScreen`، `CustomerScreen`/`CompanyScreen`/`ProductScreen`.

## 3. القدرات الوظيفية

### 3.1 الدخول والحسابات [مُتحقَّق من المسارات والنصوص]
- إرسال OTP: `/auth/otp/send`، فحص البريد عند التسجيل: `/user/register/emailcheck`.
- دخول Google / Office 365: `/login/google`، `/login/office`، واكتشاف SSO: `/auth/sso/discover`.
- **ربط جهاز بامتداد متصفح عبر QR** مع رمز تأكيد مطابق ("Check that this code matches the one shown in the extension"): `/auth/device/approve`.
- تسجيل بيانات الجهاز: `/user/deviceInfo`، `/user/details/device`؛ أخطاء `device/invalid-device` و`device/no-device` ← **[استنتاج]** ربط الحساب بجهاز واحد.
- ترخيص المؤسسة: `/user/details/organizationLicenseDetails` + "validating license" عند عودة الشبكة.

### 3.2 تتبع المكالمات (جوهر المنتج) [مُتحقَّق من الكلاسات والـ Manifest]
| المكون | الدور |
|---|---|
| `CallStateReceiver` / `StandaloneCallStateReceiver` | مستقبل `PHONE_STATE` و`NEW_OUTGOING_CALL` لالتقاط بداية/نهاية كل مكالمة |
| `CallForegroundService` / `StandaloneCallForegroundService` | خدمة أمامية (نوع `dataSync`) تعمل أثناء المكالمة |
| `CallObserver` / `StandaloneCallObserver` | **[استنتاج]** مراقبة سجل المكالمات (`READ_CALL_LOG`) |
| `worker/CallLogWorker`، `CallLogDeltaWorker` | WorkManager لمزامنة **الفرق** في سجل المكالمات منذ آخر مزامنة |
| "Backsync" / "How many latest calls should we sync?" | **مزامنة رجعية** لعدد يختاره المستخدم من المكالمات القديمة الفائتة |
| "Track SIM Cards" / "SIM Account" | اختيار أي شريحة تُتتبَّع في الهواتف ثنائية الشريحة |
| "Work Days & Hours" + `StandaloneOfficeHoursTask` + `/call/settings/officehours` | **تصنيف تلقائي للمكالمات إلى عمل/خاص حسب أيام وساعات العمل** |
| Tracked / Untracked + "mark it as tracked" | المستخدم يعدّل التصنيف يدوياً لكل رقم |
| `/call/insert/manual` | إضافة مكالمة يدوياً |
| `CallRequestActivity` + `CALL_PHONE` | الاتصال من داخل التطبيق ("Salestrail Dialer") |

### 3.3 مكالمات واتساب [مُتحقَّق]
`socialmedia/CustomNotificationListenerService` (صلاحية `BIND_NOTIFICATION_LISTENER_SERVICE`) + `WhatsAppCallWorker` + `GetWhatsAppContactPhone`: يقرأ إشعارات واتساب/واتساب بيزنس لاكتشاف المكالمات وتسجيلها كنشاط. خيارات: "Track WhatsApp" / "Track WhatsApp Business".

### 3.4 تسجيل المكالمات [مُتحقَّق من الكلاسات؛ آلية التسجيل نفسها غير معروفة]
- `standalone/recording/CallAudioRecorder`، `CallMediaRecorder`، `CallAccessibilityService`، `CallRecordFix`، `CallRecordLibLoader`.
- رفع التسجيلات بـ `StandaloneCallRecordUploadWorker` إلى **Azure Storage** (`AzureStorageManager`، مكتبة `com/microsoft/azure`).
- بديل: **"Salestrail Recorder"** تطبيق منفصل يُثبت يدوياً (`call-recording-apk`) + "Recording Directory" لالتقاط ملفات مسجّل الهاتف نفسه — **نفس الحل الذي اختاره متفرّد** (رفع ملف مسجل الهاتف).
- تنبيه قانوني صريح عن موافقة الطرف الآخر ومسؤولية المستخدم.
- **[ملاحظة]** `CallAccessibilityService` موجود ككلاس لكنه **غير معلن** في Manifest هذه النسخة ← على الأرجح معطّل في نسخة Play (سياسات Google تمنع تسجيل المكالمات عبر Accessibility).

### 3.5 Caller ID [مُتحقَّق]
`CallerIdService` + `CallerIdWorker` + `StandaloneFetchCallerIdsTask` + صلاحية `SYSTEM_ALERT_WINDOW`: **نافذة طافية أثناء المكالمة الواردة** تعرض بيانات العميل من الـ CRM.

### 3.6 الملاحظات والمتابعة والمهام [مُتحقَّق من النصوص]
- ملاحظات بعد المكالمة تُرفع للـ CRM (`/integration/calls/updateDescription/`).
- حقول CRM مخصصة لكل مكالمة (`findCrmCustoms` / `updateCrmCustoms`).
- مهام: إكمال/حذف/تأجيل (`/actions/postpone`، `/v3/tasks/`، "Follow Up").
- إدخال صوتي (Speech-to-Text مع اختيار اللغة) **[استنتاج]** لكتابة الملاحظات بالصوت.

### 3.7 الإحصائيات [مُتحقَّق من النصوص]
تصنيف رباعي: **Inbound Answered / Inbound Unanswered / Outbound Answered / Outbound Unanswered** + "Total Duration" + "Activities Logged Today". التحليلات الكاملة في لوحة الويب، لا في الجوال.

### 3.8 الإشعارات [مُتحقَّق]
Firebase Cloud Messaging (`CustomFirebaseMessageReceiver`، `/messaging/token`)، قنوات إشعارات مخصصة (`NotificationChannels`)، إشعار دائم للخدمة الأمامية.

### 3.9 موثوقية العمل في الخلفية [مُتحقَّق — نقطة قوة رئيسية]
- `BatteryOptimizationModule` + `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`: رسالة "can't track your calls in the background because battery optimization is ON. Tap here".
- `call/AutoStartUtil`: فتح شاشة Auto-start الخاصة بكل مُصنّع (Xiaomi/Redmi وغيرها — قائمة موديلات Redmi موجودة في النصوص).
- `RECEIVE_BOOT_COMPLETED` لإعادة التشغيل بعد إقلاع الهاتف.
- **التطبيق يُبلغ الخادم بحالة الصلاحيات**: `/user/permissions/background`، `/battery`، `/permissions`، `/recorderStatus` ← المدير يرى أي مندوب جهازه لا يتتبع بشكل صحيح.
- رابط مساعدة لكل مشكلة ("calls-not-logged… causes and solutions").

### 3.10 المزامنة
- `NetworkReceiver` + `NetworkUtil` + "Cannot make network requests in offline mode" + redux-persist ← **[استنتاج]** حالة محلية مستمرة + انتظار عودة الشبكة.
- WorkManager للمهام المؤجلة (رفع التسجيلات، مزامنة السجل).
- `/phone/calls/unprocessed` ← قائمة مكالمات تنتظر المعالجة/التصنيف.

### 3.11 تكاملات
Salesforce، تقويم وبريد Google وOffice 365 (`/calendar/google/*`، `/office/sync`)، امتداد متصفح، Twilio (`TwilioScreen`)، Facebook SDK، AppsFlyer.

### 3.12 كروت الأعمال ومسح QR [مُتحقَّق]
`camcard/*` + `libBCREngine.so` + `/forms/insert/bcr`: تصوير كارت أعمال ← استخراج البيانات ← إنشاء جهة اتصال. (غير ذي صلة مباشرة بمتفرّد.)

## 4. الصلاحيات المعلنة (25) [مُتحقَّق]
اتصالات: `READ_PHONE_STATE`، `READ_CALL_LOG`، `CALL_PHONE`، `READ_CONTACTS` · تسجيل: `RECORD_AUDIO`، `READ_MEDIA_AUDIO`، `READ/WRITE_EXTERNAL_STORAGE` · خلفية: `FOREGROUND_SERVICE`(+`DATA_SYNC`، `MEDIA_PLAYBACK`)، `WAKE_LOCK`، `RECEIVE_BOOT_COMPLETED`، `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` · واجهة: `SYSTEM_ALERT_WINDOW`، `POST_NOTIFICATIONS`، `CAMERA` · شبكة وإعلانات: `INTERNET`، `ACCESS_NETWORK_STATE`، `ACCESS_WIFI_STATE`، `ACCESS_ADSERVICES_AD_ID`، `ACCESS_ADSERVICES_ATTRIBUTION`، Install Referrer.

## 5. ملاحظات أمنية وخصوصية على Salestrail (للتعلّم منها، لا لاستغلالها)
- **جمع بيانات إعلانية مفعّل افتراضياً**: Google Analytics مع AD_ID والتخصيص الإعلاني + Facebook SDK + AppsFlyer — غير مبرر لأداة B2B ويضيف حجماً ومخاطر خصوصية. **لا يُنصح بتقليده.**
- `StandaloneSalestrailRecorderSettingsService` مُصدَّر (`exported=true`) **بلا صلاحية حماية** **[مُتحقَّق]** — أي تطبيق آخر على الهاتف يستطيع استدعاءه **[استنتاج]**. درس: أي مكون مُصدَّر في متفرّد يجب حمايته بصلاحية `signature`.
- `allowBackup=true` **[مُتحقَّق]** — بيانات التطبيق قد تُنسخ احتياطياً. درس: متفرّد يجب أن يعطّله أو يستثني التوكنات.
- أربع مستقبلات `PHONE_STATE` مكررة (عادي + standalone × call + callerId) — تعقيد ناتج عن دعم نمطين معاً.

## 6. حجم التطبيق
base 29.7 MB + مكتبات arm64 25.8 MB ≈ **55 MB** لمعمارية واحدة. أكبر المكونات: `libBCREngine` (6 MB)، `libreactnative` (6.3 MB)، `libbarhopper` (4.9 MB)، bundle JS (5.3 MB). ← تطبيق متفرّد (16 MB لثلاث معماريات) أخف أصلاً؛ هدف 2 MB القديم يحتاج split-per-abi (انظر 05).

## 7. ما لم يُتحقق منه (يحتاج JADX / hermes-dec أو تشغيل)
- منطق ربط المكالمة بالعميل (مطابقة الأرقام وتنسيقها).
- صيغة بيانات المكالمة المرسلة للخادم ومتى تُرسل بالضبط.
- طريقة التسجيل الفعلية على أجهزة Android 10+.
- سلوك العمل دون اتصال بالتفصيل وسياسة إعادة المحاولة.
- شكل الشاشات الفعلي (لا لقطات شاشة — التحليل ثابت).
