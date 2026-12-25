package com.motfried.sales

import android.Manifest
import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Build
import android.provider.CallLog
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequest
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequest
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.concurrent.TimeUnit

/**
 * Runs about every 15 minutes while the phone has internet, even with the app closed:
 *  1. uploads the calls of the lines the rep allowed since the last upload (the same rules as the app: no other SIM, no private
 *     number or call, no phonebook names), so the company's call log is current without the rep opening the app;
 *  2. notifies the rep of a follow-up whose time has come, and once each morning of how many are due today.
 * Reads what the app saved in its own preferences (session token, server address, work line). Signed out means it
 * does nothing. Every failure is swallowed: the next run tries again.
 */
class SyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {

    private class Unauthorized : IOException("unauthorized")

    override fun doWork(): Result {
        val prefs = applicationContext.getSharedPreferences(FLUTTER_PREFS, Context.MODE_PRIVATE)
        // the encrypted copy (TokenStore); an app build from before it kept the token in its own preferences
        val token = TokenStore.get(applicationContext) ?: prefs.getString("flutter.token", null) ?: return Result.success()
        val base = prefs.getString("flutter.apiBase", null) ?: return Result.success()
        try {
            syncCalls(prefs, base, token)
            prefs.edit().putLong("flutter.backgroundSyncAt", System.currentTimeMillis()).apply()
        } catch (e: Unauthorized) {
            // the session ended: stop knocking with a dead token every 15 minutes (and drop its alarms); the app asks the
            // rep to sign in again and starts the background work afresh after that
            try {
                cancel(applicationContext)
            } catch (ignored: Exception) {
            }
            return Result.success()
        } catch (e: Exception) {
            // no network or a server hiccup: the next run tries again
        }
        if (inputData.getString(MODE) == MODE_ALARMS) {
            try {
                refreshAlarms(base, token)
            } catch (e: Exception) {
            }
            return Result.success()
        }
        if (inputData.getString(MODE) == MODE_AFTER_CALL) {
            try {
                notifyAfterCall(base, token)
            } catch (e: Exception) {
            }
            return Result.success()
        }
        try {
            notifyFollowups(base, token)
        } catch (e: Exception) {
        }
        try {
            notifyPlanStale(base, token)
        } catch (e: Exception) {
        }
        if (!appOnScreen()) {
            try {
                notifyNewLeads(prefs, base, token)
            } catch (e: Exception) {
            }
            try {
                notifyChat(base, token)
            } catch (e: Exception) {
            }
        }
        return Result.success()
    }

    private fun appOnScreen(): Boolean {
        val me = ActivityManager.RunningAppProcessInfo()
        ActivityManager.getMyMemoryState(me)
        return me.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
    }

    private fun canNotify(): Boolean =
        Build.VERSION.SDK_INT < 33 || applicationContext.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    // ───────────── new leads and messages ─────────────

