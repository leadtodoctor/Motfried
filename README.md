# متفرّد (Motfried)

نظام CRM للمبيعات وإدارة الليدز، مبني كـ SaaS متعدد الشركات (multi-tenant). الشركة بتسجّل، وكل شركة ليها بياناتها وفرقها وباقتها بشكل منفصل. النظام بيخدم ثلاث واجهات:

- **الويب** للمدير والمالك ومدير المنصة.
- **تطبيق الموبايل (Flutter)** لفريق الكول سنتر.
- **الـ API** اللي بيخدم الاتنين.

الدليل ده مختصر للمطوّرين. تفاصيل الصلاحيات لكل دور موجودة في مستند "سيناريوهات الأدوار".

## هيكل المشروع

| المسار | المحتوى |
|---|---|
| `backend/` | NestJS + TypeORM + MySQL. الـ API والـ migrations والـ CLI |
| `web/` | Next.js 14 (App Router). لوحة الويب |
| `mobile/motfried/` | تطبيق Flutter لفريق المبيعات |
| `mobile/legacy-android/` | التطبيق القديم (Kotlin) للمرجعية فقط |
| `mobile/docs/` | تحليل التطبيق القديم |
| `backend/tools/export-legacy.js` | تصدير بيانات SQLite القديمة (للقراءة فقط) |
| `Sqlite-Backup/` | نسخ بيانات قديمة. **مش متتبعة في git** |
| `.github/workflows/` | `ci.yml` للتست والبناء، و`mobile-apk.yml` لبناء ملف الأندرويد |

## المتطلبات

- Node.js 20
- MySQL 8 (محلي عبر Docker أو خدمة على Railway)
- Flutter 3.47.9 (للموبايل فقط)
- Java 17 (لبناء الأندرويد)

## التشغيل المحلي

1. الداتابيز والـ backend والويب بالـ Docker:

   ```bash
   docker compose up -d --build
   ```

   الـ backend بيقرأ `backend/.env`. الـ schema بتتبني من الـ migrations، و`DB_SYNCHRONIZE` لازم يفضل `false`.

2. أو يدوي:

   ```bash
   cd backend && npm ci && npm run start:dev
   cd web && npm ci && npm run dev    # http://localhost:3002
   ```

   انسخ `web/.env.example` إلى `web/.env.local` وعدّل `NEXT_PUBLIC_API_URL` لو محتاج.

3. الموبايل:

   ```bash
   cd mobile/motfried
   flutter pub get
   flutter run --dart-define=API_BASE=http://10.0.2.2:3000/api/mobile
   ```

   الـ `API_BASE` بيتحدد وقت البناء. الافتراضي موجّه للإنتاج.

## متغيرات البيئة المهمة (backend)

| المتغير | الغرض |
|---|---|
| `DATABASE_URL` | رابط MySQL (أو `MYSQL_URL` / `MYSQLHOST`...) |
| `DB_MIGRATIONS_RUN` | `true` لتشغيل الـ migrations مع كل تشغيل |
| `DB_SYNCHRONIZE` | يفضل `false` دايمًا |
| `JWT_SECRET` / `REFRESH_TOKEN_SECRET` | 32 حرف على الأقل. الإنتاج بيرفض التشغيل لو أقصر |
| `FRONTEND_URL` / `PUBLIC_BASE_URL` | رابط الويب |
| `API_BASE_URL` | الرابط العام للـ backend |
| `PLATFORM_ADMIN_EMAIL` / `PLATFORM_ADMIN_NAME` / `PLATFORM_ADMIN_PASSWORD` | أول مدير للمنصة، مرة واحدة. امسح الباسورد بعد أول دخول |
| `GOOGLE_SHEETS_SA_JSON` | مفتاح Service Account لكتابة حالة الليد في الشيت |
| `RELEASE_DIR` | مكان ملف الأندرويد المنشور (لازم Volume في Railway) |
| `SHEETS_POLLER` / `POOL_RETURN_OFF` | اقفلهم (`off` / `1`) لو فيه أكتر من نسخة شغالة |

القائمة الكاملة في `backend/DEPLOY_RAILWAY.md` وفي `backend/.env.example`.

## الاختبارات والبناء

```bash
# backend
cd backend
npm test                 # unit tests (jest)
npm run test:tenant      # اختبارات عزل الشركات
npm run build

# web
cd web
npm run typecheck
npm test                 # vitest
npm run build

# mobile
cd mobile/motfried
flutter analyze
flutter test
flutter build apk --release
```

## النشر

- **Backend:** Railway من GitHub، Root Directory = `/backend`، مع خدمة MySQL في نفس المشروع. التفاصيل والخطوات في `backend/DEPLOY_RAILWAY.md`. الـ Volume على `/data` مهم لملف الأندرويد.
- **Web:** خدمة منفصلة على Railway من `web/`.
- **Mobile:** workflow `mobile-apk.yml` بيبني الـ APK عند الـ push على `mobile/motfried/**`، والملف بيطلع كـ artifact اسمه `motfried-apk`.

## الاشتراكات والصلاحيات

- الصلاحيات مبنية على مفاتيح (permissions) مش على أسماء الأدوار. فيه 21 صلاحية، وأدوار النظام الأربعة (owner, admin, team_lead, sales) متعرّفة في الكود.
- حالات الاشتراك: `trial`, `active`, `past_due`, `payment_pending`, `payment_failed`, `expired`, `cancelled`, `suspended`, `none`. مع انتهاء أو إلغاء أو فشل الدفع، المالك بيبقى في وضع قراءة فقط.
- الاشتراك النشط بدون تاريخ انتهاء = اشتراك دائم (زي شركة Lead to Doctor التأسيسية).

## استيراد البيانات القديمة

1. `npm run legacy:export` يصدّر من SQLite إلى JSON (قراءة فقط).
2. `npm run legacy:founding` ينشئ الشركة التأسيسية باشتراك دائم.
3. `npm run legacy:import` للاستيراد. شغّل الـ dry-run الأول، وبعدين الحقيقي، في شركة فاضية.

ملف الـ JSON ده بيحتوي بيانات حقيقية. امسحه بعد الاستيراد، ومتتعملوش commit.

## الأمان

- ملفات `.env` والنسخ القديمة و`legacy-export.json` و`_to_delete/` كلها في `.gitignore`. ماتحطش أي أسرار في الكود.
- الإنتاج بيرفض بيانات تجريبية (`SEED_DEMO_DATA=false`) وبيقفل CORS على localhost.
- الباسوردات في الداتابيز بتتعمل hash بـ bcrypt. تسجيل دخول الموبايل بيعمل rehash تلقائي للباسوردات القديمة.

## الحالة الحالية

- الـ backend والويب والاستيراد والاشتراكات مكتملين.
- الموبايل فيه شاشات الكول سنتر الأساسية (الليدز، العمل على الليد، الحجوزات، المتابعات، التقرير اليومي). لسه مش متنفذ: المكالمة التلقائية، وتبويب المكالمات.
- الصفحات القديمة في الويب لسه بتتحول لتصميم Stitch.
