package com.leadtodoctor.sales.data

import android.content.Context
import android.provider.CallLog
import android.util.Log
import java.util.Calendar

data class DailyCallStats(
    val answeredCount: Int,
    val noAnswerCount: Int,
    val talkSeconds: Long,
    val workStartAt: Long?,
    val workEndAt: Long?,
    /** Sum of active work "sessions" (consecutive calls with gaps under [SESSION_GAP_MS]), not the raw
     * first-call-to-last-call span — a single stray test call hours apart no longer inflates this. */
    val activeWorkSeconds: Long,
    /** Calls the client placed to the rep and the rep picked up. */
    val incomingCount: Int = 0,
    /** Calls the rep placed, answered or not. */
    val outgoingCount: Int = 0,
    /** Calls the client placed that nobody picked up — a lost opportunity, not idle time. */
    val missedCount: Int = 0,
    /** Talk time on incoming calls alone, so inbound interest can be told from outbound effort. */
    val incomingTalkSeconds: Long = 0,
)

/** Consecutive calls more than this far apart start a new work session instead of extending the last one. */
// Fifteen minutes (owner, 2026-09-13): ninety let a call at 9:00 and one at 10:25 count 85
// minutes of "work" - a whole day read as twelve hours for eighty minutes of talking.
private const val SESSION_GAP_MS = 15 * 60 * 1000L

/**
 * Reads today's call activity from the device's system call log. Requires READ_CALL_LOG.
 *
 * Direction and talk time come from the log directly. **Ring time does not**: Android's
 * CallLog stores only DURATION, which is time connected, and has no column for how long
 * the phone rang first. It cannot be recovered after the fact for any call, so it is
 * measured live instead - see RingTimeTracker, which times the gap between a call
 * starting and being answered while the app is watching.
 */
object CallLogRepository {

    private const val TAG = "CallLogRepository"

    /** How far back to look when checking whether this device fills PHONE_ACCOUNT_ID at all. */
    private const val ACCOUNT_ID_PROBE_WINDOW_MS = 30L * 24 * 60 * 60 * 1000

    /**
     * How long a "does the chosen line still match anything" answer is trusted before the
     * log is asked again. Long enough that the probe is not a query per screen, short
     * enough that a line which comes back (the SIM re-seated the right way round) starts
     * counting again within minutes instead of at the next launch.
     */
    private const val WORK_LINE_PROBE_TTL_MS = 5L * 60 * 1000

    @Volatile
    private var loggedNoAccountIdFallback = false

    private class WorkLineProbe(val accountId: String, val stale: Boolean, val atMillis: Long)

    @Volatile
    private var workLineProbe: WorkLineProbe? = null

    /**
     * The `PHONE_ACCOUNT_ID` every call-log surface should filter on, or null for "count
     * every call".
     *
     * Once a work line is chosen, only calls on that line are work calls - the recent
     * list, today's stats, the weekly chart and the entries synced to the server all use
     * this one answer so they cannot disagree. Null comes back in exactly three cases: no
     * line was chosen (or "كل الخطوط" was); the device never fills `PHONE_ACCOUNT_ID`
     * for any call at all - some OEM dialers do not - in which case filtering strictly
     * would show an empty list forever; or the chosen line has gone stale, see
     * [isWorkLineStale]. Every fallback is logged so it is visible in logcat rather than
     * silent.
     */
    fun effectiveWorkLine(context: Context, session: SessionStore): String? {
        if (!session.workLineChosen) return null
        val chosen = session.workLineAccountId ?: return null
        if (!WorkLineRepository.hasCallLogPermission(context)) return chosen
        if (!deviceReportsAccountIds(context)) {
            if (!loggedNoAccountIdFallback) {
                loggedNoAccountIdFallback = true
                Log.w(TAG, "No call in the last 30 days carries a PHONE_ACCOUNT_ID; counting every call as a work call")
            }
            return null
        }
        if (chosenLineIsStale(context, chosen)) return null
        return chosen
    }

