# مفتاح توقيع تطبيق الـ Setter — خطوات تنفّذها مرة واحدة

الكود جاهز: `android/app/build.gradle.kts` و`.github/workflows/mobile-apk.yml` يقرآن المفتاح من GitHub Secrets.
إلى أن تضيف الأسرار يستمر البناء موقّعاً بمفتاح debug مع تحذير في GitHub Actions.

> ⚠️ **احتفظ بملف المفتاح وكلمة مروره في مكان آمن خارج المستودع** (مدير كلمات مرور + نسخة احتياطية).
> لو ضاع المفتاح فلن تُثبَّت أي نسخة جديدة فوق القديمة، وسيضطر كل Setter لإلغاء التثبيت.
> لا ترسل المفتاح ولا كلمة المرور في أي محادثة.

## 1) إنشاء المفتاح (PowerShell، يحتاج Java 17 — `winget install EclipseAdoptium.Temurin.17.JDK`)
```powershell
mkdir $env:USERPROFILE\motfried-keys
keytool -genkeypair -v -keystore "$env:USERPROFILE\motfried-keys\motfried-release.jks" `
  -alias motfried -keyalg RSA -keysize 4096 -validity 10000 `
  -dname "CN=Motfried, O=Motfried, C=EG"
```
سيطلب كلمة مرور. استخدم كلمة قوية واحفظها.

## 2) إضافة الأسرار إلى GitHub (يحتاج `gh` مسجّل الدخول: `winget install GitHub.cli` ثم `gh auth login`)
من داخل مجلد المشروع:
```powershell
cd C:\Users\Developer\Desktop\saas\Motfried
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\motfried-keys\motfried-release.jks")) | gh secret set MOTFRIED_KEYSTORE_BASE64
gh secret set MOTFRIED_KEYSTORE_PASSWORD   # يطلب القيمة: كلمة مرور المفتاح
gh secret set MOTFRIED_KEY_PASSWORD        # نفس كلمة المرور (keytool يستخدم واحدة للاثنين افتراضياً)
"motfried" | gh secret set MOTFRIED_KEY_ALIAS
```
(أو من الموقع: Settings → Secrets and variables → Actions → New repository secret، بنفس الأسماء الأربعة.)

## 3) بعد أول بناء موقّع
- في سجل GitHub Actions يختفي التحذير `signed with a throwaway debug key`.
- **مرة واحدة فقط:** كل Setter يلغي تثبيت النسخة الحالية ثم يثبّت الجديدة، لأن التوقيع تغيّر. بعدها تُثبَّت كل نسخة فوق السابقة عادي.

## (اختياري) البناء الموقّع على جهازك
أنشئ `mobile/motfried/android/key.properties` (مُستثنى من git):
```
storeFile=C:\\Users\\Developer\\motfried-keys\\motfried-release.jks
storePassword=...
keyAlias=motfried
keyPassword=...
```
