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
    /** Calls since [from] (ms), newest first; only those on [line] (the work SIM's PHONE_ACCOUNT_ID) when given. */
    fun since(context: Context, from: Long, line: String?): List<Map<String, Any?>> {
        if (context.checkSelfPermission(Manifest.permission.READ_CALL_LOG) != PackageManager.PERMISSION_GRANTED) return emptyList()
        val where = StringBuilder("${CallLog.Calls.DATE} > ?")
        val args = mutableListOf(from.toString())
        if (!line.isNullOrEmpty()) {
            where.append(" AND ${CallLog.Calls.PHONE_ACCOUNT_ID} = ?")
            args.add(line)
        }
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
        context.contentResolver.query(CallLog.Calls.CONTENT_URI, projection, where.toString(), args.toTypedArray(), "${CallLog.Calls.DATE} DESC")?.use { c ->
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
}