    /**
     * True when a line was chosen but nothing in the last 30 days was placed on it, on a
     * device that does record lines.
     *
     * The chosen `PHONE_ACCOUNT_ID` is stored verbatim, and it is not a promise: a SIM
     * re-seat, a slot swap or an OS upgrade can renumber the subscription id that ends up
     * in that column, and a rep can simply have tapped the wrong line. From that moment a
     * strict filter matches nothing at all - no stats, and, worse, no call evidence, so
     * every outcome the server gates on a real call is refused for ever with nothing on
     * screen to say why. Counting every call instead is the same direction the OEM
     * fallback above already takes: too wide beats silent.
     *
     * Exposed so the daily report can say so and offer the line picker, rather than the
     * app quietly correcting itself and leaving the rep's figures mixed with their
     * personal calls with no explanation.
     */
    fun isWorkLineStale(context: Context, session: SessionStore): Boolean {
        if (!session.workLineChosen) return false
        val chosen = session.workLineAccountId ?: return false
        if (!WorkLineRepository.hasCallLogPermission(context)) return false
        if (!deviceReportsAccountIds(context)) return false
        return chosenLineIsStale(context, chosen)
    }

    /** Drops the cached probe, so a line the rep has just picked is judged immediately. */
    fun forgetWorkLineProbe() {
        workLineProbe = null
    }

    private fun chosenLineIsStale(context: Context, chosen: String): Boolean {
        val now = System.currentTimeMillis()
        workLineProbe?.let { cached ->
            if (cached.accountId == chosen && now - cached.atMillis < WORK_LINE_PROBE_TTL_MS) return cached.stale
        }
        val since = now - ACCOUNT_ID_PROBE_WINDOW_MS
        val stale = try {
            context.contentResolver.query(
                CallLog.Calls.CONTENT_URI,
                arrayOf(CallLog.Calls.PHONE_ACCOUNT_ID),
                "${CallLog.Calls.DATE} >= ? AND ${CallLog.Calls.PHONE_ACCOUNT_ID} = ?",
                arrayOf(since.toString(), chosen),
                null,
            )?.use { it.count == 0 } ?: false
        } catch (e: Exception) {
            // An unreadable provider is not evidence either way; keep the strict filter.
            false
        }
        if (stale) {
            Log.w(TAG, "The chosen work line matches no call in the last 30 days; counting every call as a work call")
        }
        workLineProbe = WorkLineProbe(chosen, stale, now)
        return stale
    }

    private fun deviceReportsAccountIds(context: Context): Boolean {
        val since = System.currentTimeMillis() - ACCOUNT_ID_PROBE_WINDOW_MS
        return try {
            context.contentResolver.query(
                CallLog.Calls.CONTENT_URI,
                arrayOf(CallLog.Calls.PHONE_ACCOUNT_ID),
                "${CallLog.Calls.DATE} >= ? AND ${CallLog.Calls.PHONE_ACCOUNT_ID} IS NOT NULL",
                arrayOf(since.toString()),
                null,
            )?.use { it.count > 0 } ?: true
        } catch (e: Exception) {
            // An unreadable provider is not evidence either way; keep the strict filter.
            true
        }
    }

    /**
     * @param workLineAccountId when set, only calls placed on that line are counted, so a
     *   rep's personal calls on another SIM stay out of their work figures. When null,
     *   every call counts — the pre-selection behaviour. Callers get this value from
     *   [effectiveWorkLine].
     */
    fun getTodayStats(context: Context, workLineAccountId: String? = null): DailyCallStats =
        getStatsBetween(context, startOfLocalDay(0), null, workLineAccountId)

    /** Midnight, local time, [daysAgo] days back - the boundary every daily figure is cut on. */
    fun startOfLocalDay(daysAgo: Int): Long = Calendar.getInstance().apply {
        add(Calendar.DAY_OF_YEAR, -daysAgo)
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }.timeInMillis

