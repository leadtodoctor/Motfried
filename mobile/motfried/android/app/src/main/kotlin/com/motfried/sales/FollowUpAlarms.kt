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
import androidx.work.OneTimeWorkRequest
import androidx.work.WorkManager
import org.json.JSONArray
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/**
 * An alarm at the exact minute of each follow-up the rep set, like the original app: the 15-minute background check
 * alone could ring up to a quarter of an hour late. The server keeps every follow-up, so the alarms are rebuilt from its
 * list on every background run, when the app opens, after a follow-up is recorded and after the phone restarts; a
 * follow-up removed on the server loses its alarm at the next rebuild. A rep who signs out loses them all.
 */
object FollowUpAlarms {
    private const val PREFS = "motfried_native"
    private const val KEY_SET = "alarmKeys"
    const val EXTRA_LEAD = "leadId"
    const val EXTRA_NAME = "leadName"
    const val EXTRA_PHONE = "leadPhone"
    const val EXTRA_AT = "atMs"

    /** Rebuilds the alarms from the server's list of follow-ups (`items` of /my/followups?kind=scheduled). */
    fun replace(context: Context, items: JSONArray) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val old = prefs.getStringSet(KEY_SET, emptySet()) ?: emptySet()
        val now = System.currentTimeMillis()
        val keep = HashSet<String>()
        for (k in 0 until items.length()) {
            val item = items.optJSONObject(k) ?: continue
            val at = item.optString("at", "")
            if (at.length < 16) continue
            val atMs = try {
                LocalDateTime.parse(at.replace(' ', 'T').removeSuffix("Z")).toInstant(ZoneOffset.UTC).toEpochMilli()
            } catch (e: Exception) {
                continue
            }
            if (atMs <= now) continue
            val leadId = item.optLong("leadId")
            val key = "$leadId@$atMs"
            keep.add(key)
            val intent = Intent(context, FollowUpAlarmReceiver::class.java)
                .putExtra(EXTRA_LEAD, leadId)
                .putExtra(EXTRA_NAME, item.optString("leadName", ""))
                .putExtra(EXTRA_PHONE, item.optString("leadPhone", ""))
                .putExtra(EXTRA_AT, atMs)
            val pi = PendingIntent.getBroadcast(context, key.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            try {
                if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
                } else {
                    // without the exact-alarm grant Android may move it by a few minutes; still far better than polling
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
                }
            } catch (e: Exception) {
                // a phone refusing alarms: the background check still notifies around the time
            }
        }
        for (key in old - keep) cancelKey(context, am, key)
        prefs.edit().putStringSet(KEY_SET, keep).apply()
    }

    /** Signing out: no alarm of this account rings on the phone afterwards. */
    fun clear(context: Context) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        for (key in prefs.getStringSet(KEY_SET, emptySet()) ?: emptySet()) cancelKey(context, am, key)
        prefs.edit().remove(KEY_SET).apply()
    }

    private fun cancelKey(context: Context, am: AlarmManager, key: String) {
        val pi = PendingIntent.getBroadcast(
            context, key.hashCode(), Intent(context, FollowUpAlarmReceiver::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_NO_CREATE,
        )
        if (pi != null) {
            am.cancel(pi)
            pi.cancel()
        }
    }
}

/** The follow-up's minute has come: one notification that opens the lead. */
class FollowUpAlarmReceiver : BroadcastReceiver() {
    companion object {
        const val CHANNEL = "followup_calls"
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val leadId = intent.getLongExtra(FollowUpAlarms.EXTRA_LEAD, 0L)
        val atMs = intent.getLongExtra(FollowUpAlarms.EXTRA_AT, 0L)
        val key = "$leadId@$atMs"
        // the background check uses the same key, so the rep hears of a follow-up once
        val prefs = context.getSharedPreferences("motfried_native", Context.MODE_PRIVATE)
        val notified = HashSet(prefs.getStringSet("notified", emptySet()) ?: emptySet())
        if (key in notified) return
        notified.add(key)
        prefs.edit().putStringSet("notified", notified).apply()

        val w = CompanyWords.of(context)
        val name = intent.getStringExtra(FollowUpAlarms.EXTRA_NAME).orEmpty().ifBlank { w["client"] ?: "عميل" }
        val phone = intent.getStringExtra(FollowUpAlarms.EXTRA_PHONE).orEmpty()
        val time = java.time.Instant.ofEpochMilli(atMs).atZone(ZoneId.of("Africa/Cairo"))
            .format(DateTimeFormatter.ofPattern("h:mm a")).replace("AM", "ص").replace("PM", "م")
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        // a channel of its own, at high importance, so the call the client asked for drops down over the screen and
        // sounds (a channel's importance cannot be raised once made, hence the new id)
        if (nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "مواعيد الاتصال", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "تنبيه في اليوم والساعة اللذين طلب العميل أن تتصل به فيهما"
            })
        }
        val launch = Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (leadId > 0) launch.putExtra(MainActivity.EXTRA_LEAD, leadId)
        val open = PendingIntent.getActivity(context, key.hashCode(), launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val text = "حان موعد الاتصال الذي حدّدته الساعة $time" +
            (if (phone.isNotBlank()) " على الرقم $phone" else "") + ". اضغط لفتح ملفه والاتصال به."
        val n = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("اتصل الآن بـ$name")
            .setCategory(Notification.CATEGORY_REMINDER)
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        nm.notify(key.hashCode(), n)
    }
}

/** After a restart Android has forgotten every alarm: one background run rebuilds them from the server. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != "android.intent.action.QUICKBOOT_POWERON") return
        try {
            WorkEndAlarm.rearm(context) // today's warning before closing time, kept on the phone
        } catch (e: Exception) {
        }
        try {
            WorkManager.getInstance(context).enqueue(OneTimeWorkRequest.Builder(SyncWorker::class.java).build())
        } catch (e: Exception) {
            // the periodic run (restored by WorkManager) rebuilds them anyway
        }
    }
}
