package com.motfried.sales

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.TelephonyManager
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.WorkManager
import java.util.concurrent.TimeUnit

/**
 * Hears the phone go back to idle after a call (rung or answered) and asks SyncWorker for a one-off run a few
 * seconds later, once Android has written the call to its log: it uploads the call and, if the number is a lead and
 * the app is not on screen, notifies "مكالمة مع ‹الاسم› — سجّل النتيجة". The broadcast comes twice on some phones
 * (with and without the number), so only the change of state counts.
 */
class CallEndReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
        val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return
        val prefs = context.getSharedPreferences("motfried_native", Context.MODE_PRIVATE)
        val previous = prefs.getString("callState", TelephonyManager.EXTRA_STATE_IDLE)
        // the lead's name over the call (CallerId.kt), also on the repeated broadcast that brings the ringing number
        try {
            @Suppress("DEPRECATION")
            CallerId.onPhoneState(this, context, state, previous, intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER), intent)
        } catch (e: Exception) {
        }
        if (state == previous) return
        prefs.edit().putString("callState", state).apply()
        recordPhoneState(context, state, previous)
        if (state != TelephonyManager.EXTRA_STATE_IDLE) return
        // after a call (OFFHOOK) and after an incoming ring nobody took (RINGING: missed or rejected), so its ring is known too
        if (previous == TelephonyManager.EXTRA_STATE_OFFHOOK || previous == TelephonyManager.EXTRA_STATE_RINGING) recordCallEnd(context)
        try {
            val request = OneTimeWorkRequest.Builder(SyncWorker::class.java)
                .setInitialDelay(4, TimeUnit.SECONDS)
                .setInputData(Data.Builder().putString(SyncWorker.MODE, SyncWorker.MODE_AFTER_CALL).build())
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork("motfried-after-call", ExistingWorkPolicy.REPLACE, request)
        } catch (e: Exception) {
            // WorkManager not ready: the periodic run uploads the call anyway
        }
    }

    /**
     * Whether a call is going on, since when, and when the phone last went idle, in the Flutter preferences: the call-log
     * upload (the app's DeviceCalls.sync and SyncWorker) reaches back to the start of a call that was going on when the
     * previous upload ran, and otherwise sends only the last couple of minutes again.
     */
    private fun recordPhoneState(context: Context, state: String, previous: String?) {
        val now = System.currentTimeMillis()
        val e = context.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE).edit()
        e.putString("flutter.phoneState", if (state == TelephonyManager.EXTRA_STATE_IDLE) "IDLE" else "BUSY")
        if (state == TelephonyManager.EXTRA_STATE_IDLE) e.putLong("flutter.callIdleAt", now)
        else if (previous == null || previous == TelephonyManager.EXTRA_STATE_IDLE) e.putLong("flutter.callBusySince", now)
        e.apply()
    }

    /**
     * When the phone went idle after a call or a missed ring: the call log has the start and the time connected but not
     * the end, so the ring (dial to answer, or the whole ring of a call nobody answered) is worked out from this. Kept in the Flutter preferences file, last two days only.
     */
    private fun recordCallEnd(context: Context) {
        val prefs = context.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE)
        val now = System.currentTimeMillis()
        val kept = (prefs.getString("flutter.call_ends_csv", "") ?: "")
            .split(',').mapNotNull { it.trim().toLongOrNull() }
            .filter { it > now - 2 * 24 * 3600 * 1000L }
            .takeLast(300)
        prefs.edit().putString("flutter.call_ends_csv", (kept + now).joinToString(",")).apply()
    }
}
