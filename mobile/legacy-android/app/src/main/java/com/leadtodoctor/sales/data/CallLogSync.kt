package com.leadtodoctor.sales.data

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val PREFS_NAME = "call_log_sync"
private const val KEY_LAST_SYNCED = "last_synced_at"
// The row id of the newest uploaded call - the real watermark; the time above is only
// the second net. Absent on a phone that synced before this key existed, which is what
// triggers the one-off recovery scan below.
private const val KEY_LAST_ID = "last_synced_id"

// The last time the server threw entries away, and how many - so a screen can say so long
// after the sync that hit it, and so the same batch is offered again a couple of times
// before the watermark is allowed past it.
private const val KEY_SKIPPED_AT = "last_skipped_at"
private const val KEY_SKIPPED_COUNT = "last_skipped_count"
private const val KEY_SKIPPED_REASON = "last_skipped_reason"
private const val KEY_SKIP_RETRY_ID = "skip_retry_id"
private const val KEY_SKIP_RETRIES = "skip_retries"

// How far back a recovery scan looks by time: the automatic one on the first sync after
// the app learns to key on row ids, and the one behind the refresh button on the call
// log screen. A phone that synced by time alone could have skipped a call that ended
// after a sync but began before another call already uploaded (see getCallLogSince);
// the server keeps one row per (rep, number, time), so uploading those days again only
// fills the holes. Well inside the server's 14-day acceptance window.
private const val RECOVERY_LOOKBACK_MS = 3L * 24 * 60 * 60 * 1000

// First-ever sync only looks back this far, so a phone with years of call history does not
// try to upload all of it at once. Deliberately shorter than the server's own 14-day
// cut-off (CALL_LOG_MAX_AGE_MS): looking back further only uploads rows the server throws
// away, which used to spend the whole first batch on entries that could never count.
private const val INITIAL_LOOKBACK_MS = 10L * 24 * 60 * 60 * 1000

// Nothing older than this is offered to the server at all: its own window is 14 days, and
// a row it is certain to refuse would otherwise come back as a "skipped" that no rep can
// act on and that the retry below would keep re-offering for ever. The id watermark can
// select a very old row (a restored backup takes new high ids with old dates), so this
// cannot be left to the lookback alone.
private const val MAX_UPLOAD_AGE_MS = 13L * 24 * 60 * 60 * 1000

// Per upload. The server accepts up to 200 but its JSON body limit is the real ceiling;
// 100 entries with long contact names stays comfortably under it.
private const val BATCH_SIZE = 100

// The "today's call first" pass: enough rows to be sure the call the rep just made is in
// it even if two or three came in behind it, small enough to be one quick request.
private const val HEAD_BATCH = 20

// Enough to drain a very busy phone's ten-day history in one sync (1,000 calls) without
// looping for ever if the watermark somehow fails to advance.
private const val MAX_BATCHES_PER_SYNC = 10

// How many syncs may re-offer the same refused batch before the watermark is allowed past
// it. Bounded on purpose: a row the server will never take (a clock the rep never fixes)
// must not park the watermark in front of every call they make afterwards.
private const val MAX_SKIP_RETRIES = 2

/**
 * What one sync managed to deliver.
 *
 * [skippedByServer] is the part that used to be invisible: the server answers 200 to a
 * batch it refused row by row, so counting only [newOnServer] made "the server threw your
 * calls away" look identical to "the server already had them". Anything that reports
 * progress to a rep has to tell those apart.
 */
data class CallLogSyncReport(
    /** Calls the server stored for the first time. */
    val newOnServer: Int = 0,
    /** Calls the server accepted the request for and then discarded. */
    val skippedByServer: Int = 0,
    /** The upload never reached the server (no network, a 500): nothing was proven either way. */
    val uploadFailed: Boolean = false,
    /** READ_CALL_LOG is missing, so there was nothing to read in the first place. */
    val noPermission: Boolean = false,
    /**
     * The server's own word for why it refused most of what it refused - "future" for a
     * phone whose clock is ahead, "too_old" for one that was off for weeks. A screen that
     * guesses instead tells a rep to fix a clock that was never wrong.
     */
    val skipReason: String? = null,
) {
    /** True only when everything the device had is now on the server. */
    val delivered: Boolean get() = !uploadFailed && !noPermission && skippedByServer == 0
}

