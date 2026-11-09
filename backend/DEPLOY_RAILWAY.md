# رفع الـ backend على Railway (من GitHub)

الـ backend بيترفع من مستودع GitHub، وبيتوصّل بخدمة MySQL على Railway بالمتغيرات بس. كل push على الفرع بيعمل نشر جديد.

## اللي الكود بيعمله لوحده

| الحاجة | إزاي |
|---|---|
| الاتصال بالداتابيز | بيقرا `DATABASE_URL` (أو `MYSQL_URL` أو `MYSQLHOST`…) - `src/common/config/database.ts` |
| إنشاء الجداول | لما `DB_MIGRATIONS_RUN=true` الـ migrations بتشتغل مع كل تشغيل (اللي اتعمل قبل كده مش بيتعاد) |
| أول مدير للمنصة | من `PLATFORM_ADMIN_EMAIL` و`PLATFORM_ADMIN_PASSWORD`، مرة واحدة بس |
| فحص الصحة | `GET /api/health` بيرجع 200 لو الداتابيز شغالة |
| البورت | بيسمع على `PORT` اللي Railway بيحطه |
| الأمان | في production بيرفض يشتغل لو `JWT_SECRET` أقل من 32 حرف، ومفيش بيانات تجريبية، والـ CORS مفيهوش localhost ولا wildcard |
| الشغل في الخلفية | سحب الشيتات، كتابة حالة الليد في الشيت، ترجيع الليدز للبول آخر اليوم، فحص الاشتراكات |

## المتغيرات (من Variables في خدمة الـ backend)

| المتغير | القيمة |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | `${{MySQL.MYSQL_URL}}` (اسم خدمة الداتابيز عندك) |
| `DB_MIGRATIONS_RUN` | `true` |
| `DB_SYNCHRONIZE` | `false` |
| `SEED_DEMO_DATA` | `false` |
| `TRUST_PROXY` | `1` |
| `JWT_SECRET` | نص عشوائي 48 حرف على الأقل (`openssl rand -hex 32`) |
| `REFRESH_TOKEN_SECRET` | نص عشوائي تاني |
| `FRONTEND_URL` | رابط الواجهة بعد ما تترفع (من غير `/` في الآخر) |
| `PUBLIC_BASE_URL` | رابط الواجهة (بيتبني عليه لينك صفحة العيادة) |
| `API_BASE_URL` | الرابط العام للـ backend (اللينك اللي التليفونات بتحمّل منه التحديث) |
| `PLATFORM_ADMIN_EMAIL` / `PLATFORM_ADMIN_NAME` / `PLATFORM_ADMIN_PASSWORD` | أول مدير للمنصة (12 حرف على الأقل). امسح الباسورد بعد أول دخول |
| `GOOGLE_SHEETS_SA_JSON` | مفتاح الـ Service Account في سطر واحد (لكتابة حالة الليد في الشيت) |
| `RELEASE_DIR` | `/data/releases` (لازم يكون على Volume، شوف تحت) |
| `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` | اختياري: ملخص الذكاء الاصطناعي في تقرير الدكتور |
| `INSTAPAY_LINK` | اختياري: رابط الدفع على InstaPay. لما يتحط، صفحة الدفع بتعرض زرار «افتح InstaPay وحوّل» بياخد العميل على الرابط مباشرة |
| `INSTAPAY_ADDRESS` / `INSTAPAY_ACCOUNT_NAME` / `BILLING_SUPPORT_WHATSAPP` | اختياري: صفحة الدفع (عنوان InstaPay اللي بيتنسخ، واسم الحساب، وواتساب الدعم) |

## الخطوات

1. **GitHub:** ارفع المشروع على المستودع (`git push`).
2. **Railway ← New Project ← Deploy from GitHub repo**، واختار المستودع.
3. **خدمة MySQL:** من نفس المشروع ← New ← Database ← MySQL.
4. **خدمة الـ backend:** من Settings حط **Root Directory** = `/backend`. الـ `railway.json` فيه جوه، وبيبني الـ `Dockerfile` ويفحص `/api/health`.
5. **المتغيرات:** حطها من الجدول فوق.
6. **Volume (مهم):** من خدمة الـ backend ← Settings ← Volumes ← Add، وحط Mount Path = `/data`. من غيره ملف نسخة الأندرويد المنشورة بيضيع مع كل نشر جديد، وتضطر تنشره تاني.
7. **Networking ← Generate Domain**، وبعدين حط الرابط في `API_BASE_URL`.
8. **اتأكد:** `curl https://YOUR-DOMAIN/api/health` لازم يرجع `{"status":"ok","database":"up"}`.
9. **بعد أول دخول للمنصة:** امسح `PLATFORM_ADMIN_PASSWORD` من المتغيرات، وادخل `/platform` واعمل الباقات والأسعار.

## الشيتات

- القراءة بتتم من الشيت اللي "أي حد معاه الرابط يشوف".
- كتابة الحالة في الشيت: اعمل Service Account من Google Cloud، فعّل Sheets API، حط مفتاحه في `GOOGLE_SHEETS_SA_JSON`، وكل شركة تشارك شيتها مع `client_email` بتاعه بصلاحية Editor.

## تشغيل نسخة واحدة بس

سحب الشيتات وترجيع الليدز للبول شغالين جوه الـ backend نفسه. لو شغّلت أكتر من نسخة، خلي الباقي بـ `SHEETS_POLLER=off` و`POOL_RETURN_OFF=1`.

## ملاحظات

- متحطش `DB_HOST` في متغيرات Railway: لو اتحط هيتقدّم على `DATABASE_URL`.
- قاعدة البيانات على Railway فاضية في الأول.

## نقل بيانات الشركة من النسخة القديمة (SQLite → MySQL)

1. على جهازك، من مجلد `backend` (يحتاج Node 22.5+):
   `node tools/export-legacy.js C:\path\to\data.sqlite legacy-export.json`
   (الملف فيه أرقام تليفونات وهاشات باسوردات: ما ترفعوش على GitHub.)
2. اعمل الشركة الأول من لوحة الـ platform admin (علشان الأدوار والاشتراك يتعملوا صح).
3. جرّب بدون حفظ: `npm run legacy:import -- --file legacy-export.json --company <company-id> --owner-email you@x.com --dry-run`
4. لو النتيجة سليمة شيل `--dry-run`. بيتنفذ في transaction واحدة: يا كله يا ولا حاجة، ومش بيقبل شركة فيها leads.
5. للتنفيذ على قاعدة Railway من جهازك: حط `DATABASE_URL` (الـ public URL بتاع MySQL) في نفس الـ PowerShell قبل الأمر.

المناديب بيدخلوا بنفس رقم التليفون والباسورد القديم (بيتحوّل تلقائيًا لأحدث تشفير عند أول دخول).
بتتنقل: المستخدمين والفرق والأطباء والحملات والرفع والـ leads والحجوزات والمكالمات والتذكيرات وسجل المكالمات ورسائل الدكاترة.
لسه (مرحلة 2): الحسابات المالية، متابعة الخطة، بوابة العيادة، شيتات جوجل، الأهداف والحضور.
