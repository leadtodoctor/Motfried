package com.leadtodoctor.sales.data

import android.content.Context
import com.leadtodoctor.sales.reminders.NewLeadsScheduler
import com.leadtodoctor.sales.reminders.ReminderDigestScheduler
import com.leadtodoctor.sales.reminders.ReminderScheduler
import com.leadtodoctor.sales.reminders.ReminderStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Everything that has to happen when a session ends - by the rep signing out or by the
 * server revoking the token. One place, so the two paths cannot drift.
 *
 * Besides the token itself, the phone holds three things that belong to the signed-in
 * rep and not to the device: the two repeating background checks (they call the server
 * with the saved token), the pending follow-up reminders (re-armed on reboot under
 * whoever is signed in next), and the call-log sync watermark (a new rep would otherwise
 * inherit "everything before X is already uploaded"). The work-line choice stays - see
 * [SessionStore.clear].
 */
object Logout {
    /**
     * [notifyServer] is for the rep's own sign-out: the token is revoked on the server
     * before it is forgotten here, so a copy of it stops working too. The 401 path
     * leaves it false - that token is already dead, which is how we got here.
     */
    fun perform(context: Context, session: SessionStore, notifyServer: Boolean = false) {
        val token = session.token
        if (notifyServer && token != null) {
            // Fire and forget, on its own scope: the screen that started this is being
            // torn down, and a server that cannot be reached must not keep the rep signed in.
            CoroutineScope(Dispatchers.IO).launch {
                runCatching { ApiClient.logout(token) }
            }
        }
        ReminderDigestScheduler.cancel(context)
        NewLeadsScheduler.cancel(context)
        for (reminder in ReminderStore.all(context)) {
            ReminderScheduler.cancel(context, reminder.leadId)
        }
        ReminderStore.clear(context)
        CallLogSync.clearWatermark(context)
        LeadCache.clear()
        // Whose leads those were left with the session; what this rep attested to about
        // them must not be shown to the next one signing in on the same phone.
        WrittenContactMemo.clear()
        session.clear()
    }
}