    /**
     * Leads that reached the rep without them drawing them (a manager handed them over or distributed them). The app
     * writes the leads it has shown (known_leads_csv), so leads the rep drew themselves are never announced.
     */
    private fun notifyNewLeads(prefs: SharedPreferences, base: String, token: String) {
        if (!canNotify() || !prefs.contains("flutter.known_leads_csv")) return
        val own = applicationContext.getSharedPreferences(NATIVE_PREFS, Context.MODE_PRIVATE)
        // the whole list is the heaviest call of the run: fetched at most every half hour, not every 15 minutes
        val now = System.currentTimeMillis()
        if (now - own.getLong("newLeadsCheckedAt", 0L) < NEW_LEADS_EVERY_MS) return
        own.edit().putLong("newLeadsCheckedAt", now).apply()
        val known = csv(prefs.getString("flutter.known_leads_csv", null)).toMutableSet()
        val announced = HashSet(own.getStringSet("announcedLeads", emptySet()) ?: emptySet())
        val leads = JSONObject(request("GET", "$base/leads", token, null)).optJSONArray("leads") ?: JSONArray()
        val fresh = mutableListOf<String>()
        var firstName = ""
        for (k in 0 until leads.length()) {
            val l = leads.getJSONObject(k)
            val id = l.optLong("id").toString()
            if (id in known || id in announced) continue
            fresh.add(id)
            if (firstName.isEmpty()) firstName = l.optString("name", "")
        }
        if (fresh.isEmpty()) return
        val w = CompanyWords.of(applicationContext)
        val text = if (fresh.size == 1) "${firstName.ifBlank { "${w["lead"]} جديد" }} — افتح التطبيق واتصل به" else "${fresh.size} ${w["lead"]} جديد في قائمتك، افتح التطبيق للبدء"
        post(applicationContext, NEW_LEADS_ID, "وصلتك ${w["leads"]} جديدة", text, if (fresh.size == 1) fresh[0].toLongOrNull() else null)
        announced.addAll(fresh)
        // the set only needs the leads still listed
        val listed = (0 until leads.length()).map { leads.getJSONObject(it).optLong("id").toString() }.toSet()
        own.edit().putStringSet("announcedLeads", announced.filter { it in listed }.toSet()).apply()
    }

    /** A new message from the company in the app's chat (read nothing: GET /mobile/chat/unread leaves it unread). */
    private fun notifyChat(base: String, token: String) {
        if (!canNotify()) return
        val json = JSONObject(request("GET", "$base/chat/unread", token, null))
        if (json.optInt("unread", 0) <= 0) return
        val at = json.optString("lastMessageAt", "")
        val own = applicationContext.getSharedPreferences(NATIVE_PREFS, Context.MODE_PRIVATE)
        if (at.isEmpty() || own.getString("chatNotifiedAt", null) == at) return
        val preview = json.optString("lastPreview", "").ifBlank { "لديك رسالة جديدة" }
        post(applicationContext, CHAT_ID, "رسالة من الإدارة", preview, null)
        own.edit().putString("chatNotifiedAt", at).apply()
    }

    // ───────────── right after a call ─────────────

