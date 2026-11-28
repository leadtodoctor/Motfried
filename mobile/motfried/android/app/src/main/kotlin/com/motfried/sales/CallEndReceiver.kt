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
        if (state == previous) return
        prefs.edit().putString("callState", state).apply()
        if (state != TelephonyManager.EXTRA_STATE_IDLE) return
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
}
