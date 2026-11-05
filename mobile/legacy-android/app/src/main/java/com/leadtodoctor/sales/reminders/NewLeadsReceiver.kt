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
import com.leadtodoctor.sales.data.DailyStatsSync
import com.leadtodoctor.sales.data.SessionStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

private const val NEW_LEADS_NOTIFICATION_ID = 9003

/**
 * "Have leads arrived since I last looked?" - one check, run from two places: the
 * half-hourly alarm below, and the moment the app opens (MainActivity), because opening
 * the app is when a rep most wants to hear it and the alarm can be half an hour behind.
 *
 * This is NOT push - there is no Firebase/FCM in this app, and adding one is a separate
 * decision (a Firebase project, credentials, a server-side sender) that has not been
 * made. Android may delay or skip the alarm under battery optimisation or after a
 * force-stop; true push has neither limitation, this does.
 */
object NewLeadsCheck {
    suspend fun run(context: Context) {
        val session = SessionStore(context)
        // The day's call count rides on the same tick, so the dashboard sees a rep's day
        // without the rep opening the app - whether or not notifications are allowed.
        DailyStatsSync.pushToday(context, session)

        val hasPermission = ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        if (!hasPermission) return

        val token = session.token ?: return
        try {
            val status = ApiClient.getClaimStatus(token)
            val last = session.lastKnownAvailableLeads
            if (last >= 0 && status.totalAvailable > last) {
                notify(context, status.totalAvailable - last, status.totalAvailable)
            }
            session.lastKnownAvailableLeads = status.totalAvailable
        } catch (e: Exception) {
            // No network or an expired session: skip this tick, try again next time.
        }
    }

    private fun notify(context: Context, arrived: Int, totalAvailable: Int) {
        val openAppIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentIntent = PendingIntent.getActivity(
            context,
            NEW_LEADS_NOTIFICATION_ID,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notification = NotificationCompat.Builder(context, REMINDER_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle("وصلت ليدز جديدة")
            .setContentText("$arrived ليد جديدة - إجمالي $totalAvailable في انتظارك")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .build()

        // Checked again here, beside the call: the caller's check is what actually gates
        // this, but lint (and a future caller) cannot see that from inside this function.
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        NotificationManagerCompat.from(context).notify(NEW_LEADS_NOTIFICATION_ID, notification)
    }
}

/** The half-hourly alarm's receiver - see [NewLeadsScheduler]. */
class NewLeadsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        // A BroadcastReceiver's onReceive must return quickly and the process can be
        // killed right after - goAsync() keeps it alive long enough for the one network
        // call to finish before the system reclaims it.
        val pendingResult = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                NewLeadsCheck.run(context)
            } finally {
                pendingResult.finish()
            }
        }
    }
}
