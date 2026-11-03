# رفع الـ backend على Railway (من غير GitHub)

الـ backend بيترفع من الجهاز مباشرة بـ `railway up`، ومعاه خدمة MySQL على Railway. الخطوات دي اتجرّبت بمحاكاة كاملة على الجهاز: قاعدة فاضية، `DATABASE_URL` بس، وضع production، وmigrations بتشتغل لوحدها.

## اللي الكود بيعمله لوحده

| الحاجة | إزاي |
|---|---|
| الاتصال بالداتابيز | بيقرا `DATABASE_URL` (أو `MYSQL_URL` أو `MYSQLHOST`…) — `src/common/config/database.ts` |
| إنشاء الجداول | لما `DB_MIGRATIONS_RUN=true`، الـ migrations بتشتغل مع كل تشغيل (اللي اتعمل قبل كده مش بيتعاد) |
| أول مدير للمنصة | من `PLATFORM_ADMIN_EMAIL` و`PLATFORM_ADMIN_PASSWORD`، مرة واحدة بس — `src/seed/platform-admin.bootstrap.ts` |
| فحص الصحة | `GET /api/health` بيرجع 200 لو الداتابيز شغالة، و503 لو لأ |
| البورت | بيسمع على `PORT` اللي Railway بيحطه |
| الأمان | في production بيرفض يشتغل لو `JWT_SECRET` أقل من 32 حرف، والـ demo مش بيتعمل أبدًا، والـ cookies بتبقى `Secure` |
| الملفات اللي بتترفع | `.railwayignore` بيمنع رفع `.env` و`node_modules` و`dist` |

## الخطوات (مرة واحدة)

كل الأوامر من فولدر الـ backend:

```bash
cd "/home/mossad/Desktop/saas monfared/saas-crm/backend"
```

### 1. تسطيب الـ CLI وتسجيل الدخول

```bash
npm i -g @railway/cli
```

```bash
railway login
```

### 2. مشروع جديد

```bash
railway init
```

### 3. خدمة MySQL

```bash
railway add --database mysql
```

بعدها افتح المشروع على railway.com واتأكد إن اسم الخدمة `MySQL` (الاسم بيدخل في الخطوة 5).

### 4. خدمة الـ backend (فاضية لحد ما ترفع عليها)

```bash
railway add --service backend
```

### 5. المتغيرات

الـ `${{MySQL.MYSQL_URL}}` لازم تفضل بين علامتين `'...'` عشان الـ shell ما يفسرهاش. Railway بيحط مكانها رابط الداتابيز الحقيقي (على الشبكة الداخلية).

```bash
railway variable set -s backend NODE_ENV=production 'DATABASE_URL=${{MySQL.MYSQL_URL}}' DB_MIGRATIONS_RUN=true DB_SYNCHRONIZE=false SEED_DEMO_DATA=false TRUST_PROXY=1 TRIAL_DAYS=14 --skip-deploys
```

الـ `JWT_SECRET` بيتولّد عشوائي ومش بيظهر على الشاشة:

```bash
openssl rand -hex 32 | railway variable set -s backend JWT_SECRET --stdin --skip-deploys
```

أول مدير للمنصة (حط إيميلك):

```bash
railway variable set -s backend PLATFORM_ADMIN_EMAIL=you@yourcompany.com PLATFORM_ADMIN_NAME="Platform Admin" --skip-deploys
```

الباسورد: اكتبه بعد الأمر ده (12 حرف على الأقل)، واضغط Enter وبعدين Ctrl+D:

```bash
railway variable set -s backend PLATFORM_ADMIN_PASSWORD --stdin --skip-deploys
```

اختياري (صفحة الدفع): `INSTAPAY_ADDRESS` و`INSTAPAY_ACCOUNT_NAME` و`BILLING_SUPPORT_WHATSAPP`. ولما الواجهة تترفع بعدين: `FRONTEND_URL`.

### 6. الرفع

```bash
railway up . --path-as-root --service backend
```

الأمر ده بيرفع فولدر الـ backend لوحده، وRailway بيبني الـ `Dockerfile` اللي فيه. لو البناء فشل وقال إنه مش لاقي `Dockerfile`: من صفحة خدمة الـ backend على railway.com، حط **Root Directory** = `/backend` وارفع تاني.

### 7. فحص الصحة ورابط عام

من صفحة خدمة الـ backend ← **Settings**:

- **Healthcheck Path** = `/api/health`. كده أي نسخة جديدة مش هتتحط مكان القديمة غير لما تتصل بالداتابيز فعلًا.
- **Networking ← Generate Domain**، أو من الـ CLI:

```bash
railway domain --service backend
```

### 8. اتأكد

```bash
curl https://YOUR-DOMAIN/api/health
```

لازم يرجع `{"status":"ok","database":"up"}`. وفي اللوجز هتلاقي `Platform administrator created for …`.

```bash
railway logs --service backend
```

### 9. بعد أول تسجيل دخول ناجح

امسح باسورد المدير من المتغيرات. الحساب بيفضل زي ما هو، والكود مش بيغيّره أبدًا:

```bash
railway variable delete -s backend PLATFORM_ADMIN_PASSWORD
```

بعد كده ادخل `/platform` واعمل الباقات والأسعار. التجربة المجانية في `/register` محتاجة باقة شهرية مفعّلة.

## كل تحديث بعد كده

```bash
cd "/home/mossad/Desktop/saas monfared/saas-crm/backend" && railway up . --path-as-root --service backend
```

أي migration جديدة بتشتغل لوحدها مع التشغيل.

## ملاحظات

- الـ backend لوحده يكفي للـ API ولتطبيق الموبايل. الواجهة (`web/`) خدمة تانية بتترفع بعدين، وبتاخد `API_URL` = رابط الـ backend.
- متحطش `DB_HOST` في متغيرات Railway: لو اتحط هيتقدّم على `DATABASE_URL`.
- قاعدة البيانات على Railway فاضية في الأول، ومفيش بيانات تجريبية في production.
