# Call Intelligence — Technical Design

## Backend — `backend/src/features/call-analytics/`
- `call-analytics.service.ts`: raw SQL over `call_log_entries`, `call_recordings`, `bookings`, `users`. Scope via `tenantScope(user)`; without `scope.all_teams` the result is limited to the user's team. Company ID always comes from the token.
- Range: default last 7 days, max 366 days, Cairo calendar days (`cairoDay`, `cairoDateTime`). Row cap 200,000 with `truncated: true` returned when hit.
- Definitions returned with every response (`definitions`), so the UI never invents a formula:
  - answered = outbound with duration > 0, or inbound with duration > 0
  - unanswered = outbound with duration 0
  - answerRate = answered outbound / outbound
  - avgDuration = total duration of answered calls / answered calls
  - withRecording = answered calls with a row in `call_recordings` (same company, user, `device_call_id`); withoutRecording = answered calls without one
  - unmatched = calls whose number matched no lead
  - bookings = bookings created by the Setter in the range
  - conversion = bookings / distinct leads with an answered call
  - callsPerActiveHour = calls / distinct (day, hour) slots with at least one call
- `device_status` upsert from the phone; state derived on read: NO_REPORT, INACTIVE (>3 days), UNSUPPORTED, PERMISSION_REQUIRED, SYNC_FAILED, SYNC_PENDING, RECORDING_ACCESS_UNAVAILABLE, READY.

## Migration
`1795800000000-DeviceStatus.ts` — creates `device_status` (PK company_id+user_id, FK companies ON DELETE CASCADE). Additive only; no existing table touched. `DB_SYNCHRONIZE` stays false.

## Migration 2
`1795900000000-CallNotes.ts` — adds nullable `note` (varchar 1000) and `note_at` to `call_log_entries`. No data changes.

## Private calls
`lib/core/call_privacy.dart` keeps private numbers (last 9 digits) and private call ids on the phone. `DeviceCalls.sync()` skips them. Marking first syncs, then calls `/call-log/untrack`; if the server keeps any (lead or recording), the mark is refused, so a lead call is never hidden. Daily counts on the phone still include private calls on the work line (counts only, no number leaves the phone).

## Mobile
- `lib/core/device_status.dart`: after the recording uploader runs on Home, posts app version, SDK, manufacturer/model, permissions, recording support, pending uploads, last sync result. Throttled to once per 10 minutes. Failures are swallowed — never blocks the Setter. No IMEI, serial, or phone number of the device is sent.
- `lib/screens/call_history_screen.dart`: reads the phone's own log (work line) and the local recording queue. No network.

## Web
- Route `/call-analytics` (`web/app/(app)/call-analytics/page.tsx`), gated by `leads.manage`, nav item «تحليلات المكالمات».
- `web/components/pages/CallAnalyticsView.tsx` + `call-analytics.css`: filters, KPI tiles, day/hour bars with hover, weekday×hour heatmap (one hue), ranked Setter table, CSV export, «صحة الأجهزة» tab. Motion for entrances.

## Safety
Call-tracking failures never block call results, bookings or follow-ups: analytics are read-only and device-status is fire-and-forget.
