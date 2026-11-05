package com.leadtodoctor.sales.reminders

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import java.util.Calendar

/**
 * A daily nudge that a rep has reminder calls due today, independent of whether the app
 * is open. Booked appointments can be weeks old by the day they are due, so unlike a
 * follow-up reminder there is no single moment at booking time to schedule an alarm for -
 * this instead re-checks "today's reminders" once a day.
 */
object ReminderDigestScheduler {
    private const val REQUEST_CODE = 9001
    private const val DIGEST_HOUR = 9 // late enough that most reps have already started their day

    fun schedule(context: Context) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pendingIntent = pendingIntent(context)

        val firstTrigger = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, DIGEST_HOUR)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
            // If today's slot already passed, the first firing is tomorrow instead of
            // immediately - avoids an unexpected notification the moment someone logs in
            // mid-afternoon.
            if (timeInMillis <= System.currentTimeMillis()) add(Calendar.DAY_OF_YEAR, 1)
        }

        // Inexact is deliberate: a daily nudge does not need to-the-minute precision, and
        // exact repeating alarms require a system permission this app does not otherwise
        // ask for.
        alarmManager.setInexactRepeating(
            AlarmManager.RTC,
            firstTrigger.timeInMillis,
            AlarmManager.INTERVAL_DAY,
            pendingIntent,
        )
    }

    /** Called on logout, so a signed-out device stops asking the server about a session that no longer exists. */
    fun cancel(context: Context) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        alarmManager.cancel(pendingIntent(context))
    }

    private fun pendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, ReminderDigestReceiver::class.java)
        return PendingIntent.getBroadcast(
            context,
            REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
