package com.leadtodoctor.sales.dialer

import android.content.Context
import android.content.SharedPreferences
import java.util.Calendar

/**
 * How long the phone rang before an outgoing call was answered.
 *
 * Android's call log cannot answer this. `CallLog.Calls.DURATION` is time *connected*,
 * and there is no column for the ringing that preceded it — so it is unrecoverable after
 * the fact for any call, including ones already made. The only way to get it is to time
 * the gap live, which is what the auto-dialer does: it already watches the call state
 * transition from placed, through ringing, to connected.
 *
 * That means the figure covers **calls placed through the auto-dialer only**. A call
 * dialled by hand from the phone's own dialer is never seen, so it contributes nothing
 * rather than a wrong zero. The daily sync sends a total and a sample count so the
 * dashboard can show a true average over the calls that were actually measured.
 */
object RingTimeTracker {

    private const val FILE_NAME = "ring_times"
    private const val KEY_DATE = "date"
    private const val KEY_TOTAL = "total_seconds"
    private const val KEY_SAMPLES = "sample_count"

    /** Anything longer than this is a rep who walked away, not a ring. */
    private const val MAX_PLAUSIBLE_RING_SECONDS = 120L

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(FILE_NAME, Context.MODE_PRIVATE)

    private fun today(): String {
        val c = Calendar.getInstance()
        return "%04d-%02d-%02d".format(c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))
    }

    /**
     * Records one measured ring. Values outside a plausible range are dropped rather than
     * clamped: a bad sample would skew the average, and an absent one only makes it rest
     * on fewer calls.
     */
    fun record(context: Context, ringMillis: Long) {
        val seconds = ringMillis / 1000
        if (seconds <= 0 || seconds > MAX_PLAUSIBLE_RING_SECONDS) return

        val p = prefs(context)
        // Counters reset on the first record of a new day, so yesterday's ringing never
        // leaks into today's average.
        val stored = p.getString(KEY_DATE, null)
        val fresh = stored != today()
        val total = if (fresh) 0L else p.getLong(KEY_TOTAL, 0L)
        val samples = if (fresh) 0 else p.getInt(KEY_SAMPLES, 0)

        p.edit()
            .putString(KEY_DATE, today())
            .putLong(KEY_TOTAL, total + seconds)
            .putInt(KEY_SAMPLES, samples + 1)
            .apply()
    }

    /** Today's totals, or zeroes if nothing was measured today. */
    fun today(context: Context): Pair<Long, Int> {
        val p = prefs(context)
        if (p.getString(KEY_DATE, null) != today()) return 0L to 0
        return p.getLong(KEY_TOTAL, 0L) to p.getInt(KEY_SAMPLES, 0)
    }
}