/** The last time the server discarded entries, for a screen to explain long afterwards. */
data class CallLogSkipRecord(val count: Int, val atMillis: Long, val reason: String? = null)

/**
 * Uploads new device call log entries to the server so the "سجل المكالمات" list survives
 * the rep clearing their own call log - reading the device directly on every screen open
 * cannot do that, since a deleted entry is just gone from there.
 *
 * It is also the only thing that gives the server the call evidence it demands before
 * accepting a "responded" outcome or a booking, which is why [OutcomeSubmitter] runs it
 * right before every such POST.
 *
 * Best-effort throughout: a sync failure (no network) must never block the screen that
 * triggered it, since the server-persisted list still has whatever synced successfully
 * before. Always runs on the IO dispatcher - the CallLog provider scan is a real query.
 */
object CallLogSync {

    /**
     * Forgets the watermark so the next sync starts from the ten-day lookback again. Called
     * on logout: the watermark belongs to the rep who was signed in, and a different rep
     * on the same phone must not inherit "everything before X is already uploaded".
     */
    fun clearWatermark(context: Context) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().clear().apply()
    }

    /**
     * The last batch the server discarded, or null if the last uploads all landed.
     *
     * Read by the call log screen: a rep whose phone clock is a few minutes fast has every
     * call refused, silently, for as long as nobody tells them - and it is a thing they
     * can fix themselves in thirty seconds.
     */
    fun lastSkip(context: Context): CallLogSkipRecord? {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val at = prefs.getLong(KEY_SKIPPED_AT, 0L)
        val count = prefs.getInt(KEY_SKIPPED_COUNT, 0)
        val reason = prefs.getString(KEY_SKIPPED_REASON, null)
        return if (at > 0L && count > 0) CallLogSkipRecord(count, at, reason) else null
    }

    suspend fun sync(context: Context, token: String, session: SessionStore): CallLogSyncReport =
        withContext(Dispatchers.IO) {
            if (!WorkLineRepository.hasCallLogPermission(context)) {
                return@withContext CallLogSyncReport(noPermission = true)
            }

            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val startId: Long
            val startTime: Long
            if (prefs.contains(KEY_LAST_ID)) {
                startId = prefs.getLong(KEY_LAST_ID, 0L)
                startTime = prefs.getLong(KEY_LAST_SYNCED, 0L)
            } else {
                // No id watermark yet: a fresh install, a logout, or the first sync after the
                // update that introduced it. Start from a point in time - the usual lookback,
                // or a few days behind where the old time-only watermark stood so the calls it
                // may have skipped are uploaded after all - and seed the id from the log itself.
                startTime = if (prefs.contains(KEY_LAST_SYNCED)) {
                    prefs.getLong(KEY_LAST_SYNCED, 0L) - RECOVERY_LOOKBACK_MS
                } else {
                    System.currentTimeMillis() - INITIAL_LOOKBACK_MS
                }
                startId = seedId(context, startTime)
            }
            drain(context, token, session, prefs, startId, startTime)
        }

    /**
     * Re-reads the last few days of the device log and uploads whatever the server does
     * not have, whatever the watermark says - the refresh button on the call log screen.
     * Reports what actually happened, so the screen can say so.
     *
     * The everyday sync only looks past its watermark, which is right when nothing has
     * gone wrong and useless when something has: a call skipped once is behind the
     * watermark for good. Starting a few days back and letting the server drop what it
     * already holds is the one recovery that needs no diagnosis from the rep.
     */
    suspend fun resync(context: Context, token: String, session: SessionStore): CallLogSyncReport =
        withContext(Dispatchers.IO) {
            if (!WorkLineRepository.hasCallLogPermission(context)) {
                return@withContext CallLogSyncReport(noPermission = true)
            }
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val startTime = System.currentTimeMillis() - RECOVERY_LOOKBACK_MS
            drain(context, token, session, prefs, seedId(context, startTime), startTime)
        }

    /** The id watermark that matches a time watermark; 0 when the log cannot be read. */
    private fun seedId(context: Context, untilMillis: Long): Long =
        try {
            CallLogRepository.lastIdUpTo(context, untilMillis)
        } catch (_: Exception) {
            0L
        }

    private fun read(
        context: Context,
        sinceId: Long,
        sinceMillis: Long,
        workLine: String?,
        limit: Int,
        newestFirst: Boolean = false,
    ): List<CallLogRepository.CallLogEntry> = try {
        CallLogRepository.getCallLogSince(context, sinceId, sinceMillis, workLine, limit, newestFirst)
    } catch (_: Exception) {
        // A provider that refuses the query (some OEM dialers) is the same as nothing new.
        emptyList()
    }

    /**
     * The entries worth offering the server, out of what the device gave us.
     *
     * A row with no digits in the number (a withheld caller id) and a row older than the
     * server's window are both certain refusals. Dropping them here is not a loss - the
     * server would have discarded them anyway - and it keeps "the server skipped
     * something" meaning the one thing a rep can act on: the phone's clock.
     */
    private fun sendable(entries: List<CallLogRepository.CallLogEntry>): List<CallLogRepository.CallLogEntry> {
        val oldest = System.currentTimeMillis() - MAX_UPLOAD_AGE_MS
        return entries.filter { it.phoneNumber.any(Char::isDigit) && it.timestamp >= oldest }
    }

    /**
     * Uploads everything written after ([startId], [startTime]), newest calls first and
     * the backlog behind them, moving the stored watermark forward - never backward - as
     * each batch lands.
     */
    private suspend fun drain(
        context: Context,
        token: String,
        session: SessionStore,
        prefs: SharedPreferences,
        startId: Long,
        startTime: Long,
    ): CallLogSyncReport {
        var lastId = startId
        var lastSynced = startTime
        var newOnServer = 0
        var skipped = 0
        // The last reason the server gave. Later batches overwrite earlier ones on purpose:
        // whatever is still being refused now is what the rep should be told about.
        var skipReason: String? = null

        // Only the rep's chosen work line, same rule every other call-log surface applies -
        // a personal call on another SIM has no business in the work call log.
        val workLine = CallLogRepository.effectiveWorkLine(context, session)

        // The newest calls go up first.
        //
        // The row that matters is the one the rep just made: the outcome POST behind this
        // sync is refused without it. Draining oldest-first reached it last, after up to a
        // thousand older rows and ten round trips, and any interruption on the way - a
        // socket timeout, the batch cap - lost precisely today's call. So the head of the
        // log is offered on its own first, and only then does the backlog follow in the
        // order the watermark can safely advance through.
        val head = read(context, lastId, lastSynced, workLine, HEAD_BATCH, newestFirst = true)
        if (head.isEmpty()) return CallLogSyncReport()

        val headPayload = sendable(head)

        if (head.size < HEAD_BATCH) {
            // Short: that was everything waiting, so this one upload is the whole sync and
            // the watermark can move to the top of it.
            var headSkipped = 0
            if (headPayload.isNotEmpty()) {
                val result = upload(token, headPayload) ?: return CallLogSyncReport(uploadFailed = true)
                newOnServer += result.synced
                skipped += result.skipped
                result.skipReason?.let { skipReason = it }
                headSkipped = result.skipped
            }
            if (headSkipped == 0 || exhaustedSkipRetries(prefs, lastId)) {
                advance(prefs, head.maxOf { it.id }, head.maxOf { it.timestamp })
            }
            recordSkip(prefs, skipped, skipReason)
            return CallLogSyncReport(newOnServer = newOnServer, skippedByServer = skipped, skipReason = skipReason)
        }

        // A full head means there is a backlog behind it. The evidence is up; the
        // watermark stays where it was so nothing in between is jumped over, and the
        // ordinary drain re-offers these same rows when it gets there - free, since the
        // server keeps one row per (rep, number, time).
        if (headPayload.isNotEmpty()) {
            val headResult = upload(token, headPayload) ?: return CallLogSyncReport(uploadFailed = true)
            newOnServer += headResult.synced
            skipped += headResult.skipped
            headResult.skipReason?.let { skipReason = it }
        }

        repeat(MAX_BATCHES_PER_SYNC) {
            val entries = read(context, lastId, lastSynced, workLine, BATCH_SIZE)
            if (entries.isEmpty()) {
                recordSkip(prefs, skipped, skipReason)
                return CallLogSyncReport(newOnServer = newOnServer, skippedByServer = skipped, skipReason = skipReason)
            }

            val payload = sendable(entries)
            var batchSkipped = 0
            if (payload.isNotEmpty()) {
                val result = upload(token, payload)
                    ?: return CallLogSyncReport(newOnServer = newOnServer, skippedByServer = skipped, skipReason = skipReason, uploadFailed = true)
                newOnServer += result.synced
                skipped += result.skipped
                result.skipReason?.let { skipReason = it }
                batchSkipped = result.skipped
            }

            // Entries come back in the order they were written, so the last one's row id
            // is the watermark: anything written after it has a higher id. The time
            // watermark is the latest start seen. Neither stored value ever moves
            // backwards - a recovery scan starts behind them on purpose.
            //
            // A batch the server discarded part of is not delivered, so the watermark
            // stays put and the next sync offers those rows again - up to a bounded number
            // of tries, after which it moves on rather than blocking every later call.
            if (batchSkipped > 0 && !exhaustedSkipRetries(prefs, lastId)) {
                recordSkip(prefs, skipped, skipReason)
                return CallLogSyncReport(newOnServer = newOnServer, skippedByServer = skipped, skipReason = skipReason)
            }
            lastId = entries.last().id
            lastSynced = maxOf(lastSynced, entries.maxOf { it.timestamp })
            advance(prefs, lastId, lastSynced)

            // A short batch means the device had nothing more waiting.
            if (entries.size < BATCH_SIZE) {
                recordSkip(prefs, skipped, skipReason)
                return CallLogSyncReport(newOnServer = newOnServer, skippedByServer = skipped, skipReason = skipReason)
            }
        }
        recordSkip(prefs, skipped, skipReason)
        return CallLogSyncReport(newOnServer = newOnServer, skippedByServer = skipped, skipReason = skipReason)
    }

    /** One batch up. Null means it never reached the server, so the caller must not move on. */
    private suspend fun upload(
        token: String,
        entries: List<CallLogRepository.CallLogEntry>,
    ): ApiClient.CallLogSyncResult? = try {
        ApiClient.syncCallLog(
            token,
            entries.map {
                ApiClient.OutgoingCallLogEntry(
                    deviceCallId = it.id,
                    phoneNumber = it.phoneNumber,
                    direction = it.direction,
                    durationSeconds = it.durationSeconds,
                    occurredAt = it.timestamp,
                    cachedName = it.displayName,
                    phoneAccountId = it.phoneAccountId,
                )
            },
        )
    } catch (_: SessionExpiredException) {
        // Already signalled to MainActivity, which is on its way to the login screen.
        null
    } catch (_: Exception) {
        // Left unsynced; the next call to sync() will pick these same entries up again.
        null
    }

    private fun advance(prefs: SharedPreferences, id: Long, timestamp: Long) {
        prefs.edit()
            .putLong(KEY_LAST_ID, maxOf(prefs.getLong(KEY_LAST_ID, 0L), id))
            .putLong(KEY_LAST_SYNCED, maxOf(prefs.getLong(KEY_LAST_SYNCED, 0L), timestamp))
            .apply()
    }

    /**
     * Counts one more refusal of the batch that starts at [atId], and answers whether this
     * watermark has now been held back often enough.
     */
    private fun exhaustedSkipRetries(prefs: SharedPreferences, atId: Long): Boolean {
        val tries = if (prefs.getLong(KEY_SKIP_RETRY_ID, -1L) == atId) prefs.getInt(KEY_SKIP_RETRIES, 0) + 1 else 1
        prefs.edit().putLong(KEY_SKIP_RETRY_ID, atId).putInt(KEY_SKIP_RETRIES, tries).apply()
        return tries > MAX_SKIP_RETRIES
    }

    /** Remembers - or clears - "the server threw entries away", for the screens to explain. */
    private fun recordSkip(prefs: SharedPreferences, skipped: Int, reason: String?) {
        val edit = prefs.edit()
        if (skipped > 0) {
            edit.putInt(KEY_SKIPPED_COUNT, skipped).putLong(KEY_SKIPPED_AT, System.currentTimeMillis())
            edit.putString(KEY_SKIPPED_REASON, reason)
        } else {
            edit.remove(KEY_SKIPPED_COUNT).remove(KEY_SKIPPED_AT).remove(KEY_SKIPPED_REASON)
                .remove(KEY_SKIP_RETRY_ID).remove(KEY_SKIP_RETRIES)
        }
        edit.apply()
    }
}
