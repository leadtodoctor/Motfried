package com.leadtodoctor.sales.reminders

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent

const val EXTRA_LEAD_ID = "lead_id"
const val EXTRA_LEAD_NAME = "lead_name"
const val EXTRA_LEAD_PHONE = "lead_phone"

object ReminderScheduler {

    /** Disarms one lead's reminder. Same request code as [schedule], so the match is exact. */
    fun cancel(context: Context, leadId: Int) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, ReminderReceiver::class.java)
        val pendingIntent = PendingIntent.getBroadcast(
            context,
            leadId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        alarmManager.cancel(pendingIntent)
        ReminderStore.remove(context, leadId)
    }

    fun schedule(context: Context, leadId: Int, leadName: String, leadPhone: String, triggerAtMillis: Long) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            putExtra(EXTRA_LEAD_ID, leadId)
            putExtra(EXTRA_LEAD_NAME, leadName)
            putExtra(EXTRA_LEAD_PHONE, leadPhone)
        }
        val pendingIntent = PendingIntent.getBroadcast(
            context,
            leadId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        // Inexact-while-idle: a few minutes of slack is fine for a sales follow-up
        // and avoids needing the special "exact alarms" system permission.
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pendingIntent)
        // AlarmManager forgets every alarm on reboot - this is the only record that lets
        // BootRestoreReceiver re-arm it afterwards.
        ReminderStore.save(context, leadId, leadName, leadPhone, triggerAtMillis)
    }
}
