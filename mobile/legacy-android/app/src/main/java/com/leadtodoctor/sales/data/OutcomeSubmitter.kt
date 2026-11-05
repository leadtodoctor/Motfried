package com.leadtodoctor.sales.data

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import com.leadtodoctor.sales.dialer.CallStateMonitor
import kotlinx.coroutines.delay

/**
 * Runs an outcome/booking POST with the call evidence the server insists on.
 *
 * The server only accepts a "responded" outcome (interested, not interested, follow-up)
 * or a booking when *its own* copy of the rep's call log shows a connected call to that
 * number - and that copy is only ever filled by [CallLogSync]. So the sync has to run
 * right before the POST, not just when the Calls tab happens to be opened.
 *
 * The device writes a finished call into its CallLog provider asynchronously, and only
 * once the call has ended - sometimes a couple of seconds after. If the first attempt is
 * refused for lack of evidence, wait, sync again, and try again, a few times with a
 * growing pause. One 1.5-second retry used to be the whole allowance, and a phone that
 * took three seconds told a rep who had genuinely just called that they had not.
 *
 * A rep who genuinely just made the call must never be asked to justify anything, which is
 * why this stays the first attempt: the written-contact path a screen offers afterwards is
 * for the refusal that survives the sync and every retry.
 */
object OutcomeSubmitter {
    /**
     * The waits between attempts. Bounded and short: the rep is watching a spinner, so
     * about eight seconds in the worst case is the ceiling - long enough for every handset
     * seen to have written the row, short enough not to look stuck.
     */
    private val RETRY_DELAYS_MS = longArrayOf(1_000L, 2_000L, 4_000L)

    /** How long to wait for a call that is still up to end before even trying. */
    private const val IDLE_WAIT_MS = 5_000L

    /** After the call ends, the moment the provider needs to write the row. */
    private const val POST_CALL_SETTLE_MS = 800L

    suspend fun <T> withCallEvidence(
        context: Context,
        token: String,
        session: SessionStore,
        /**
         * Non-null on the second attempt, once the rep has said the client answered in
         * writing. There is no call to go looking for then, so neither sync nor retry runs
         * and the POST carries the evidence itself.
         */
        written: WrittenContact? = null,
        post: suspend (WrittenContact?) -> T,
    ): T {
        if (written != null) return post(written)

        // Nothing is in the call log while the call is still connected, so there is no
        // point asking the server before it ends. Returns at once when the rep is already
        // off the phone, which is the ordinary case.
        awaitCallFinished(context)

        CallLogSync.sync(context, token, session)
        var lastRefusal = try {
            return post(null)
        } catch (e: ApiException) {
            if (!e.needsRealCall) throw e
            e
        }

        for (waitMs in RETRY_DELAYS_MS) {
            delay(waitMs)
            CallLogSync.sync(context, token, session)
            try {
                return post(null)
            } catch (e: ApiException) {
                if (!e.needsRealCall) throw e
                lastRefusal = e
            }
        }
        // Out of attempts: the screen takes it from here and offers the written-contact
        // path, carrying the server's own refusal so the offer matches what it allows.
        throw lastRefusal
    }

    /**
     * Waits out a call that is still in progress, plus the moment the provider takes to
     * write the row afterwards. Silent no-op without READ_PHONE_STATE - the retries below
     * still cover that phone, this only makes the first attempt land at the right moment.
     */
    private suspend fun awaitCallFinished(context: Context) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_PHONE_STATE) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val wasBusy = CallStateMonitor(context).awaitIdle(IDLE_WAIT_MS)
        if (wasBusy) delay(POST_CALL_SETTLE_MS)
    }
}
