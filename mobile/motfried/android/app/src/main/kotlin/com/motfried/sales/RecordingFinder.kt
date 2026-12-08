package com.motfried.sales

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.OpenableColumns
import java.net.HttpURLConnection
import java.net.URL

/**
 * Reads, never writes: the audio files MediaStore lists in a time window (what the phone's dialer saved), one file's
 * details, and a streaming upload of a file to a signed link. Only files this app may read through MediaStore or a
 * picker grant are touched; other apps' private folders are never opened.
 */
object RecordingFinder {
    fun device(): Map<String, Any?> = mapOf(
        "sdk" to Build.VERSION.SDK_INT,
        "manufacturer" to Build.MANUFACTURER,
        "brand" to Build.BRAND,
        "model" to Build.MODEL,
    )

    /** Audio files added or changed between [fromMs] and [toMs] (epoch millis), newest first, at most [limit]. */
    fun find(context: Context, fromMs: Long, toMs: Long, limit: Int = 60): List<Map<String, Any?>> {
        val collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        val columns = mutableListOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.MIME_TYPE,
            MediaStore.Audio.Media.DATE_ADDED,
            MediaStore.Audio.Media.DATE_MODIFIED,
        )
        if (Build.VERSION.SDK_INT >= 29) columns.add(MediaStore.Audio.Media.RELATIVE_PATH) else columns.add(MediaStore.Audio.Media.DATA)
        if (Build.VERSION.SDK_INT >= 31) columns.add(MediaStore.Audio.Media.IS_RECORDING)

        val fromSec = (fromMs / 1000).toString()
        val toSec = ((toMs / 1000) + 1).toString()
        val selection = "((${MediaStore.Audio.Media.DATE_MODIFIED} >= ? AND ${MediaStore.Audio.Media.DATE_MODIFIED} <= ?) OR " +
            "(${MediaStore.Audio.Media.DATE_ADDED} >= ? AND ${MediaStore.Audio.Media.DATE_ADDED} <= ?))"
        val args = arrayOf(fromSec, toSec, fromSec, toSec)
        val out = mutableListOf<Map<String, Any?>>()
        context.contentResolver.query(collection, columns.toTypedArray(), selection, args, "${MediaStore.Audio.Media.DATE_MODIFIED} DESC")?.use { c ->
            val id = c.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
            val name = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME)
            val size = c.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE)
            val duration = c.getColumnIndex(MediaStore.Audio.Media.DURATION)
            val mime = c.getColumnIndex(MediaStore.Audio.Media.MIME_TYPE)
            val added = c.getColumnIndex(MediaStore.Audio.Media.DATE_ADDED)
            val modified = c.getColumnIndex(MediaStore.Audio.Media.DATE_MODIFIED)
            val path = if (Build.VERSION.SDK_INT >= 29) c.getColumnIndex(MediaStore.Audio.Media.RELATIVE_PATH) else c.getColumnIndex(MediaStore.Audio.Media.DATA)
            val recording = if (Build.VERSION.SDK_INT >= 31) c.getColumnIndex(MediaStore.Audio.Media.IS_RECORDING) else -1
            while (c.moveToNext() && out.size < limit) {
                val rowId = c.getLong(id)
                out.add(
                    mapOf(
                        "uri" to ContentUris.withAppendedId(collection, rowId).toString(),
                        "name" to (c.getString(name) ?: ""),
                        "path" to (if (path >= 0) c.getString(path) ?: "" else ""),
                        "size" to c.getLong(size),
                        "durationMs" to (if (duration >= 0) c.getLong(duration) else 0L),
                        "mime" to (if (mime >= 0) c.getString(mime) ?: "" else ""),
                        "addedMs" to (if (added >= 0) c.getLong(added) * 1000 else 0L),
                        "modifiedMs" to (if (modified >= 0) c.getLong(modified) * 1000 else 0L),
                        "isRecording" to (recording >= 0 && c.getInt(recording) == 1),
                    ),
                )
            }
        }
        return out
    }

    /** Name, size, type and last change of one file (MediaStore or a picked document), or null when it cannot be read. */
    fun stat(context: Context, uri: Uri): Map<String, Any?>? {
        var name = ""
        var size = -1L
        var modified = 0L
        context.contentResolver.query(uri, null, null, null, null)?.use { c ->
            if (c.moveToFirst()) {
                val n = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val s = c.getColumnIndex(OpenableColumns.SIZE)
                val m = c.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
                val dm = c.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED)
                if (n >= 0) name = c.getString(n) ?: ""
                if (s >= 0 && !c.isNull(s)) size = c.getLong(s)
                if (m >= 0 && !c.isNull(m)) modified = c.getLong(m)
                else if (dm >= 0 && !c.isNull(dm)) modified = c.getLong(dm) * 1000
            }
        } ?: return null
        val mime = context.contentResolver.getType(uri) ?: ""
        return mapOf("uri" to uri.toString(), "name" to name, "size" to size, "mime" to mime, "modifiedMs" to modified, "addedMs" to modified, "durationMs" to 0L, "path" to "", "isRecording" to false)
    }

    /** PUTs the file to the signed link in 64 KB pieces; returns the HTTP status, or -1 when the file cannot be read. */
    fun put(context: Context, uri: Uri, url: String, mime: String): Int {
        // a call recording goes only over https (the server's signed storage link)
        if (!url.startsWith("https://")) return -1
        val size = (stat(context, uri)?.get("size") as? Long) ?: -1L
        val input = context.contentResolver.openInputStream(uri) ?: return -1
        return input.use { stream ->
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "PUT"
                doOutput = true
                connectTimeout = 30_000
                readTimeout = 120_000
                setRequestProperty("Content-Type", mime)
                if (size > 0) setFixedLengthStreamingMode(size) else setChunkedStreamingMode(64 * 1024)
            }
            try {
                conn.outputStream.use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = stream.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                    }
                }
                conn.responseCode
            } finally {
                conn.disconnect()
            }
        }
    }
}
