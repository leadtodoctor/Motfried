package com.leadtodoctor.sales.data

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * Where a download has got to. Failures arrive as a value rather than an exception so the
 * Arabic wording for every way this can go wrong lives in one file instead of being
 * re-invented at each call site.
 */
sealed interface UpdateDownload {
    data class Progress(val bytesRead: Long, val totalBytes: Long) : UpdateDownload {
        /** Null when the server sent no Content-Length - there is nothing to fill a bar with. */
        val fraction: Float? get() =
            if (totalBytes > 0) (bytesRead.toFloat() / totalBytes).coerceIn(0f, 1f) else null
    }

    data class Done(val file: File) : UpdateDownload
    data class Failed(val messageAr: String) : UpdateDownload
}

/**
 * Downloads a new build and hands it to the system installer, so an update happens inside
 * the app instead of in a browser.
 *
 * The old path opened the APK URL in the rep's browser, which meant waiting for a download,
 * finding the file, granting the *browser* "install unknown apps", walking past a warning
 * and only then tapping install - five steps across three apps, and it reads like a fresh
 * installation. Doing the download here reduces that to one confirmation, which Android
 * itself words as an update, and which keeps the app's data because the signing key is
 * unchanged. (A signature change is the only thing that would force an uninstall first,
 * which is exactly why the release keystore must never be swapped.)
 */
object AppUpdater {

    /** Kept under cacheDir: the system may reclaim it, and nothing here is worth keeping. */
    private const val CACHE_DIR = "updates"

    /** FileProvider authority; matches the `${applicationId}.updates` provider in the manifest. */
    private const val AUTHORITY_SUFFIX = ".updates"

    private const val APK_MIME = "application/vnd.android.package-archive"

    /**
     * Anything smaller than this is not an APK - it is a 404 page, an error JSON, or a
     * connection that died early. The real build is tens of megabytes.
     */
    private const val MIN_PLAUSIBLE_BYTES = 200_000L

    private const val BUFFER_BYTES = 64 * 1024

