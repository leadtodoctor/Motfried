package com.motfried.sales

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.telephony.TelephonyManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * Who is on the line: while a client's number rings on the phone, or while the rep's call from the app is going out,
 * a card over the call screen (CallerOverlay) names the lead, its doctor and its campaign (GET /mobile/call-log/caller).
 * Only the card, never a notification; a rep who has not allowed «الظهور فوق التطبيقات» sees nothing. It goes away when
 * the call ends, where the after-call reminder (SyncWorker) takes over.
 *
 * A number ringing in that is no lead of the company gets a card too, with «إضافة إلى النظام» and «واتساب» (the server
 * says whether the number can be added).
 *
 * A call on a line the rep did not allow (WorkLines), or on one the phone does not name, is left alone: no card,
 * and the server is never asked about its number.
 *
 * The incoming number comes with the ring (READ_CALL_LOG). Android tells an app the number of an outgoing call only
 * with another permission, so an outgoing call is named only when the app placed it (PhoneCaller writes the number).
 * A number the rep marked private is never asked about. The last answers are kept, so a weak line still names a
 * client who called before.
 */
object CallerId {
    /** The channel of the notification 1.0.148 to 1.0.154 showed here: removed from the phones that still have it. */
    private const val OLD_CHANNEL_ID = "caller_id"
    private const val NATIVE_PREFS = "motfried_native"
    private const val FLUTTER_PREFS = "FlutterSharedPreferences"
    /** How long after the app places a call its number still names the call going off-hook. */
    private const val DIALED_WINDOW_MS = 90_000L
    private const val CACHE_MAX = 200
    private const val CACHE_DAYS_MS = 7L * 24 * 60 * 60 * 1000

    /** The app is about to ring [phone] (PhoneCaller): the call going off-hook next is named after it. */
    fun noteDialed(context: Context, phone: String) {
        context.getSharedPreferences(NATIVE_PREFS, Context.MODE_PRIVATE).edit()
            .putString("dialedNumber", phone)
            .putLong("dialedAt", System.currentTimeMillis())
            .apply()
    }

    /**
     * Every phone-state broadcast, before CallEndReceiver drops the repeated ones: some phones send the ring first
     * without the number and again with it, so a ring is looked up once its number arrives.
     */
    fun onPhoneState(receiver: BroadcastReceiver, context: Context, state: String, previous: String?, incoming: String?) {
        val own = context.getSharedPreferences(NATIVE_PREFS, Context.MODE_PRIVATE)
        if (state == TelephonyManager.EXTRA_STATE_IDLE) {
            own.edit().remove("callerFor").apply()
            cancel(context)
            return
        }
        // going off-hook straight from idle is a call going out
        val dialed = if (state == TelephonyManager.EXTRA_STATE_OFFHOOK && (previous == null || previous == TelephonyManager.EXTRA_STATE_IDLE)) {
            val at = own.getLong("dialedAt", 0L)
            val kept = own.getString("dialedNumber", null)
            own.edit().remove("dialedNumber").remove("dialedAt").apply()
            if (kept != null && System.currentTimeMillis() - at < DIALED_WINDOW_MS) kept else null
        } else {
            null
        }
        val number = (if (incoming.isNullOrBlank()) dialed else incoming) ?: return
        val key = key(number)
        if (key.length < 7 || own.getString("callerFor", null) == key) return
        if (!CallerOverlay.allowed(context) || isPrivate(context, key)) return
        val prefs = context.getSharedPreferences(FLUTTER_PREFS, Context.MODE_PRIVATE)
        val token = TokenStore.get(context) ?: prefs.getString("flutter.token", null) ?: return
        val base = prefs.getString("flutter.apiBase", null) ?: return
        // a call the app placed itself is a lead's; any other (some phones also tell a number dialled outside the app) must
        // be on an allowed line
        val placedHere = dialed != null && key(dialed) == key
        // only a call coming in is offered to be added: a number the rep dials themselves is their own business
        val ringing = state == TelephonyManager.EXTRA_STATE_RINGING || previous == TelephonyManager.EXTRA_STATE_RINGING
        own.edit().putString("callerFor", key).apply()
        val pending = receiver.goAsync()
        Thread {
            try {
                if (!placedHere && !WorkLines.carryCall(context, WorkLines.chosen(prefs), state == TelephonyManager.EXTRA_STATE_RINGING)) return@Thread
                val answer = lookup(context, base, token, number, key)
                val lead = answer?.optJSONObject("lead")
                // still the same call: the phone may have gone idle while the server was asked
                if (own.getString("callerFor", null) == key) {
                    if (lead != null) show(context, lead)
                    else if (ringing && answer?.optBoolean("addable", false) == true) CallerOverlay.showUnknown(context, number)
                }
            } catch (e: Exception) {
            } finally {
                pending.finish()
            }
        }.start()
    }

