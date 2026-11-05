package com.leadtodoctor.sales.data

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.CallLog
import android.telephony.SubscriptionManager
import androidx.core.content.ContextCompat

/**
 * One line (SIM) that calls have actually been placed from, as seen in the call log.
 *
 * [accountId] is the raw `PHONE_ACCOUNT_ID` stored by the dialer. It is matched verbatim
 * when filtering, which is the point: OEMs disagree on whether that column holds a
 * subscription id, an ICCID, or something else, so deriving it from SubscriptionManager
 * is unreliable. Reading it back out of the log guarantees the filter matches real rows.
 */
data class PhoneLine(
    val accountId: String?,
    val label: String,
    val recentCallCount: Int,
)

object WorkLineRepository {

    private const val LOOKBACK_DAYS = 30L
    private const val LOOKBACK_MS = LOOKBACK_DAYS * 24 * 60 * 60 * 1000

    fun hasCallLogPermission(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG) ==
            PackageManager.PERMISSION_GRANTED

    /**
     * Lines found in the last [LOOKBACK_DAYS] of call history, busiest first, labelled with
     * the SIM name where it can be resolved. Returns empty if the log cannot be read.
     */
    fun getAvailableLines(context: Context): List<PhoneLine> {
        if (!hasCallLogPermission(context)) return emptyList()

        val since = System.currentTimeMillis() - LOOKBACK_MS
        val counts = LinkedHashMap<String?, Int>()

        context.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            arrayOf(CallLog.Calls.PHONE_ACCOUNT_ID),
            "${CallLog.Calls.DATE} >= ?",
            arrayOf(since.toString()),
            "${CallLog.Calls.DATE} DESC",
        )?.use { cursor ->
            val idx = cursor.getColumnIndex(CallLog.Calls.PHONE_ACCOUNT_ID)
            if (idx < 0) return emptyList()
            while (cursor.moveToNext()) {
                val id = if (cursor.isNull(idx)) null else cursor.getString(idx)
                counts[id] = (counts[id] ?: 0) + 1
            }
        }

        val simNames = resolveSimNames(context)
        return counts.entries
            .sortedByDescending { it.value }
            .map { (accountId, count) ->
                PhoneLine(
                    accountId = accountId,
                    label = simNames[accountId] ?: fallbackLabel(accountId),
                    recentCallCount = count,
                )
            }
    }

    private fun fallbackLabel(accountId: String?): String =
        if (accountId == null) "خط غير معروف" else "خط ($accountId)"

    /**
     * Best-effort map of call-log account id to a human SIM name. The id may match the
     * subscription id or the ICCID depending on the device, so both are registered.
     */
    private fun resolveSimNames(context: Context): Map<String, String> {
        val out = mutableMapOf<String, String>()
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_PHONE_STATE) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return out
        }
        try {
            val sm = context.getSystemService(SubscriptionManager::class.java) ?: return out
            @Suppress("MissingPermission")
            val subs = sm.activeSubscriptionInfoList ?: return out
            for (info in subs) {
                val carrier = info.displayName?.toString()?.takeIf { it.isNotBlank() }
                    ?: info.carrierName?.toString()
                    ?: "SIM"
                val number = try {
                    info.number?.takeIf { it.isNotBlank() }
                } catch (e: SecurityException) {
                    null
                }
                val label = buildString {
                    append("شريحة ${info.simSlotIndex + 1} — ")
                    append(carrier)
                    if (number != null) append(" ($number)")
                }
                out[info.subscriptionId.toString()] = label
                info.iccId?.takeIf { it.isNotBlank() }?.let { out[it] = label }
            }
        } catch (e: Exception) {
            // Vendor implementations throw here on some devices; the numeric fallback
            // label is still usable, so this must not break line selection.
        }
        return out
    }
}
