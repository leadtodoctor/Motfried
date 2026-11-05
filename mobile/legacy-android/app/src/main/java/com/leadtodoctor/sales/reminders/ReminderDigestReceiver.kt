package com.leadtodoctor.sales.reminders

import android.Manifest
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.leadtodoctor.sales.MainActivity
import com.leadtodoctor.sales.R
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.SessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

private const val DIGEST_NOTIFICATION_ID = 9002

/**
 * Fires once a day (see [ReminderDigestScheduler]) and tells the rep what is waiting:
 * today's booking reminder calls **and** leads that have run past their follow-up window.
 *
 * It covered only bookings at first, which meant a rep with nothing booked today was told
 * there was nothing to do while overdue leads went untouched. Both counts come from one
 * endpoint now, so the notification cannot report half the work.
 */
class ReminderDigestReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val hasPermission = ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        if (!hasPermission) return

        val token = SessionStore(context).token ?: return

        // A BroadcastReceiver's onReceive must return quickly and the process can be
        // killed right after - goAsync() keeps it alive long enough for this one network
        // call to finish before the system reclaims it.
        val pendingResult = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                // The four groups the follow-ups screen shows, so the notification and the
                // screen can never disagree about what is waiting. It used to report only
                // bookings and a single "overdue" number, which is how a rep could be told
                // there was nothing to do while leads they had never called sat untouched.
                val counts = ApiClient.getFollowUpCounts(token)
                // What is actually owed this morning, not the size of the bookings tab: a
                // rep with forty future appointments is not told she has forty calls.
                val owed = counts.scheduled + counts.reminderCallsDue + counts.messagesPending + counts.untouched + counts.planFollowupsDue + counts.attendanceOwed
                if (owed > 0) notify(context, counts)
            } catch (e: Exception) {
                // Best-effort: no network or an expired session just means no notification
                // today, not a crash. The rep still sees the same list once they open the
                // app, since the reminders screen re-derives it from the server itself.
            } finally {
                pendingResult.finish()
            }
        }
    }

    private fun notify(context: Context, counts: com.leadtodoctor.sales.data.FollowUpCounts) {
        val openAppIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentIntent = PendingIntent.getActivity(
            context,
            DIGEST_NOTIFICATION_ID,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        // Named separately rather than summed: they are different jobs with different
        // urgency, and a rep needs to know which of them is waiting.
        val parts = mutableListOf<String>()
        // The owner's day (2026-09-17): the reminder CALL goes out the day before the visit,
        // and on the morning of the visit the clients who confirmed get a WhatsApp reminder.
        if (counts.messagesPending > 0) parts.add("${counts.messagesPending} رسالة واتساب لعملاء أكدوا وحجزهم النهاردة")
        if (counts.attendanceOwed > 0) parts.add("${counts.attendanceOwed} حجز عدّى ميعاده ومتسجلش كشف ولا مجاش")
        if (counts.reminderCallsDue > 0) parts.add("${counts.reminderCallsDue} مكالمة تذكير لحجوزات النهاردة وبكرة")
        if (counts.scheduled > 0) parts.add("${counts.scheduled} متابعة لاحقة")
        if (counts.untouched > 0) parts.add("${counts.untouched} ليد محدش كلمها")
        if (counts.planFollowupsDue > 0) parts.add("${counts.planFollowupsDue} حالة كشفت ولسه مبدأتش الخطة - ميعاد متابعتها جه")

        val notification = NotificationCompat.Builder(context, REMINDER_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle("عندك شغل مستني النهاردة")
            .setContentText(parts.joinToString(" و "))
            .setStyle(NotificationCompat.BigTextStyle().bigText(parts.joinToString("\n")))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .build()

        // Checked again here, beside the call: the caller's check is what actually gates
        // this, but lint (and a future caller) cannot see that from inside this function.
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        NotificationManagerCompat.from(context).notify(DIGEST_NOTIFICATION_ID, notification)
    }
}