    /** The server's answer, or the one kept from an earlier call when the server cannot be reached; null for neither. */
    private fun lookup(context: Context, base: String, token: String, number: String, key: String): JSONObject? {
        val cache = context.getSharedPreferences("motfried_caller_cache", Context.MODE_PRIVATE)
        val fresh = try {
            JSONObject(get("$base/call-log/caller?number=${URLEncoder.encode(number, "UTF-8")}", token))
        } catch (e: Exception) {
            null
        }
        if (fresh == null) {
            val kept = cache.getString(key, null) ?: return null
            return try {
                JSONObject(kept)
            } catch (e: Exception) {
                null
            }
        }
        val lead = fresh.optJSONObject("lead")
        val e = cache.edit()
        if (lead == null) e.remove(key) else e.putString(key, JSONObject().put("lead", lead).put("at", System.currentTimeMillis()).toString())
        e.apply()
        prune(cache)
        return fresh
    }

    private fun show(context: Context, lead: JSONObject) {
        val w = CompanyWords.of(context)
        val name = lead.optString("name", "").ifBlank { w["client"] ?: "عميل" }
        val lines = ArrayList<String>()
        lead.optString("doctorName", "").takeIf { it.isNotBlank() && it != "null" }?.let { lines.add("${w["unit"]}: $it") }
        lead.optString("campaignName", "").takeIf { it.isNotBlank() && it != "null" }?.let { lines.add("${w["campaign"]}: $it") }
        if (!lead.optBoolean("mine", true)) lines.add("ليس في قائمتك")
        val text = lines.joinToString(" · ").ifBlank { "${w["lead"]} مسجّل في النظام" }
        CallerOverlay.show(context, name, text, lead.optLong("id", 0L))
    }

    private fun cancel(context: Context) {
        CallerOverlay.hide(context)
        try {
            (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).deleteNotificationChannel(OLD_CHANNEL_ID)
        } catch (e: Exception) {
        }
    }

    /** The rep's private numbers, by their last nine digits as the app keeps them (CallPrivacy). */
    private fun isPrivate(context: Context, key: String): Boolean {
        val raw = context.getSharedPreferences(FLUTTER_PREFS, Context.MODE_PRIVATE).getString("flutter.private_numbers_csv", null) ?: return false
        val nine = if (key.length > 9) key.substring(key.length - 9) else key
        return raw.split(',').any { it.trim() == nine }
    }

    /** The number's last ten digits (Arabic-Indic read as 0-9): 01228490808 and +201228490808 are one number. */
    private fun key(phone: String): String {
        val d = phone.mapNotNull { c -> Character.digit(c, 10).takeIf { it >= 0 }?.let { '0' + it } }.joinToString("")
        return if (d.length > 10) d.substring(d.length - 10) else d
    }

    /** Keeps the newest answers of the last week only. */
    private fun prune(cache: android.content.SharedPreferences) {
        val now = System.currentTimeMillis()
        val all = cache.all.mapNotNull { (k, v) ->
            val at = try {
                JSONObject(v as String).optLong("at", 0L)
            } catch (e: Exception) {
                0L
            }
            k to at
        }
        val drop = all.filter { it.second < now - CACHE_DAYS_MS }.map { it.first } +
            all.filter { it.second >= now - CACHE_DAYS_MS }.sortedByDescending { it.second }.drop(CACHE_MAX).map { it.first }
        if (drop.isEmpty()) return
        val e = cache.edit()
        drop.forEach { e.remove(it) }
        e.apply()
    }

    private fun get(url: String, token: String): String {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            // the ring lasts seconds: a slow answer is no use
            conn.connectTimeout = 4_000
            conn.readTimeout = 4_000
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.setRequestProperty("Accept", "application/json")
            val code = conn.responseCode
            if (code !in 200..299) throw java.io.IOException("HTTP $code")
            return conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }
}
