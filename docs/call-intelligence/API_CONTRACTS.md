# Call Intelligence — API Contracts

All under `/api`, tenant-scoped, company from the token.

## GET /call-analytics  — permission `leads.manage`
Query: `from`, `to` (YYYY-MM-DD, Cairo), `repId`, `direction` (outbound|inbound|missed|answered|unanswered), `recording` (with|without), `campaignId`, `doctorId`.
Response:
```
{ from, to, truncated,
  kpi: { total, outgoing, incoming, missed, answered, unanswered, uniqueNumbers, totalDuration, avgDuration, answerRate, withRecording, withoutRecording, unmatched, bookings },
  byDay: [{ day, total, answered, missed, unanswered }],
  byHour: number[24], heatmap: number[7][24],   // weekday 0 = Sunday
  byDirection: { outbound, inbound, missed },
  setters: [{ userId, name, total, outgoing, incoming, missed, answered, unanswered, talkSeconds, avgDuration, answerRate, uniqueLeads, callsPerActiveHour, bookings, conversion, recordingCoverage }],
  definitions: { [kpi]: string } }
```

## GET /call-analytics/export — `leads.manage`, 5/min
Same query. `text/csv` with BOM, one row per Setter, `Content-Disposition` filename.

## GET /call-analytics/devices — `leads.manage`
`[{ userId, name, state, appVersion, androidSdk, device, callLogPermission, audioPermission, notificationPermission, recordingSupport, pendingRecordings, lastSyncAt, lastSyncError, lastCallSync, reportedAt }]`

## POST /mobile/device-status — `leads.work`, 10/min
Body: `{ appVersion, androidSdk, manufacturer, model, callLogPermission, audioPermission, notificationPermission, recordingSupport, pendingRecordings, lastSyncAt, lastSyncError }` → `{ ok: true }`.

## POST /mobile/call-log/note — `leads.work`, 60/min
Body `{ deviceCallId, note }` (empty note clears). The call must already be synced; otherwise 400 with an Arabic message.

## POST /mobile/call-log/untrack — `leads.work`, 20/min
Body `{ deviceCallIds: number[] }` (≤ 200). Deletes the caller's own rows with those ids that have no lead and no recording. Response `{ ok, removed, kept }`; `kept > 0` means some were lead calls and stayed.

## GET /mobile/call-log/caller?number= — `leads.work`, 60/min
The lead a ringing or dialled number belongs to (the same lead the call will be filed under): `{ lead: { id, name, doctorName, campaignName, mine } }`, or `{ lead: null }` for an unknown number. The app (1.0.148+) shows it over the call screen.

## Extended
- `GET /mobile/call-log/recent` now also returns `deviceCallId` and `note`, and (app 1.0.148+) `doctorName` and `campaignName` of the call's lead.
- `GET /call-log` and `/call-log/export` accept `match` (matched|unmatched), `recording` (with|without), `notes` (with); `q` also searches notes; rows carry `recordingId` and `note`.
- `GET /call-analytics?compare=1` adds `previous: { from, to, kpi }`; every response has `hourly[]` and `bestHour`.

## POST /mobile/call-log/sync — added `workLine`
Optional top-level `workLine` (the work SIM's phone account id). Entries from another line that match no lead are skipped with reason `other_line`; the rep's stored unmatched rows from other lines without a recording are deleted. `cachedName` is stored only when the number matched a lead (the app no longer sends it).

## POST /mobile/recordings/consent — `leads.work`
No body. Keeps the first acceptance time in `users.recording_consent_at` → `{ ok, consentAt }`.

## POST /mobile/call-results — added `clientRequestId`
Optional, 8–64 of `[A-Za-z0-9_-]`. Stored in `call_results.client_request_id` (unique per company + rep). A second request with the same id returns the stored row: `{ id, leadId, outcome, statusId, reminder: null, contactedVia: null, corrected: null, duplicate: true }`. Any other shape is ignored.

## POST /mobile/device-status — added
`batteryRestricted` (boolean; omitted by older builds → stored null) and `backgroundSyncAt` (ms). `GET /call-analytics/devices` returns both and a new state `BATTERY_RESTRICTED` (after `PERMISSION_REQUIRED`).

## Settings — `GET/PUT /settings/call-policy`
Adds `unmatchedRetentionDays` (0–365, optional on PUT) and `limits.unmatchedRetentionDays`. `call-log/sync` skips non-lead entries older than it (reason `retention`).

## POST /mobile/login — added `deviceId`, `deviceName`
Errors: `NOT_A_SETTER` (403, not a `sales` membership), `DEVICE_LOCKED` (403, tied to another phone), `APP_UPDATE_REQUIRED` (403, no deviceId while tied).

## POST /users/:id/mobile-device/reset — `accounts.manage` (or platform admin)
Clears the tie and bumps `token_version` → `{ ok: true }`.

## GET /mobile/chat/unread
`{ unread, lastPreview, lastMessageAt }`; does not mark the thread read.

Existing and unchanged: `POST /mobile/call-log/sync`, `GET /call-log`, `GET /call-log/export`, `POST /mobile/recordings/presign|confirm`, `GET /recordings`, `GET /recordings/:id/audio-url`, `DELETE /recordings/:id`.
