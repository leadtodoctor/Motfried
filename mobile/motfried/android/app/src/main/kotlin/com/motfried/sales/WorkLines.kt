package com.motfried.sales

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.provider.CallLog
import android.telecom.TelecomManager
import android.telephony.PhoneStateListener
import android.telephony.SubscriptionInfo
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * The SIM lines the rep allowed the app to read (WorkLineScreen): one of them, or both. Android's permission covers the
 * whole phone, so keeping to these lines is the app's own work: the call log is asked for their rows only, and a ringing
 * call is looked at only once it is known to be on one of them.
 */
object WorkLines {
    private const val TRIES = 6
    private const val TRY_EVERY_MS = 300L

    /** The chosen lines, each as the call log names it (PHONE_ACCOUNT_ID); empty when none was chosen yet. */
    fun chosen(prefs: SharedPreferences): List<String> =
        prefs.getString("flutter.workLine", null)?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() } ?: emptyList()

    /** The call log's condition for [lines], one "?" for each. */
    fun where(lines: List<String>): String = "${CallLog.Calls.PHONE_ACCOUNT_ID} IN (${lines.joinToString(",") { "?" }})"

    /**
     * Whether the call going on is on one of [lines]. The PHONE_STATE broadcast never says which SIM it is about (Android
     * sends the SIM in a broadcast of its own that apps do not get), so each SIM is asked for its state. False when the
     * phone does not tell: a call that may be on the personal line is left alone. Waits a little, so never on the main
     * thread. [ringing]: the broadcast was a ring, and not a call answered.
     */
    @SuppressLint("MissingPermission")
    fun carryCall(context: Context, lines: List<String>, ringing: Boolean): Boolean {
        if (lines.isEmpty()) return false
        if (context.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) return false
        return try {
            val sims = (context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as SubscriptionManager).activeSubscriptionInfoList.orEmpty()
            if (sims.isEmpty()) return false
            val allowed = subscriptions(context, sims, lines)
            // every SIM is allowed: no need to know which one (the second case: the log names the lines its own way)
            if (allowed.size == sims.size || (allowed.isEmpty() && lines.size > 1 && lines.size >= sims.size)) return true
            if (allowed.isEmpty()) return false
            for (i in 0 until TRIES) {
                if (i > 0) Thread.sleep(TRY_EVERY_MS)
                val states = sims.associate { it.subscriptionId to callState(context, it.subscriptionId) }
                val ring = states.filterValues { it == TelephonyManager.CALL_STATE_RINGING }.keys
                if (ring.isNotEmpty()) return allowed.containsAll(ring)
                // a ring not seen yet may be a second call during one on the other SIM; later it was simply answered
                val busy = states.filterValues { it == TelephonyManager.CALL_STATE_OFFHOOK }.keys
                if (busy.isNotEmpty() && (!ringing || i >= 2)) return allowed.containsAll(busy)
            }
            false
        } catch (e: Exception) {
            false
        }
    }

    /** The subscription ids of [lines] among [sims]. */
    @SuppressLint("MissingPermission")
    private fun subscriptions(context: Context, sims: List<SubscriptionInfo>, lines: List<String>): Set<Int> {
        val active = sims.map { it.subscriptionId }.toSet()
        if (Build.VERSION.SDK_INT >= 30) {
            val telecom = context.getSystemService(Context.TELECOM_SERVICE) as TelecomManager
            val telephony = context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager
            val found = telecom.callCapablePhoneAccounts.filter { it.id in lines }.map { telephony.getSubscriptionId(it) }.filter { it in active }.toSet()
            if (found.isNotEmpty()) return found
        }
        // before Android 11 the line's id is the SIM's serial number on most phones, or its subscription id
        @Suppress("DEPRECATION")
        return sims.filter { s -> s.subscriptionId.toString() in lines || (!s.iccId.isNullOrBlank() && s.iccId in lines) }.map { it.subscriptionId }.toSet()
    }

    @SuppressLint("MissingPermission")
    private fun callState(context: Context, subscription: Int): Int {
        val telephony = (context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager).createForSubscriptionId(subscription)
        return if (Build.VERSION.SDK_INT >= 31) telephony.callStateForSubscription else heardState(telephony, subscription)
    }

    private val heard = ConcurrentHashMap<Int, Int>()

    /** Before Android 12 a SIM's own state is told only to a listener, which hears the current one as soon as it listens. */
    @Suppress("DEPRECATION")
    private fun heardState(telephony: TelephonyManager, subscription: Int): Int {
        heard.remove(subscription)
        val thread = HandlerThread("work-lines").apply { start() }
        val told = CountDownLatch(1)
        var listener: PhoneStateListener? = null
        Handler(thread.looper).post {
            try {
                listener = object : PhoneStateListener() {
                    override fun onCallStateChanged(state: Int, phoneNumber: String?) {
                        heard[subscription] = state
                        told.countDown()
                    }
                }
                telephony.listen(listener, PhoneStateListener.LISTEN_CALL_STATE)
            } catch (e: Exception) {
                told.countDown()
            }
        }
        told.await(500, TimeUnit.MILLISECONDS)
        try {
            listener?.let { telephony.listen(it, PhoneStateListener.LISTEN_NONE) }
        } catch (e: Exception) {
        }
        thread.quitSafely()
        return heard[subscription] ?: TelephonyManager.CALL_STATE_IDLE
    }
}
