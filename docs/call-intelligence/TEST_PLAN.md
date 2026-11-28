# Call Intelligence — Test Plan

## Done in the build environment
- Backend `tsc --noEmit`: passes (only the old nodemailer/websocket typing warnings).
- Web `tsc --noEmit`: passes.
- Static render of the analytics page at 1366px and 390px: layout, heatmap scroll, tooltips checked.

## Not run here (no runner / no Flutter SDK / no device)
- Jest/Vitest suites, `flutter analyze`, `flutter test` → run by `.github/workflows/mobile-apk.yml` on push.

## Manual checks after deploy
1. Run migration `DeviceStatus1795800000000`.
2. `/call-analytics` as an admin: numbers for "today" match `/calls` totals for the same day.
3. Filter by one Setter: only their rows; the Setter menu keeps the others.
4. Recording filter "with": count equals recordings listed for that period.
5. Export CSV opens in Excel with Arabic names readable.
6. A user without `leads.manage` gets the no-access message; the API returns 403.
7. Company A cannot see Company B data (try a repId from another company → empty).
8. Phone: open the app → «صحة الأجهزة» shows the device within 10 minutes; revoke call-log permission → state becomes «يحتاج إذن سجل المكالمات».
9. Phone: «سجل مكالماتي» filters; a call with an uploaded recording shows «التسجيل مرفوع».
10. Turn off internet on the phone: calling and saving call results still work.
