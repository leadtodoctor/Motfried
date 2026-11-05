package com.leadtodoctor.sales.reminders

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.leadtodoctor.sales.data.SessionStore

/**
 * Re-arms every "follow-up later" reminder after a reboot (and after an app update, which
 * clears alarms the same way). Without this, [ReminderScheduler.schedule] alarms - the only
 * thing tracking a rep's own "call this lead later" reminders - just disappear the moment
 * the phone restarts, with nothing anywhere to show one was ever set.
 */
class BootRestoreReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return

        for (reminder in ReminderStore.all(context)) {
            // A reminder that was already due while the phone was off still deserves to
            // fire - just as soon as possible instead of being lost.
            val triggerAt = if (reminder.triggerAtMillis <= System.currentTimeMillis()) {
                System.currentTimeMillis() + 5_000
            } else {
                reminder.triggerAtMillis
            }
            ReminderScheduler.schedule(context, reminder.leadId, reminder.leadName, reminder.leadPhone, triggerAt)
        }

        // The half-hourly new-leads check and the 09:00 digest are repeating alarms, and a
        // reboot clears those too. Re-arm them for a signed-in device; both schedulers use
        // a fixed request code with FLAG_UPDATE_CURRENT, so doing this again when the app
        // next opens is harmless.
        if (SessionStore(context).token != null) {
            ReminderDigestScheduler.schedule(context)
            NewLeadsScheduler.schedule(context)
        }
    }
}
