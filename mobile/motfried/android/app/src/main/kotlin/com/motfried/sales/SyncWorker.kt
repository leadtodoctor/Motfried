package com.motfried.sales

import android.Manifest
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
 *  1. uploads the work line's calls since the last upload (the same rules as the app: no other SIM, no private
 *     number or call, no phonebook names), so the company's call log is current without the rep opening the app;
 *  2. notifies the rep of a follow-up whose time has come, and once each morning of how many are due today.
 * Reads what the app saved in its own preferences (session token, server address, work line). Signed out means it
 * does nothing. Every failure is swallowed: the next run tries again.
 */
class SyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {

    private class Unauthorized : IOException("unauthorized")

    override fun doWork(): Result {
        val prefs = applicationContext.getSharedPreferences(FLUTTER_PREFS, Context.MODE_PRIVATE)
        val token = prefs.getString("flutter.token", null) ?: return Result.success()
        val base = prefs.getString("flutter.apiBase", null) ?: return Result.success()
        try {
            syncCalls(prefs, base, token)
            prefs.edit().putLong("flutter.backgroundSyncAt", System.currentTimeMillis()).apply()
        } catch (e: Unauthorized) {
            return Result.success() // the session ended; the app asks the rep to sign in again
        } catch (e: Exception) {
            // no network or a server hiccup: the next run tries again
        }
        try {
            notifyFollowups(base, token)
        } catch (e: Exception) {
        }
        return Result.success()
    }

    // ───────────── call log ─────────────

    private fun syncCalls(prefs: SharedPreferences, base: String, token: String) {
        val ctx = applicationContext
        if (ctx.checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) return
        // an app build that has not yet written the private lists in this form: leave the upload to the app itself
        if (prefs.contains("flutter.private_numbers_v1") && !prefs.contains("flutter.private_numbers_csv")) return
        val privateNumbers = csv(prefs.getString("flutter.private_numbers_csv", null)).toSet()
        val privateCalls = csv(prefs.getString("flutter.private_calls_csv", null)).mapNotNull { it.toLongOrNull() }.toSet()
        val workLine = prefs.getString("flutter.workLine", null)

        val startedAt = System.currentTimeMillis()
        val saved = if (prefs.contains("flutter.callSyncFrom")) prefs.getLong("flutter.callSyncFrom", 0L) else 0L
        var from = if (saved > 0) saved - OVERLAP_MS else startedAt - TWO_DAYS_MS
        if (from < startedAt - MAX_BACK_MS) from = startedAt - MAX_BACK_MS

        val rows = JSONArray()
        val projection = arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.TYPE, CallLog.Calls.DURATION, CallLog.Calls.DATE, CallLog.Calls.PHONE_ACCOUNT_ID)
        ctx.contentResolver.query(CallLog.Calls.CONTENT_URI, projection, "${CallLog.Calls.DATE} >= ?", arrayOf(from.toString()), "${CallLog.Calls.DATE} ASC")?.use { c ->
            while (c.moveToNext()) {
                val number = c.getString(0) ?: ""
                val date = c.getLong(3)
                val account = c.getString(4)
                if (workLine != null && account != workLine) continue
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
            if (workLine != null) body.put("workLine", workLine)
            request("POST", "$base/call-log/sync", token, body.toString())
            i += CHUNK
        }
        prefs.edit().putLong("flutter.callSyncFrom", startedAt).apply()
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
        val list = JSONObject(request("GET", "$base/my/followups?kind=scheduled&from=$today&limit=50", token, null))
        val items = list.optJSONArray("items") ?: JSONArray()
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
            val name = item.optString("leadName", "").ifBlank { "عميل" }
            val time = java.time.Instant.ofEpochMilli(atMs).atZone(cairo).format(clock).replace("AM", "ص").replace("PM", "م")
            post(ctx, key.hashCode(), "موعد متابعة الآن", "$name — الساعة $time")
            notified.add(key)
        }
        // only keys of the last two days are worth keeping
        val keep = notified.filter { (it.substringAfter('@').toLongOrNull() ?: 0L) > now - 2 * DAY_MS }.toSet()
        own.edit().putStringSet("notified", keep).apply()

        // the morning digest, once a day after 9
        val hour = LocalDateTime.now(cairo).hour
        if (hour in 9..13 && own.getString("digestDay", null) != today) {
            val counts = JSONObject(request("GET", "$base/my/followups/counts", token, null))
            val total = counts.optInt("total", 0)
            if (total > 0) post(ctx, DIGEST_ID, "متابعات اليوم", "لديك $total متابعة اليوم، افتح التطبيق لتبدأ.")
            own.edit().putString("digestDay", today).apply()
        }
    }

    private fun post(ctx: Context, id: Int, title: String, text: String) {
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL_ID, "المتابعات", NotificationManager.IMPORTANCE_DEFAULT))
        }
        val open = PendingIntent.getActivity(
            ctx, 0,
            Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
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

    /** The last nine digits, as the app's CallPrivacy.key. */
    private fun privateKey(phone: String): String {
        val d = phone.filter { it.isDigit() }
        return if (d.length > 9) d.substring(d.length - 9) else d
    }

    companion object {
        private const val FLUTTER_PREFS = "FlutterSharedPreferences"
        private const val NATIVE_PREFS = "motfried_native"
        private const val CHANNEL_ID = "followups"
        private const val DIGEST_ID = 4401
        private const val UNIQUE = "motfried-sync"
        private const val CHUNK = 100
        private const val DAY_MS = 24L * 60 * 60 * 1000
        private const val TWO_DAYS_MS = 2 * DAY_MS
        private const val MAX_BACK_MS = 13 * DAY_MS
        private const val OVERLAP_MS = 6L * 60 * 60 * 1000
        private const val DUE_AHEAD_MS = 15L * 60 * 1000
        private const val DUE_LATE_MS = 20L * 60 * 1000

        /** Starts the periodic run (kept if already scheduled; WorkManager restores it after a reboot). */
        fun schedule(context: Context) {
            val request = PeriodicWorkRequest.Builder(SyncWorker::class.java, 15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(UNIQUE, ExistingPeriodicWorkPolicy.KEEP, request)
        }

        fun cancel(context: Context) {
            WorkManager.getInstance(context).cancelUniqueWork(UNIQUE)
        }
    }
}
