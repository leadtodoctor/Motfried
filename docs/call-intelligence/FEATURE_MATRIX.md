# Call Intelligence — Feature Matrix

Status: **Existing** (was there, reused) · **New** (built now) · **Partial** · **Platform-limited** (Android/OS prevents it) · **Deferred** (not built; needs a decision or external service).

| Feature | Status | Notes |
|---|---|---|
| Automatic call-log capture | Existing → fixed | Work SIM only, now enforced: the phone sends only the work line's calls and no phonebook names; the server refuses another SIM's non-lead calls and removes old ones (`workLine` on sync). Syncs from the last successful upload (up to 13 days), not a fixed two days. |
| Matching calls to leads | Existing | Server-side by phone number within the company. |
| Per-call list + Excel export | Existing → extended | `/calls`: now filters by Setter, matched/unmatched, recording, notes, text search (number, name, note), pagination, recording and note columns; export carries both. |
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
| Background call-log upload | **New** | `SyncWorker.kt` (WorkManager, ~15 min, network required): the work line's calls since the last upload, same privacy rules as the app (reads `private_*_csv` mirrors), survives reboots; `backgroundSyncAt` reported. |
| Follow-up reminders on the phone | **New** | The same worker notifies a scheduled follow-up due within ±15 min (once per follow-up) and a morning digest (9:00–13:59 Cairo, once a day). No Firebase. |
| Offline call results | **New** | No internet → the rep keeps the result; it is sent in order when the server answers (`clientRequestId`, unique per rep; resend returns the stored row with `duplicate: true`). Refused ones stay listed with the reason. Bookings stay online-only. |
| Phone setup screen | **New** | «تجهيز الهاتف»: call log, notifications, battery optimisation (system prompt), maker auto-start (Xiaomi/Oppo/Realme/OnePlus/Vivo/Huawei/Honor/Transsion/Asus/LeTV; confirmed by the rep). Battery state reported → «البطارية تقيّد التطبيق» on the devices tab. |
| In-app update check | **New** | `GET /mobile/downloads/version.json` at most every 6 h; newer `versionCode` → dialog that opens the APK link. |
| After-call reminder (instead of a caller-ID overlay) | **New** | `CallEndReceiver.kt` (PHONE_STATE → idle) → one-off `SyncWorker` 4 s later: uploads the call; a lead's call with the app not on screen → «مكالمة مع ‹الاسم›» notification that opens the lead (also follow-up notifications). Needs device testing (implicit PHONE_STATE delivery varies by maker). |
| Voice notes | **New** | Microphone on the lead's notes: the phone's own recogniser (`RecognizerIntent`, ar-EG); nothing sent to any AI provider. |
| Live call-state tracking / caller-ID overlay | Platform-limited / Deferred | Needs `READ_PHONE_STATE` + overlay permissions and Play policy review. |
| WhatsApp call tracking | Platform-limited | No public API exposes WhatsApp call logs. |
| CRM/telephony integrations (webhooks, third-party CRMs) | Deferred | No fake integrations. |
| AI summaries, transcription, sentiment | Deferred | Requires explicit provider configuration and recording consent; nothing is sent to any AI provider today. |
| Private calls (Salestrail «mark private calls / untrack») | **New** | Setter marks one call or a number private in «سجل مكالماتي». Private calls never sync again; already-synced ones are deleted from the company log only if they matched no lead and have no recording. Calls with leads stay (they are evidence). Needs the internet so a lead call is never hidden by mistake. |
| Company policy for private calls | Deferred | Every company currently allows it; a per-company switch needs a settings decision. |
| Retention of calls with no lead | **New** | سياسة المكالمات ← «الاحتفاظ بالمكالمات» (`call_log_retention_days`, 0–365, 0 = keep). `CallLogRetentionJob` deletes, hourly, calls with no lead and no recording older than that; the sync refuses them (`retention`). Lead calls are never deleted. |
| One phone per Setter | **New** | The app sends a random per-phone `deviceId` (kept through sign-out) and the maker/model at login; the first login ties the account (`users.mobile_device_*`), another phone gets `DEVICE_LOCKED`. «إلغاء ربط الهاتف» on the accounts page (`POST /users/:id/mobile-device/reset`, accounts.manage) unties it and ends its sessions. Only Setter (`sales`) accounts sign in to the app (`NOT_A_SETTER`). |
| Smaller APK | **New** | `--split-per-abi`: `motfried.apk` (arm64) and `motfried-arm32.apk`; `force-version-code-ignoring-abi` keeps the version code equal to the build number. |
| New-lead and chat notifications | **New** | The periodic worker, app not on screen: leads in the rep's list the app never showed (handed over / distributed) → «وصلتك ليدز جديدة»; unread company message (`GET /mobile/chat/unread`, marks nothing read) → «رسالة من الإدارة». No Firebase. |
| Call notes | **New** | Setter writes a note on a call from the phone; shown and searchable on `/calls`, exported. Edit/clear by the same Setter only. |
| Lead name and match state on the phone | **New** | «سجل مكالماتي» reads `GET /mobile/call-log/recent` for the lead name, match and note; filter «دون ليد». |
| Period comparison | **New** | Analytics tiles show the change against the previous period of the same length. |
| Best time to call (Salestrail «discover best times to call») | **New** | Hour with the highest outbound answer rate, among hours with ≥ 20 outgoing calls; answer rate per hour in the hour chart tooltip. |
| In-app calling | **New** | `dial()` places the call straight from the app (`ACTION_CALL`, channel `motfried/calls`, `PhoneCaller.kt`) on the work SIM when the phone can match it; falls back to the dialer screen. No default-dialer role. |
| Redial on no answer | **New** | Back from a call, the lead screen reads the phone's log: unanswered → «لم يرد العميل» with «إعادة الاتصال» and «لم يرد» preselected; answered → its length. |
| Auto-dialer (from the old Kotlin app) | **New** | «اتصال تلقائي» on «مهامي»: the leads whose `nextAction` is `call`, in server order; each re-checked before ringing (booked, calls used up, reached by someone else, not yours → skipped); 4-second countdown with pause / call now / skip / stop. Ring time is not measured (needs live call-state tracking). |
| Leave guard (old `PendingOutcome`) | **New** | Leaving a lead after a call with no result asks first. |
| Recording notice | **New** | One-time notice before the first upload; `POST /mobile/recordings/consent` stores `users.recording_consent_at`. |
| Speech-to-text for notes | **New** (on-device) | See «Voice notes»; a cloud provider stays deferred. |
| Saved dashboard views | Deferred | Not built yet. |
