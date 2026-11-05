package com.leadtodoctor.sales.reminders

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent

/**
 * Repeats [NewLeadsReceiver] roughly every 30 minutes - the interim stand-in for a real
 * push notification, see that class's doc for why. Started alongside the daily reminder
 * digest and stopped on the same triggers (fresh login, logout).
 */
object NewLeadsScheduler {
    private const val REQUEST_CODE = 9004

    fun schedule(context: Context) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pendingIntent = pendingIntent(context)

        // Inexact, same reasoning as the digest: a 30-minute nudge does not need to-the-
        // minute precision, and exact repeating alarms need a permission this app does
        // not otherwise ask for.
        alarmManager.setInexactRepeating(
            AlarmManager.RTC,
            System.currentTimeMillis() + AlarmManager.INTERVAL_HALF_HOUR,
            AlarmManager.INTERVAL_HALF_HOUR,
            pendingIntent,
        )
    }

    /** Called on logout, so a signed-out device stops asking the server about a session that no longer exists. */
    fun cancel(context: Context) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        alarmManager.cancel(pendingIntent(context))
    }

    private fun pendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, NewLeadsReceiver::class.java)
        return PendingIntent.getBroadcast(
            context,
            REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
