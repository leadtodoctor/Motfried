package com.leadtodoctor.sales.dialer

import android.content.Context
import android.os.Build
import android.telephony.PhoneStateListener
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

enum class CallState { IDLE, RINGING, IN_CALL }

private fun Int.toCallState(): CallState = when (this) {
    TelephonyManager.CALL_STATE_RINGING -> CallState.RINGING
    TelephonyManager.CALL_STATE_OFFHOOK -> CallState.IN_CALL
    else -> CallState.IDLE
}

/** Emits call state changes. Caller must already hold READ_PHONE_STATE. */
class CallStateMonitor(private val context: Context) {
    private val telephonyManager =
        context.getSystemService(Context.TELEPHONY_SERVICE) as TelephonyManager

    /**
     * Suspends until the phone is out of a call, and says whether it had to wait.
     *
     * Android writes a call into the CallLog provider when the call *ends*, so an outcome
     * submitted while the rep is still connected - or in the instant after they hang up -
     * looks to the server like a call that never happened. Both listeners below report the
     * current state as soon as they are registered, so this returns immediately in the
     * normal case (the rep is already off the phone) and only actually waits when there is
     * something to wait for. Bounded by [timeoutMs]: a rep must never be left staring at a
     * spinner because a device did not report a state change.
     *
     * Returns true when the phone was busy and then went idle - the caller's cue to give
     * the provider a moment to write the row before reading it.
     */
    suspend fun awaitIdle(timeoutMs: Long): Boolean {
        var wasBusy = false
        return try {
            withTimeoutOrNull(timeoutMs) {
                observe().first { state ->
                    if (state == CallState.IDLE) true else { wasBusy = true; false }
                }
            }
            wasBusy
        } catch (_: SecurityException) {
            // READ_PHONE_STATE was pulled between the check and here; nothing to wait on.
            false
        } catch (_: Exception) {
            false
        }
    }

    fun observe(): Flow<CallState> = callbackFlow {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val callback = object : TelephonyCallback(), TelephonyCallback.CallStateListener {
                override fun onCallStateChanged(state: Int) {
                    trySend(state.toCallState())
                }
            }
            telephonyManager.registerTelephonyCallback(context.mainExecutor, callback)
            awaitClose { telephonyManager.unregisterTelephonyCallback(callback) }
        } else {
            @Suppress("DEPRECATION")
            val listener = object : PhoneStateListener() {
                override fun onCallStateChanged(state: Int, phoneNumber: String?) {
                    trySend(state.toCallState())
                }
            }
            @Suppress("DEPRECATION")
            telephonyManager.listen(listener, PhoneStateListener.LISTEN_CALL_STATE)
            awaitClose {
                @Suppress("DEPRECATION")
                telephonyManager.listen(listener, PhoneStateListener.LISTEN_NONE)
            }
        }
    }
}
