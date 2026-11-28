# Call Intelligence — Feature Matrix

Status: **Existing** (was there, reused) · **New** (built now) · **Partial** · **Platform-limited** (Android/OS prevents it) · **Deferred** (not built; needs a decision or external service).

| Feature | Status | Notes |
|---|---|---|
| Automatic call-log capture | Existing | Phone call log, work SIM only. |
| Matching calls to leads | Existing | Server-side by phone number within the company. |
| Per-call list + Excel export | Existing | `/calls`. |
| Call recordings upload + playback | Existing | Lead calls only; consent and queue as designed earlier. |
| KPI dashboard (totals, answered, missed, duration, answer rate, unique numbers, recording coverage, unmatched, bookings) | **New** | `/call-analytics`, `GET /api/call-analytics`. |
| Daily trend, hour-of-day, weekday×hour heatmap | **New** | Same endpoint. Cairo time. |
| Per-Setter performance + ranking by any metric | **New** | Answer rate, conversion to booking, calls per active hour, recording coverage. |
| Filters: date range, Setter, direction, recording, campaign | **New** | Doctor filter is accepted by the API; not shown in the UI yet. |
| CSV export of Setter performance | **New** | `GET /api/call-analytics/export`, 5/min. |
| Device health tab | **New** | `GET /api/call-analytics/devices`, fed by `POST /api/mobile/device-status`. |
| Setter call history on the phone | **New** | «سجل مكالماتي»: today/yesterday/outgoing/incoming/missed/answered, recording state per call. Local only. |
| Lead name on the phone's call history | Partial | Shows the contact name from the phone; lead link is shown only via the recording queue. |
| Recording from Google Phone / devices that hide recordings | Platform-limited | Android 10+ blocks third-party call-audio capture; we only pick up files the dialer itself saved. Reported honestly as «التسجيلات غير متاحة». |
| Live call-state tracking / caller-ID overlay | Platform-limited / Deferred | Needs `READ_PHONE_STATE` + overlay permissions and Play policy review. |
| WhatsApp call tracking | Platform-limited | No public API exposes WhatsApp call logs. |
| CRM/telephony integrations (webhooks, third-party CRMs) | Deferred | No fake integrations. |
| AI summaries, transcription, sentiment | Deferred | Requires explicit provider configuration and recording consent; nothing is sent to any AI provider today. |
| Private calls hidden from admins | Existing | Only work-line calls and lead calls are synced or recorded. |
