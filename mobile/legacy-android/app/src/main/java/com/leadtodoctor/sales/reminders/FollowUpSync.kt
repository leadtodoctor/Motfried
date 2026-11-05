package com.leadtodoctor.sales.reminders

import android.content.Context
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.CAIRO_ZONE
import com.leadtodoctor.sales.data.FollowUpKind
import com.leadtodoctor.sales.data.parseUtcStampMillis
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.LocalDate

/**
 * Re-arms local alarms from the server's list of scheduled follow-ups.
 *
 * A follow-up used to exist only as an AlarmManager alarm plus its SharedPreferences
 * mirror, both of which logout wipes - so a reminder a rep set on Sunday was gone after a
 * sign-out, a reinstall, or a move to a new phone, with nothing anywhere to say one had
 * ever been set. Every scheduled follow-up is also a `reminders` row on the server
 * (the follow-up outcome writes it at the moment the rep picks the time), so the server
 * is the record and this pulls it back down.
 *
 * The alarm is now only a convenience on top of that record. If a Samsung battery
 * optimiser kills the alarm - the other half of the reported problem - the follow-ups
 * screen still lists the reminder, because that screen reads the server, not this.
 *
 * Idempotent: [ReminderScheduler.schedule] keys its PendingIntent on the lead id, so
 * re-arming something already armed replaces it with itself.
 */
object FollowUpSync {

    /**
     * Enough to cover a rep's real book without pinning hundreds of alarms on a phone that
     * clears them on every reboot anyway. Anything past this still shows on the screen.
     */
    private const val MAX_RESTORED = 50

    /**
     * Best-effort - a failure just means no alarms this time, never a crash or a blocked
     * screen. A 401 has already raised [com.leadtodoctor.sales.data.SessionEvents] inside
     * ApiClient before it reaches the catch here, so the session still gets handled.
     */
    suspend fun restore(context: Context, token: String) = withContext(Dispatchers.IO) {
        try {
            val items = ApiClient.getFollowUps(
                token,
                FollowUpKind.SCHEDULED,
                // From today's Cairo day forward: a reminder whose moment has already gone
                // has nothing left to fire, and re-arming it would ring for a moment the
                // rep has already lived through.
                from = LocalDate.now(CAIRO_ZONE).toString(),
                limit = MAX_RESTORED,
            )
            val now = System.currentTimeMillis()
            for (item in items) {
                val triggerAt = parseUtcStampMillis(item.at) ?: continue
                if (triggerAt <= now) continue
                ReminderScheduler.schedule(context, item.leadId, item.leadName, item.leadPhone, triggerAt)
            }
        } catch (_: Exception) {
        }
    }
}
