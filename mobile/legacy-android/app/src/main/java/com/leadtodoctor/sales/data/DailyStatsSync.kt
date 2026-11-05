package com.leadtodoctor.sales.data

import android.content.Context
import com.leadtodoctor.sales.dialer.RingTimeTracker
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * Sends the phone's own count of calls to the server.
 *
 * The daily target is judged on this report, and the dashboard reads every past day from
 * it, so it has to leave the phone more often than "when the rep opens the report tab":
 * it goes up every time the home screen loads, every half hour from the background
 * check that also looks for new leads, and the moment the target is reached. The first
 * sync of each day also sends the last week, so a day the rep never opened the app on
 * still arrives once they do. Best-effort: a failed sync means the server is a little
 * behind, never an error in the rep's face.
 */
object DailyStatsSync {
    private const val PREFS = "daily_stats_sync"
    private const val KEY_BACKFILLED_ON = "backfilled_on"
    private const val BACKFILL_DAYS = 7

    /** Today's report, as the home screen already counted it. */
    suspend fun push(context: Context, session: SessionStore, stats: DailyCallStats, backfill: Boolean = true) {
        val token = session.token ?: return
        try {
            val (ringTotal, ringSamples) = RingTimeTracker.today(context)
            send(token, LocalDate.now(), stats, ringTotal, ringSamples)
        } catch (_: Exception) {
        }
        if (backfill) backfillIfDue(context, session)
    }

    /**
     * Counts today from the call log and sends it - for the background check, where no
     * screen has counted anything. Nothing happens without the call-log permission.
     */
    suspend fun pushToday(context: Context, session: SessionStore) {
        if (session.token == null || !WorkLineRepository.hasCallLogPermission(context)) return
        val line = CallLogRepository.effectiveWorkLine(context, session)
        val stats = try {
            CallLogRepository.getTodayStats(context, line)
        } catch (_: Exception) {
            return
        }
        // No backfill from a broadcast receiver: its window is seconds, and a week of
        // requests belongs to the home screen's sync.
        push(context, session, stats, backfill = false)
    }

    /**
     * The previous [BACKFILL_DAYS] days, once per calendar day. Ring timing is not
     * measured for earlier days, so it is left out and the server keeps what it has.
     */
    private suspend fun backfillIfDue(context: Context, session: SessionStore) {
        val token = session.token ?: return
        if (!WorkLineRepository.hasCallLogPermission(context)) return
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val today = LocalDate.now()
        if (prefs.getString(KEY_BACKFILLED_ON, null) == today.toString()) return
        val line = CallLogRepository.effectiveWorkLine(context, session)
        var allSent = true
        for (daysAgo in 1..BACKFILL_DAYS) {
            try {
                val start = CallLogRepository.startOfLocalDay(daysAgo)
                val end = CallLogRepository.startOfLocalDay(daysAgo - 1)
                val stats = CallLogRepository.getStatsBetween(context, start, end, line)
                send(token, today.minusDays(daysAgo.toLong()), stats, null, null)
            } catch (_: Exception) {
                allSent = false
            }
        }
        // Marked done only when every day went through, so a day lost to no network is
        // tried again on the next sync rather than waiting for tomorrow.
        if (allSent) prefs.edit().putString(KEY_BACKFILLED_ON, today.toString()).apply()
    }

    private suspend fun send(token: String, day: LocalDate, stats: DailyCallStats, ringTotal: Long?, ringSamples: Int?) {
        ApiClient.postDailyStats(
            token = token,
            date = day.format(DateTimeFormatter.ISO_LOCAL_DATE),
            answeredCount = stats.answeredCount,
            noAnswerCount = stats.noAnswerCount,
            talkSeconds = stats.talkSeconds,
            activeWorkSeconds = stats.activeWorkSeconds,
            workStartAtIsoUtc = stats.workStartAt?.let { Instant.ofEpochMilli(it).toString() },
            workEndAtIsoUtc = stats.workEndAt?.let { Instant.ofEpochMilli(it).toString() },
            incomingCount = stats.incomingCount,
            outgoingCount = stats.outgoingCount,
            missedCount = stats.missedCount,
            incomingTalkSeconds = stats.incomingTalkSeconds,
            ringSecondsTotal = ringTotal,
            ringSampleCount = ringSamples,
        )
    }
}