    /** The call just uploaded, if it was with a lead and the app is not on screen: a reminder to record its result. */
    private fun notifyAfterCall(base: String, token: String) {
        val ctx = applicationContext
        if (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        // on screen, the lead screen itself says what happened and offers to ring again
        val me = ActivityManager.RunningAppProcessInfo()
        ActivityManager.getMyMemoryState(me)
        if (me.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND) return

        val json = JSONObject(request("GET", "$base/call-log/recent?limit=1", token, null))
        val entry = json.optJSONArray("entries")?.optJSONObject(0) ?: return
        if (entry.isNull("leadId")) return
        val leadId = entry.optLong("leadId")
        val seconds = entry.optLong("durationSeconds", 0L)
        val endedAt = entry.optLong("occurredAt", 0L) + seconds * 1000
        // only the call that just ended (a call on the personal SIM is not uploaded, so the latest row may be older)
        if (endedAt < System.currentTimeMillis() - 10L * 60 * 1000) return
        val own = ctx.getSharedPreferences(NATIVE_PREFS, Context.MODE_PRIVATE)
        val callKey = entry.optLong("deviceCallId", entry.optLong("id")).toString()
        if (own.getString("lastCallNotified", null) == callKey) return
        own.edit().putString("lastCallNotified", callKey).apply()

        val name = entry.optString("leadName", "").ifBlank { CompanyWords.of(applicationContext)["client"] ?: "عميل" }
        val outbound = entry.optString("direction") == "outbound"
        val text = when {
            seconds > 0 -> "سجّل نتيجة المكالمة الآن"
            outbound -> "لم يرد؛ سجّل النتيجة أو أعد الاتصال"
            else -> "مكالمة فائتة؛ اتصل به وسجّل النتيجة"
        }
        post(ctx, (leadId % Int.MAX_VALUE).toInt(), "مكالمة مع $name", text, leadId)
    }

    // ───────────── call log ─────────────

    private fun syncCalls(prefs: SharedPreferences, base: String, token: String) {
        val ctx = applicationContext
        if (ctx.checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) return
        // an app build that has not yet written the private lists in this form: leave the upload to the app itself
        if (prefs.contains("flutter.private_numbers_v1") && !prefs.contains("flutter.private_numbers_csv")) return
        val privateNumbers = csv(prefs.getString("flutter.private_numbers_csv", null)).toSet()
        val privateCalls = csv(prefs.getString("flutter.private_calls_csv", null)).mapNotNull { it.toLongOrNull() }.toSet()
        // a line the rep did not allow is never read: with none chosen, nothing is uploaded
        val lines = WorkLines.chosen(prefs)
        if (lines.isEmpty()) return

        val startedAt = System.currentTimeMillis()
        val saved = if (prefs.contains("flutter.callSyncFrom")) prefs.getLong("flutter.callSyncFrom", 0L) else 0L
        val point = syncPoint(prefs, startedAt)
        var from = when {
            prefs.contains("flutter.callSyncPoint") -> prefs.getLong("flutter.callSyncPoint", 0L) - SHORT_OVERLAP_MS
            saved > 0 -> saved - OVERLAP_MS
            else -> startedAt - TWO_DAYS_MS
        }
        if (from < startedAt - MAX_BACK_MS) from = startedAt - MAX_BACK_MS
        // never a call from before the rep joined this company: the same floor as the app (Session.callsFloor)
        val joined = if (prefs.contains("flutter.joinedAt")) prefs.getLong("flutter.joinedAt", 0L) else 0L
        if (joined > 0 && from < joined - JOINED_SLACK_MS) from = joined - JOINED_SLACK_MS

        val rows = JSONArray()
        val projection = arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.TYPE, CallLog.Calls.DURATION, CallLog.Calls.DATE, CallLog.Calls.PHONE_ACCOUNT_ID)
        ctx.contentResolver.query(CallLog.Calls.CONTENT_URI, projection, "${CallLog.Calls.DATE} >= ? AND ${WorkLines.where(lines)}", arrayOf(from.toString()) + lines, "${CallLog.Calls.DATE} ASC")?.use { c ->
            while (c.moveToNext()) {
                val number = c.getString(0) ?: ""
                val date = c.getLong(3)
                val account = c.getString(4)
                if (date in privateCalls || privateKey(number) in privateNumbers) continue
                val direction = when (c.getInt(1)) {
                    CallLog.Calls.OUTGOING_TYPE -> "outbound"
                    CallLog.Calls.INCOMING_TYPE -> "inbound"
                    else -> "missed"
                }
                rows.put(JSONObject().apply {
                    put("deviceCallId", date)
                    put("phoneNumber", number)
                    put("direction", direction)
                    put("durationSeconds", c.getLong(2))
                    put("occurredAt", date)
                    if (account != null) put("phoneAccountId", account)
                })
            }
        }
        var i = 0
        while (i < rows.length()) {
            val chunk = JSONArray()
            for (j in i until minOf(i + CHUNK, rows.length())) chunk.put(rows.get(j))
            val body = JSONObject().put("entries", chunk)
            // one line: the server also drops what an older build sent of the other one; both: every call sent is allowed
            if (lines.size == 1) body.put("workLine", lines[0])
            request("POST", "$base/call-log/sync", token, body.toString())
            i += CHUNK
        }
        val done = prefs.edit().putLong("flutter.callSyncFrom", startedAt)
        if (point == null) done.remove("flutter.callSyncPoint") else done.putLong("flutter.callSyncPoint", point)
        done.apply()
    }

    /**
     * Where the next upload must read from, as the app's DeviceCalls._syncPoint: now, unless a call is going on or has
     * just ended (its row may not be written yet), then that call's start (CallEndReceiver). Null when the phone has not
     * said: the next upload then reaches six hours back.
     */
    private fun syncPoint(prefs: SharedPreferences, now: Long): Long? {
        val state = prefs.getString("flutter.phoneState", null)
        if (state == null || !prefs.contains("flutter.callBusySince")) return null
        val busySince = prefs.getLong("flutter.callBusySince", 0L)
        val lastIdle = if (prefs.contains("flutter.callIdleAt")) prefs.getLong("flutter.callIdleAt", 0L) else 0L
        val justEnded = now - lastIdle < 60_000L
        return if ((state != "IDLE" || justEnded) && busySince < now) busySince else now
    }