    /**
     * Streams [url] into the cache and reports progress as it goes.
     *
     * The caller is expected to collect this from a scope it can cancel ("لاحقاً" mid
     * download): cancellation stops the write and deletes the half-file on its way out, so
     * a cancelled attempt never leaves something behind that a later run could mistake for
     * a finished download.
     *
     * Callers must only ever pass a URL already checked to be on the backend's own host -
     * version.json is served by our server, but the URL inside it is data.
     */
    fun download(context: Context, url: String, versionCode: Int): Flow<UpdateDownload> = flow {
        val dir = File(context.cacheDir, CACHE_DIR)
        // Start from an empty directory every time: a previous version's APK, or a partial
        // file from an attempt that failed, is dead weight and a chance to install the
        // wrong thing. The file for the install we are about to run is the only one here.
        clear(dir)
        if (!dir.exists() && !dir.mkdirs()) {
            emit(UpdateDownload.Failed("مش قادر أجهّز مكان التحميل على الموبايل، فضّي شوية مساحة وحاول تاني"))
            return@flow
        }

        val target = File(dir, "update-$versionCode.apk")
        // Written under .part and renamed only after the checks pass, so a file with the
        // final name is always a file that was fully downloaded and looked like an APK.
        val part = File(dir, "update-$versionCode.apk.part")
        var connection: HttpURLConnection? = null

        try {
            connection = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 15_000
                // Generous next to ApiClient's 10s: this is tens of megabytes over the
                // kind of mobile data a rep is actually on, not a small JSON reply.
                readTimeout = 30_000
            }

            val status = connection.responseCode
            if (status !in 200..299) {
                emit(UpdateDownload.Failed(httpFailureAr(status)))
                return@flow
            }

            val contentType = connection.contentType.orEmpty()
            val total = connection.contentLengthLong
            emit(UpdateDownload.Progress(0, total))

            var read = 0L
            var lastReported = 0L
            connection.inputStream.use { input ->
                part.outputStream().use { output ->
                    val buffer = ByteArray(BUFFER_BYTES)
                    while (true) {
                        // read() blocks, so without this a cancelled download would keep
                        // writing until the connection happened to end.
                        currentCoroutineContext().ensureActive()
                        val count = input.read(buffer)
                        if (count < 0) break
                        output.write(buffer, 0, count)
                        read += count
                        // One emission per buffer would repaint the dialog hundreds of
                        // times a second for no visible gain.
                        if (read - lastReported >= 256 * 1024) {
                            lastReported = read
                            emit(UpdateDownload.Progress(read, total))
                        }
                    }
                }
            }
            emit(UpdateDownload.Progress(read, total))

            val problem = implausibleApkReason(part, contentType)
            if (problem != null) {
                emit(UpdateDownload.Failed(problem))
                return@flow
            }
            if (!part.renameTo(target)) {
                emit(UpdateDownload.Failed("التحديث نزل بس مش قادر أحفظه، فضّي شوية مساحة وحاول تاني"))
                return@flow
            }
            emit(UpdateDownload.Done(target))
        } catch (_: IOException) {
            emit(UpdateDownload.Failed("التحديث ماكملش، اتأكد من النت وحاول تاني"))
        } finally {
            // Covers all three exits at once - cancelled, failed, and finished (where the
            // rename already moved it and this is a no-op).
            part.delete()
            connection?.disconnect()
        }
    }.flowOn(Dispatchers.IO)

    /**
     * Whether Android will let *this app* open an installer at all. Granted once, to us,
     * and never asked again - unlike the per-browser prompt the old flow hit every time.
     * Always available: minSdk is 26, the release this API arrived in.
     */
    fun canInstallPackages(context: Context): Boolean =
        context.packageManager.canRequestPackageInstalls()

    /**
     * The settings page for that permission, scoped to this app with `package:` so the rep
     * lands on our own switch rather than a list of every app on the phone.
     */
    fun unknownSourcesSettingsIntent(context: Context): Intent =
        Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${context.packageName}"),
        )

    /**
     * Hands the downloaded file to the system installer. Returns false if no installer
     * answered - a fold the caller turns into a message rather than a dead button.
     *
     * The file lives in our private cache, so the installer can only read it through the
     * FileProvider grant carried by FLAG_GRANT_READ_URI_PERMISSION.
     */
    fun install(context: Context, file: File): Boolean {
        val uri = try {
            FileProvider.getUriForFile(context, context.packageName + AUTHORITY_SUFFIX, file)
        } catch (_: IllegalArgumentException) {
            return false
        }
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, APK_MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            context.startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
    }

    /**
     * Null when the file is a believable APK. Every APK is a zip, so the two-byte "PK"
     * header is the real test; a Content-Type the server set is accepted too, since some
     * proxies rewrite one and not the other.
     */
    private fun implausibleApkReason(file: File, contentType: String): String? {
        if (file.length() < MIN_PLAUSIBLE_BYTES) return "التحديث نزل ناقص، حاول تاني"
        val typeLooksRight = contentType.startsWith(APK_MIME, ignoreCase = true) ||
            contentType.startsWith("application/octet-stream", ignoreCase = true)
        if (typeLooksRight || hasZipMagic(file)) return null
        return "الملف اللي نزل مش نسخة التطبيق، بلّغ الإدارة"
    }

    private fun hasZipMagic(file: File): Boolean = runCatching {
        file.inputStream().use { it.read() == 'P'.code && it.read() == 'K'.code }
    }.getOrDefault(false)

    private fun httpFailureAr(status: Int): String = when (status) {
        404 -> "نسخة التحديث مش موجودة على السيرفر دلوقتي، بلّغ الإدارة"
        in 500..599 -> "السيرفر مش راد دلوقتي، حاول تاني بعد شوية"
        else -> "السيرفر رفض تنزيل التحديث ($status)"
    }

    private fun clear(dir: File) {
        dir.listFiles()?.forEach { it.delete() }
    }
}
