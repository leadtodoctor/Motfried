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

Existing and unchanged: `POST /mobile/call-log/sync`, `GET /call-log`, `GET /call-log/export`, `POST /mobile/recordings/presign|confirm`, `GET /recordings`, `GET /recordings/:id/audio-url`, `DELETE /recordings/:id`.
