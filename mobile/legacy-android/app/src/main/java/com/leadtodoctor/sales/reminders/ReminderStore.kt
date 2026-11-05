package com.leadtodoctor.sales.reminders

import android.content.Context
import org.json.JSONObject

private const val PREFS_NAME = "scheduled_reminders"

/**
 * Mirrors every reminder handed to [ReminderScheduler] in SharedPreferences, keyed by lead id.
 *
 * AlarmManager alarms do not survive a reboot - Android clears them all - and this app has
 * no other record of what a rep scheduled. Without this store, a "follow-up later" reminder
 * silently vanishes if the phone restarts before it fires. [BootRestoreReceiver] reads this
 * back to re-arm everything still pending.
 */
object ReminderStore {

    fun save(context: Context, leadId: Int, leadName: String, leadPhone: String, triggerAtMillis: Long) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val entry = JSONObject()
            .put("leadName", leadName)
            .put("leadPhone", leadPhone)
            .put("triggerAtMillis", triggerAtMillis)
        prefs.edit().putString(leadId.toString(), entry.toString()).apply()
    }

    fun remove(context: Context, leadId: Int) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit().remove(leadId.toString()).apply()
    }

    /** Drops every pending entry. Pair with cancelling their alarms - see [com.leadtodoctor.sales.data.Logout]. */
    fun clear(context: Context) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().clear().apply()
    }

    data class PendingReminder(val leadId: Int, val leadName: String, val leadPhone: String, val triggerAtMillis: Long)

    fun all(context: Context): List<PendingReminder> {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.all.mapNotNull { (key, value) ->
            val leadId = key.toIntOrNull() ?: return@mapNotNull null
            val json = (value as? String)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return@mapNotNull null
            PendingReminder(
                leadId = leadId,
                leadName = json.optString("leadName", "عميل"),
                leadPhone = json.optString("leadPhone", ""),
                triggerAtMillis = json.optLong("triggerAtMillis"),
            )
        }
    }
}