    // ───────────── follow-up notifications ─────────────

    private fun notifyFollowups(base: String, token: String) {
        val ctx = applicationContext
        if (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val own = ctx.getSharedPreferences(NATIVE_PREFS, Context.MODE_PRIVATE)
        val cairo = ZoneId.of("Africa/Cairo")
        val today = LocalDate.now(cairo).toString()
        val now = System.currentTimeMillis()

        // follow-ups whose time has come (the rep set them; "at" is UTC "yyyy-MM-dd HH:mm:ss")
        val list = JSONObject(request("GET", "$base/my/followups?kind=scheduled&alarms=1&from=$today&limit=200", token, null))
        val items = list.optJSONArray("items") ?: JSONArray()
        // an alarm at the exact minute of each one still ahead (FollowUpAlarms); this check is the fallback
        try {
            FollowUpAlarms.replace(ctx, items)
        } catch (e: Exception) {
        }
        val notified = HashSet(own.getStringSet("notified", emptySet()) ?: emptySet())
        val clock = DateTimeFormatter.ofPattern("h:mm a")
        for (k in 0 until items.length()) {
            val item = items.getJSONObject(k)
            val at = item.optString("at", "")
            if (at.length < 16) continue
            val atMs = try {
                LocalDateTime.parse(at.replace(' ', 'T')).toInstant(ZoneOffset.UTC).toEpochMilli()
            } catch (e: Exception) {
                continue
            }
            if (atMs > now + DUE_AHEAD_MS || atMs < now - DUE_LATE_MS) continue
            val key = "${item.optLong("leadId")}@$atMs"
            if (key in notified) continue
            val name = item.optString("leadName", "").ifBlank { CompanyWords.of(ctx)["client"] ?: "عميل" }
            val time = java.time.Instant.ofEpochMilli(atMs).atZone(cairo).format(clock).replace("AM", "ص").replace("PM", "م")
            post(ctx, key.hashCode(), "موعد متابعة الآن", "$name — الساعة $time", item.optLong("leadId").takeIf { it > 0 })
            notified.add(key)
        }
        // only keys of the last two days are worth keeping
        val keep = notified.filter { (it.substringAfter('@').toLongOrNull() ?: 0L) > now - 2 * DAY_MS }.toSet()
        own.edit().putStringSet("notified", keep).apply()

        // the morning digest, once a day after 9
        val hour = LocalDateTime.now(cairo).hour
        if (hour in 9..13 && own.getString("digestDay", null) != today) {
            val counts = JSONObject(request("GET", "$base/my/followups/counts", token, null))
            // everything waiting today, named one by one as the original app did
            val parts = ArrayList<String>()
            val w = CompanyWords.of(ctx)
            counts.optInt("messagesPending", 0).takeIf { it > 0 }?.let { parts.add("$it رسالة واتساب لعملاء أكدوا وموعدهم اليوم") }
            counts.optInt("attendanceOwed", 0).takeIf { it > 0 }?.let { parts.add("$it ${w["booking"]} فات موعده ولم يُسجَّل حضوره") }
            counts.optInt("reminderCallsDue", 0).takeIf { it > 0 }?.let { parts.add("$it مكالمة تذكير لـ${w["bookings"]} اليوم وغدًا") }
            counts.optInt("scheduled", 0).takeIf { it > 0 }?.let { parts.add("$it ${w["followup"]}") }
            counts.optInt("untouched", 0).takeIf { it > 0 }?.let { parts.add("$it ${w["lead"]} لم يتصل بها أحد") }
            counts.optInt("planFollowupsDue", 0).takeIf { it > 0 }?.let { parts.add("$it ${w["case"]} لم تبدأ ${w["plan"]} وحان موعد متابعتها") }
            if (parts.isNotEmpty()) post(ctx, DIGEST_ID, "لديك عمل ينتظرك اليوم", parts.joinToString("، و"), null)
            own.edit().putString("digestDay", today).apply()
        }
    }

    /**
     * A treatment-plan case nobody has talked to for a week (no call result, no note since the visit): the rep who holds
     * it is told to call. Each case once per week of silence, in working hours; more than three new ones come as one.
     */
    private fun notifyPlanStale(base: String, token: String) {
        if (!canNotify()) return
        val ctx = applicationContext
        val own = ctx.getSharedPreferences(NATIVE_PREFS, Context.MODE_PRIVATE)
        val cairo = ZoneId.of("Africa/Cairo")
        val hour = LocalDateTime.now(cairo).hour
        if (hour !in 9..20) return
        val now = System.currentTimeMillis()
        // the list is read at most every two hours
        if (now - own.getLong("planStaleCheckedAt", 0L) < PLAN_STALE_EVERY_MS) return
        own.edit().putLong("planStaleCheckedAt", now).apply()
        val json = JSONObject(request("GET", "$base/my/plan-followups/stale", token, null))
        val cases = json.optJSONArray("cases") ?: JSONArray()
        val done = HashSet(own.getStringSet("planStaleNotified", emptySet()) ?: emptySet())
        val w = CompanyWords.of(ctx)
        val fresh = ArrayList<JSONObject>()
        val listed = HashSet<String>()
        for (k in 0 until cases.length()) {
            val c = cases.getJSONObject(k)
            val days = c.optInt("daysSinceContact", 0)
            // the same case again only after another week of silence
            val key = "${c.optLong("caseId")}@${c.optString("lastContactDay")}#${days / 7}"
            listed.add(key)
            if (key !in done) fresh.add(c)
        }
        if (fresh.isNotEmpty()) {
            if (fresh.size <= 3) {
                for (c in fresh) {
                    val name = c.optString("caseName", "").ifBlank { w["client"] ?: "عميل" }
                    val days = c.optInt("daysSinceContact", 0)
                    post(ctx, PLAN_STALE_ID + (c.optLong("caseId") % 1000).toInt(), "اتصل بـ$name",
                        "مرّ $days يومًا دون تواصل مع $name بخصوص ${w["plan"]}. اتصل به اليوم واكتب ملاحظتك.",
                        c.optLong("leadId").takeIf { it > 0 })
                }
            } else {
                post(ctx, PLAN_STALE_ID, "لديك ${fresh.size} من ${w["cases"]} تنتظر اتصالك",
                    "مرّ أسبوع أو أكثر دون تواصل مع ${fresh.size} من ${w["cases"]} التي لم تبدأ ${w["plan"]}. افتح التطبيق واتصل بهم.", null)
            }
            // the dashboard's «التذكير» column: these reached the rep (a failure here only leaves it «لم يُذكَّر بعد»)
            try {
                val ids = JSONArray()
                fresh.forEach { ids.put(it.optLong("caseId")) }
                request("POST", "$base/my/plan-followups/reminded", token, JSONObject().put("caseIds", ids).toString())
            } catch (e: Exception) {
            }
        }
        // only the keys of cases still waiting are worth keeping
        own.edit().putStringSet("planStaleNotified", (done + fresh.map { c ->
            "${c.optLong("caseId")}@${c.optString("lastContactDay")}#${c.optInt("daysSinceContact", 0) / 7}"
        }).filter { it in listed }.toSet()).apply()
    }

    /** Rebuilds the follow-up alarms right away (asked by the app after a follow-up is set, and when it opens). */
    private fun refreshAlarms(base: String, token: String) {
        val today = LocalDate.now(ZoneId.of("Africa/Cairo")).toString()
        val list = JSONObject(request("GET", "$base/my/followups?kind=scheduled&alarms=1&from=$today&limit=200", token, null))
        FollowUpAlarms.replace(applicationContext, list.optJSONArray("items") ?: JSONArray())
    }

    /** A notification that opens the app, and the lead's screen when [leadId] is given. */
    private fun post(ctx: Context, id: Int, title: String, text: String, leadId: Long?) {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL_ID, "المتابعات", NotificationManager.IMPORTANCE_DEFAULT))
        }
        val launch = Intent(ctx, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (leadId != null) launch.putExtra(MainActivity.EXTRA_LEAD, leadId)
        val open = PendingIntent.getActivity(ctx, id, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = Notification.Builder(ctx, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        nm.notify(id, n)
    }

    // ───────────── helpers ─────────────

    private fun request(method: String, url: String, token: String, body: String?): String {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 20_000
            conn.readTimeout = 20_000
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.setRequestProperty("Accept", "application/json")
            conn.setRequestProperty("X-App-Version", appVersionCode().toString())
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val code = conn.responseCode
            if (code == 401) throw Unauthorized()
            if (code !in 200..299) throw IOException("HTTP $code")
            return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun appVersionCode(): Long = try {
        val pi = applicationContext.packageManager.getPackageInfo(applicationContext.packageName, 0)
        if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
    } catch (e: Exception) {
        0L
    }

    private fun csv(s: String?): List<String> = s?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() } ?: emptyList()

    /** The last nine digits, as the app's callKey (helpers.dart): Arabic-Indic digits read as 0-9. */
    private fun privateKey(phone: String): String {
        val d = phone.mapNotNull { c -> Character.digit(c, 10).takeIf { it >= 0 }?.let { '0' + it } }.joinToString("")
        return if (d.length > 9) d.substring(d.length - 9) else d
    }

    companion object {
        const val MODE = "mode"
        const val MODE_AFTER_CALL = "after_call"
        const val MODE_ALARMS = "alarms"
        private const val FLUTTER_PREFS = "FlutterSharedPreferences"
        private const val NATIVE_PREFS = "motfried_native"
        private const val CHANNEL_ID = "followups"
        private const val DIGEST_ID = 4401
        private const val NEW_LEADS_ID = 4402
        private const val CHAT_ID = 4403
        /** Up to 1000 ids from here on, one for each case's notification. */
        private const val PLAN_STALE_ID = 46000
        private const val PLAN_STALE_EVERY_MS = 2L * 60 * 60 * 1000
        private const val UNIQUE = "motfried-sync"
        private const val CHUNK = 100
        private const val DAY_MS = 24L * 60 * 60 * 1000
        private const val TWO_DAYS_MS = 2 * DAY_MS
        private const val MAX_BACK_MS = 13 * DAY_MS
        private const val JOINED_SLACK_MS = 10 * 60 * 1000L
        private const val OVERLAP_MS = 6L * 60 * 60 * 1000
        private const val SHORT_OVERLAP_MS = 2L * 60 * 1000
        private const val DUE_AHEAD_MS = 15L * 60 * 1000
        private const val DUE_LATE_MS = 20L * 60 * 1000
        private const val NEW_LEADS_EVERY_MS = 29L * 60 * 1000

        /** Starts the periodic run (kept if already scheduled; WorkManager restores it after a reboot). */
        fun schedule(context: Context) {
            val request = PeriodicWorkRequest.Builder(SyncWorker::class.java, 15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(UNIQUE, ExistingPeriodicWorkPolicy.KEEP, request)
        }

        fun cancel(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(UNIQUE)
            FollowUpAlarms.clear(context)
            WorkEndAlarm.clear(context)
        }

        /** One quick run that only rebuilds the follow-up alarms. */
        fun refreshAlarms(context: Context) {
            val request = OneTimeWorkRequest.Builder(SyncWorker::class.java)
                .setInputData(Data.Builder().putString(MODE, MODE_ALARMS).build())
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork("motfried-alarms", ExistingWorkPolicy.REPLACE, request)
        }
    }
}
