# Call Intelligence — Architecture Audit

Audit of what Motfried already had before the Call Intelligence work, so nothing is duplicated.

## Already in place (reused, not rebuilt)

| Area | Where | What it does |
|---|---|---|
| Call log sync (mobile → server) | `mobile/motfried/lib/core/device_calls.dart`, `backend/src/modules/mobile/call-log/mobile-call-log.controller.ts` | Phone uploads the last 2 days of its call log to `POST /api/mobile/call-log/sync`; one row per call, deduplicated on `device_call_id` (the call-log timestamp). |
| Call log storage | table `call_log_entries` (`lead_id`, `device_call_id`, direction, duration, occurred_at) | Server matches each number to a lead of the same company. |
| Calls page (web) | `web/components/pages/CallsView.tsx`, `backend/src/features/call-log/*` | `GET /api/call-log`, `GET /api/call-log/export` — per-call list with date and type filters. |
| Daily stats | `POST /api/mobile/daily-stats`, `mobile/.../daily_report_screen.dart` | Setter's own day count. |
| Work line (SIM) | `Session.workLine`, `work_line_screen.dart` | Restricts stats to the work SIM. |
| Call recordings | `backend/src/features/recordings/*`, migration `1794600000000-CallRecordings`, `mobile/.../core/recording_*.dart`, `android/.../RecordingFinder.kt` | Presign → PUT to Railway Bucket → confirm. Upload queue with retries on app open. Recordings listed and played on the web for permitted users. |
| Bookings | table `bookings` (`booked_by_user_id`, `created_at`) | Used as the conversion outcome. |
| Tenant isolation | `@TenantApi()`, `tenantScope(user)`, `scope.all_teams` | Applied to every new endpoint. |

## Gaps found

1. No aggregated analytics (KPIs, trends, heatmap, per-Setter ranking) — only a per-call list.
2. No view of each phone's health (permissions, app version, recording support, pending uploads, sync errors).
3. Setter had no on-phone call history with recording state.

These three gaps are what was built. See `FEATURE_MATRIX.md`.
