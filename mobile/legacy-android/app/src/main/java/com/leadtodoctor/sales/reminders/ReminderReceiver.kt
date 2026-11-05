package com.leadtodoctor.sales.reminders

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import android.Manifest
import android.content.pm.PackageManager
import com.leadtodoctor.sales.MainActivity
import com.leadtodoctor.sales.R

const val REMINDER_CHANNEL_ID = "follow_up_reminders"

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val leadId = intent.getIntExtra(EXTRA_LEAD_ID, -1)
        val leadName = intent.getStringExtra(EXTRA_LEAD_NAME) ?: "عميل"
        val leadPhone = intent.getStringExtra(EXTRA_LEAD_PHONE) ?: ""
        ReminderStore.remove(context, leadId)

        val hasPermission = ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        if (!hasPermission) return

        // Carries the lead, so the tap lands on that client's own screen rather than the
        // home tab with the rep left to find them.
        val openAppIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra(EXTRA_LEAD_ID, leadId)
        }
        val contentIntent = PendingIntent.getActivity(
            context,
            leadId,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notification = NotificationCompat.Builder(context, REMINDER_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle("متابعة مجدولة: $leadName")
            .setContentText("$leadPhone — حان وقت الاتصال")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .build()

        NotificationManagerCompat.from(context).notify(leadId, notification)
    }
}
