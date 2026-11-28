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
10. Phone: mark an unknown-number call private → it disappears from `/calls`; mark a lead call private → refused with a message; mark a number private → later calls with it never appear.
11. Phone: add a note → appears on `/calls`, searchable, in the Excel export.
12. `/calls` filters (Setter, unmatched, recording, notes) and paging past 100 rows.
13. Analytics «مقارنة بالفترة السابقة» shows changes; «أفضل وقت للاتصال» appears only with enough calls.
14. Turn off internet on the phone: calling still works; saving a call result offers to keep it, and it is sent once the internet is back (stored once).
15. Privacy, in-app calling, redial, auto-dialer and the recording notice: see section 21 of `tasks-ceo-session-2026-11-26.md`.
17. P1 (offline results, update check, phone setup, background upload and reminders): section 22 of `tasks-ceo-session-2026-11-26.md`. Tenant e2e: `mobile-call-results.e2e-spec.ts` → «resent with the same client request id».
16. Tenant e2e `test/tenant/mobile-call-log.e2e-spec.ts` → «privacy: work line and phonebook names» (needs the test MySQL).
