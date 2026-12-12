package com.motfried.sales

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

/**
 * One alarm a few minutes before the end of the working hours (lib/core/work_end.dart sets it from the server's
 * callWindow.closesAt, every time the app reads its leads): at closing time the server returns the rep's «لم يرد» leads
 * to the pool, so the rep is told while there is still time to finish. It is set for today only and replaced by the
 * next read, so a day the rep never opens the app (a day off) rings nothing. The app sends the text, so the minutes and
 * the words stay in one place; they are kept here too, to set the alarm again after a restart.
 */
object WorkEndAlarm {
    private const val PREFS = "motfried_native"
    private const val KEY_AT = "workEndAt"
    private const val KEY_CLOSE = "workEndClose"
    private const val KEY_TITLE = "workEndTitle"
    private const val KEY_BODY = "workEndBody"
    private const val KEY_FIRED = "workEndFired"
    private const val REQUEST = 0x5745 // one alarm only: a new one replaces it
    const val CHANNEL_ID = "work_end"
    const val EXTRA_AT = "workEndAt"

    /** Sets the alarm at [atMs] (phone clock), or removes it when [atMs] is not in the future. */
    fun set(context: Context, atMs: Long, closeMs: Long, title: String, body: String) {
        if (atMs <= System.currentTimeMillis()) {
            clear(context)
            return
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putLong(KEY_AT, atMs).putLong(KEY_CLOSE, closeMs).putString(KEY_TITLE, title).putString(KEY_BODY, body)
            .apply()
        arm(context, atMs)
    }

    /** After the phone restarts (Android forgets alarms): the kept one again, if its time is still ahead. */
    fun rearm(context: Context) {
        val atMs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(KEY_AT, 0L)
        if (atMs > System.currentTimeMillis()) arm(context, atMs)
    }

    /** No alarm (signed out, an unrestricted account, or the time has passed). */
    fun clear(context: Context) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = PendingIntent.getBroadcast(
            context, REQUEST, Intent(context, WorkEndAlarmReceiver::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_NO_CREATE,
        )
        if (pi != null) {
            am.cancel(pi)
            pi.cancel()
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .remove(KEY_AT).remove(KEY_CLOSE).remove(KEY_TITLE).remove(KEY_BODY).apply()
    }

    private fun arm(context: Context, atMs: Long) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, WorkEndAlarmReceiver::class.java).putExtra(EXTRA_AT, atMs)
        val pi = PendingIntent.getBroadcast(context, REQUEST, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        try {
            if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
            } else {
                // without the exact-alarm grant Android may move it by a few minutes
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
            }
        } catch (e: Exception) {
            // a phone refusing alarms: the countdown in the app still shows
        }
    }

    /** The alarm rang: one notification, unless it is stale, already shown, or the hours are already over. */
    fun fire(context: Context, atMs: Long) {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val kept = prefs.getLong(KEY_AT, 0L)
        if (kept == 0L || kept != atMs) return // replaced or removed since it was set
        if (prefs.getLong(KEY_FIRED, 0L) == atMs) return
        val closeMs = prefs.getLong(KEY_CLOSE, 0L)
        if (closeMs > 0 && System.currentTimeMillis() >= closeMs) return // rang too late to be of use
        prefs.edit().putLong(KEY_FIRED, atMs).apply()

        val title = prefs.getString(KEY_TITLE, null) ?: "اقترب انتهاء وقت العمل"
        val body = prefs.getString(KEY_BODY, null) ?: "اقترب انتهاء وقت العمل. أنهِ مكالماتك وسجّل نتائجها."
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL_ID, "انتهاء وقت العمل", NotificationManager.IMPORTANCE_HIGH))
        }
        val launch = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val open = PendingIntent.getActivity(context, REQUEST, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val builder = Notification.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setCategory(Notification.CATEGORY_REMINDER)
            .setContentIntent(open)
            .setAutoCancel(true)
        if (closeMs > 0) {
            // the notification shows the minutes left itself and goes away at closing time
            builder.setWhen(closeMs).setUsesChronometer(true)
            builder.setChronometerCountDown(true)
            builder.setTimeoutAfter(closeMs - System.currentTimeMillis())
        }
        nm.notify(REQUEST, builder.build())
    }
}

class WorkEndAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        WorkEndAlarm.fire(context, intent.getLongExtra(WorkEndAlarm.EXTRA_AT, 0L))
    }
}
