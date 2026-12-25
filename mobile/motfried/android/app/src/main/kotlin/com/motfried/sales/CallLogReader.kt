package com.motfried.sales

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.CallLog

/**
 * The phone's call log, read for the app's screens ("motfried/calls" → "callLog"), always off the main thread
 * (MainActivity runs it on its own executor). The call_log plugin used before read the log on Android's main thread and
 * built a map of every row there: back from a call, several of those reads at once (home, today's count, the upload, the
 * recordings, the lead's own check) froze the app for seconds, long enough for Android to close it, and the rep came
 * back to a freshly started app on the home tab. The rows keep the plugin's keys, so CallLogEntry.fromMap reads them.
 */
object CallLogReader {
    /** Calls since [from] (ms), newest first; only those on [lines] (the PHONE_ACCOUNT_ID of each line the rep allowed). */
    fun since(context: Context, from: Long, lines: List<String>): List<Map<String, Any?>> {
        if (context.checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED || lines.isEmpty()) return emptyList()
        val where = "${CallLog.Calls.DATE} > ? AND ${WorkLines.where(lines)}"
        val args = arrayOf(from.toString()) + lines
        val projection = arrayOf(
            CallLog.Calls.NUMBER,
            CallLog.Calls.TYPE,
            CallLog.Calls.DATE,
            CallLog.Calls.DURATION,
            CallLog.Calls.CACHED_NAME,
            CallLog.Calls.PHONE_ACCOUNT_ID,
            CallLog.Calls._ID,
        )
        val out = ArrayList<Map<String, Any?>>()
        context.contentResolver.query(CallLog.Calls.CONTENT_URI, projection, where, args, "${CallLog.Calls.DATE} DESC")?.use { c ->
            while (c.moveToNext()) {
                out.add(
                    mapOf(
                        "number" to c.getString(0),
                        "callType" to c.getInt(1),
                        "timestamp" to c.getLong(2),
                        "duration" to c.getInt(3),
                        "name" to c.getString(4),
                        "phoneAccountId" to c.getString(5),
                        "_id" to c.getString(6),
                    ),
                )
            }
        }
        return out
    }

    /** How many calls each line has since [from], for choosing the line: no number, name or time is read. */
    fun lines(context: Context, from: Long): Map<String, Int> {
        if (context.checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) return emptyMap()
        val out = HashMap<String, Int>()
        context.contentResolver.query(CallLog.Calls.CONTENT_URI, arrayOf(CallLog.Calls.PHONE_ACCOUNT_ID), "${CallLog.Calls.DATE} > ?", arrayOf(from.toString()), null)?.use { c ->
            while (c.moveToNext()) {
                val id = c.getString(0)
                if (!id.isNullOrEmpty()) out[id] = (out[id] ?: 0) + 1
            }
        }
        return out
    }
}