    /**
     * The same count as today's, for calls between two instants ([endExclusive] null =
     * up to now). Earlier days go to the server through this, so a day the rep never
     * opened the app on still reaches the dashboard.
     */
    fun getStatsBetween(context: Context, startMillis: Long, endExclusive: Long?, workLineAccountId: String? = null): DailyCallStats {
        val startOfDay = startMillis

        var answered = 0
        var noAnswer = 0
        var talkSeconds = 0L
        var incoming = 0
        var outgoing = 0
        var missed = 0
        var incomingTalk = 0L
        var firstDate: Long? = null
        var lastDate: Long? = null
        val callDates = mutableListOf<Long>()

        val selection = StringBuilder("${CallLog.Calls.DATE} >= ?")
        val args = mutableListOf(startOfDay.toString())
        if (endExclusive != null) {
            selection.append(" AND ${CallLog.Calls.DATE} < ?")
            args.add(endExclusive.toString())
        }
        if (workLineAccountId != null) {
            selection.append(" AND ${CallLog.Calls.PHONE_ACCOUNT_ID} = ?")
            args.add(workLineAccountId)
        }

        val projection = arrayOf(CallLog.Calls.TYPE, CallLog.Calls.DURATION, CallLog.Calls.DATE)
        context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            projection,
            selection.toString(),
            args.toTypedArray(),
            "${CallLog.Calls.DATE} ASC",
        )?.use { cursor ->
            val typeIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE)
            val durationIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION)
            val dateIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.DATE)

            while (cursor.moveToNext()) {
                val type = cursor.getInt(typeIdx)
                val duration = cursor.getLong(durationIdx)
                val date = cursor.getLong(dateIdx)
                if (firstDate == null) firstDate = date
                lastDate = date
                callDates.add(date)

                when {
                    type == CallLog.Calls.OUTGOING_TYPE && duration > 0 -> {
                        answered += 1
                        outgoing += 1
                        talkSeconds += duration
                    }
                    type == CallLog.Calls.OUTGOING_TYPE -> {
                        noAnswer += 1
                        outgoing += 1
                    }
                    type == CallLog.Calls.INCOMING_TYPE && duration > 0 -> {
                        answered += 1
                        incoming += 1
                        talkSeconds += duration
                        incomingTalk += duration
                    }
                    // A missed call is an inbound one nobody took. It is counted as a
                    // missed opportunity rather than folded into outbound no-answers.
                    type == CallLog.Calls.MISSED_TYPE -> {
                        noAnswer += 1
                        missed += 1
                    }
                }
            }
        }

        val activeWorkSeconds = computeActiveWorkSeconds(callDates)

        return DailyCallStats(
            answeredCount = answered,
            noAnswerCount = noAnswer,
            talkSeconds = talkSeconds,
            workStartAt = firstDate,
            workEndAt = lastDate,
            activeWorkSeconds = activeWorkSeconds,
            incomingCount = incoming,
            outgoingCount = outgoing,
            missedCount = missed,
            incomingTalkSeconds = incomingTalk,
        )
    }

    /** One weekday's real call count, for the dashboard's weekly bar chart. */
    data class DayCallCount(val label: String, val count: Int)

    /**
     * Calls made on each of the last [days] calendar days (today included), oldest first -
     * the real device call log, not a placeholder. Used to draw the dashboard's "Call
     * Activity" chart from what the rep actually did this week rather than fixed numbers.
     */
    fun getRecentDailyCounts(context: Context, days: Int = 5, workLineAccountId: String? = null): List<DayCallCount> {
        val dayLabels = arrayOf("أحد", "اتنين", "تلات", "أربع", "خميس", "جمعة", "سبت")
        val result = mutableListOf<DayCallCount>()
        val cal = Calendar.getInstance()

        for (offset in (days - 1) downTo 0) {
            val dayCal = cal.clone() as Calendar
            dayCal.add(Calendar.DAY_OF_YEAR, -offset)
            dayCal.set(Calendar.HOUR_OF_DAY, 0)
            dayCal.set(Calendar.MINUTE, 0)
            dayCal.set(Calendar.SECOND, 0)
            dayCal.set(Calendar.MILLISECOND, 0)
            val start = dayCal.timeInMillis
            val end = start + 24 * 60 * 60 * 1000L
            val label = dayLabels[dayCal.get(Calendar.DAY_OF_WEEK) - 1]

            // Outgoing only. The chart is titled "نشاط المكالمات" and read as the rep's
            // effort; counting every row put the calls they received and the ones they
            // missed on the same bar as the ones they made.
            val selection = StringBuilder("${CallLog.Calls.DATE} >= ? AND ${CallLog.Calls.DATE} < ? AND ${CallLog.Calls.TYPE} = ?")
            val args = mutableListOf(start.toString(), end.toString(), CallLog.Calls.OUTGOING_TYPE.toString())
            if (workLineAccountId != null) {
                selection.append(" AND ${CallLog.Calls.PHONE_ACCOUNT_ID} = ?")
                args.add(workLineAccountId)
            }

            var count = 0
            context.contentResolver.query(
                CallLog.Calls.CONTENT_URI,
                arrayOf(CallLog.Calls.DATE),
                selection.toString(),
                args.toTypedArray(),
                null,
            )?.use { count = it.count }
            result.add(DayCallCount(label, count))
        }
        return result
    }

    private fun computeActiveWorkSeconds(sortedCallDates: List<Long>): Long {
        if (sortedCallDates.size < 2) return 0L
        var total = 0L
        var sessionStart = sortedCallDates[0]
        var sessionEnd = sortedCallDates[0]

        for (i in 1 until sortedCallDates.size) {
            val date = sortedCallDates[i]
            if (date - sessionEnd > SESSION_GAP_MS) {
                total += (sessionEnd - sessionStart)
                sessionStart = date
            }
            sessionEnd = date
        }
        total += (sessionEnd - sessionStart)
        return total / 1000
    }

    data class LastCallInfo(val direction: String, val durationSeconds: Int)

    /**
     * The most recent logged call to or from [phoneNumber], read right after a rep
     * finishes a call so the outcome they submit carries the real direction and duration
     * instead of nothing. Matched on the last 8 digits rather than the full string - the
     * system call log and a lead's saved number can disagree on a leading zero or a
     * country code, and an exact match would silently miss most real calls.
     *
     * Returns null on anything that stops this from being trustworthy: too few digits to
     * match safely, no matching entry, or a call log type this app does not report
     * (voicemail, rejected, blocked) - the caller already treats null as "log the outcome
     * with no telephony detail," which is always a safe fallback.
     */
    fun lastCallTo(context: Context, phoneNumber: String): LastCallInfo? {
        val suffix = phoneNumber.filter { it.isDigit() }.takeLast(8)
        if (suffix.length < 8) return null

        val projection = arrayOf(CallLog.Calls.TYPE, CallLog.Calls.DURATION)
        return context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            projection,
            "${CallLog.Calls.NUMBER} LIKE ?",
            arrayOf("%$suffix"),
            "${CallLog.Calls.DATE} DESC",
        )?.use { cursor ->
            if (!cursor.moveToFirst()) return null
            val type = cursor.getInt(cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE))
            val duration = cursor.getInt(cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION))
            val direction = when (type) {
                CallLog.Calls.OUTGOING_TYPE -> "outbound"
                CallLog.Calls.INCOMING_TYPE -> "inbound"
                CallLog.Calls.MISSED_TYPE -> "missed"
                else -> return null
            }
            LastCallInfo(direction, duration)
        }
    }

    data class CallLogEntry(
        /** The provider's own row id - the sync watermark, because it is assigned when the row is written, not when the call began. */
        val id: Long,
        val phoneNumber: String,
        val displayName: String?,
        val direction: String,
        val durationSeconds: Int,
        val timestamp: Long,
        /** Which SIM/line placed this call, uploaded alongside it so it stays filterable by line after sync. */
        val phoneAccountId: String?,
    )

    /**
     * The device's own recent call log, most recent first - real entries, not anything
     * derived from lead status. Voicemail/rejected/blocked types are skipped since this app
     * has no direction/color for them to show.
     */
    /**
     * The row id the sync watermark should start from when all it knows is a point in
     * time: the highest id among calls that began at or before [untilMillis], or 0 for an
     * empty log. Every call that began later has a higher id than that - or a later date,
     * which [getCallLogSince] checks as well - so nothing after that moment is skipped.
     */
    fun lastIdUpTo(context: Context, untilMillis: Long): Long {
        // Plain columns only: the calls provider runs in strict mode with a projection
        // map, and an aggregate such as MAX(_id) in the projection is refused outright.
        // Highest id first, read one row, done.
        return context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            arrayOf(CallLog.Calls._ID),
            "${CallLog.Calls.DATE} <= ?",
            arrayOf(untilMillis.toString()),
            "${CallLog.Calls._ID} DESC",
        )?.use { cursor -> if (cursor.moveToFirst()) cursor.getLong(0) else 0L } ?: 0L
    }

    /**
     * Device call log entries not yet uploaded, in the order they were written, for
     * [CallLogSync] to upload.
     *
     * "Not yet uploaded" is judged by the row id first, not the call's time. Android
     * stamps a call with the moment it *began* but only writes the row when it *ends*, so
     * the two disagree whenever a call is under way: a second call that rings in and is
     * missed during a long conversation is written first, with a later time, and any
     * sync that ran in between moved a time-based watermark past the conversation still
     * going on. When that conversation was then written, with its earlier start time, it
     * was behind the watermark and never uploaded - and the server, whose copy is the
     * evidence for "the client answered", refused the outcome for a call that really
     * happened. A row id is assigned when the row is written, so a call finished after
     * the last sync always has a higher id than anything uploaded, whenever it began.
     * The time is still checked as a second net, for a provider whose ids do not grow.
     *
     * Ordered by id - oldest written first - so that if there are more than [limit] new
     * calls, the watermark only ever advances past what was actually uploaded and the
     * rest are picked up on the next sync instead of being skipped forever.
     *
     * @param workLineAccountId when set, calls on that line are read - plus calls the
     *   device recorded with no line at all, see below.
     * @param newestFirst reverses the order, for the short "get today's call up before the
     *   backlog" pass in [CallLogSync]. The watermark still only ever moves on the
     *   oldest-first drain, so nothing in between can be jumped over.
     */
    fun getCallLogSince(
        context: Context,
        sinceId: Long,
        sinceMillis: Long,
        workLineAccountId: String?,
        limit: Int = 200,
        newestFirst: Boolean = false,
    ): List<CallLogEntry> {
        val projection = arrayOf(
            CallLog.Calls._ID,
            CallLog.Calls.NUMBER,
            CallLog.Calls.CACHED_NAME,
            CallLog.Calls.TYPE,
            CallLog.Calls.DURATION,
            CallLog.Calls.DATE,
            CallLog.Calls.PHONE_ACCOUNT_ID,
        )
        val selection = StringBuilder("(${CallLog.Calls._ID} > ? OR ${CallLog.Calls.DATE} > ?)")
        val args = mutableListOf(sinceId.toString(), sinceMillis.toString())
        if (workLineAccountId != null) {
            // Calls with no line on them are included on purpose. In SQL `NULL = 'x'` is
            // never true, so plain equality dropped every call the device could not
            // attribute - WiFi calling, a VoLTE fallback, a third-party dialer, a call
            // placed from a contact shortcut - and this is the query the server's call
            // evidence is built from. A call the phone could not label is far more likely
            // to be work than to be worth losing as proof the rep made it. The row still
            // carries its own phone_account_id upwards, so the list can stay strict.
            selection.append(" AND (${CallLog.Calls.PHONE_ACCOUNT_ID} = ? OR ${CallLog.Calls.PHONE_ACCOUNT_ID} IS NULL)")
            args.add(workLineAccountId)
        }

        val result = mutableListOf<CallLogEntry>()
        context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            projection,
            selection.toString(),
            args.toTypedArray(),
            if (newestFirst) "${CallLog.Calls._ID} DESC" else "${CallLog.Calls._ID} ASC",
        )?.use { cursor ->
            val idIdx = cursor.getColumnIndexOrThrow(CallLog.Calls._ID)
            val numberIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.NUMBER)
            val nameIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.CACHED_NAME)
            val typeIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE)
            val durationIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION)
            val dateIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.DATE)
            val accountIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.PHONE_ACCOUNT_ID)

            // LIMIT can't be smuggled into the sortOrder argument - some providers reject
            // it as invalid SQL and crash the query outright. Capping the loop is the
            // portable fix (see getTodayStats's sibling code for the same lesson).
            while (result.size < limit && cursor.moveToNext()) {
                val type = cursor.getInt(typeIdx)
                val direction = when (type) {
                    CallLog.Calls.OUTGOING_TYPE -> "outbound"
                    CallLog.Calls.INCOMING_TYPE -> "inbound"
                    CallLog.Calls.MISSED_TYPE -> "missed"
                    else -> continue
                }
                result.add(
                    CallLogEntry(
                        id = cursor.getLong(idIdx),
                        phoneNumber = cursor.getString(numberIdx) ?: "",
                        displayName = cursor.getString(nameIdx),
                        direction = direction,
                        durationSeconds = cursor.getInt(durationIdx),
                        timestamp = cursor.getLong(dateIdx),
                        phoneAccountId = cursor.getString(accountIdx),
                    ),
                )
            }
        }
        return result
    }
}
