package com.motfried.sales

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Downloads a new build into the app's own cache and hands it to Android's installer, so an update reads as an update
 * (one tap on «تحديث») rather than a browser download to find, a warning to walk past and a permission given to the
 * browser. The download runs on a background thread; Flutter polls [progress] while it shows the bar.
 *
 * Only a link on the API's host or the company's own domain is followed (the manifest is data, the app does not trust it to point
 * anywhere); the server's own redirect to its file storage is followed from there.
 */
object AppUpdater {
    @Volatile private var state = "idle" // idle | downloading | done | failed
    @Volatile private var read = 0L
    @Volatile private var total = -1L
    @Volatile private var error: String? = null
    @Volatile private var file: File? = null

    fun progress(): Map<String, Any?> = mapOf("state" to state, "read" to read, "total" to total, "error" to error)

    fun start(context: Context, url: String, apiBase: String) {
        if (state == "downloading") return
        if (!sameHost(url, apiBase)) {
            state = "failed"
            error = "رابط التحديث ليس من خادم الشركة، لذلك لن يُنزَّل. أبلغ الإدارة."
            return
        }
        state = "downloading"
        read = 0L
        total = -1L
        error = null
        val app = context.applicationContext
        Thread {
            try {
                val dir = File(app.cacheDir, "updates").apply { mkdirs() }
                val out = File(dir, "motfried-update.apk")
                if (out.exists()) out.delete()
                var conn = open(url)
                // follow the server's redirect to its file storage (HttpURLConnection will not cross from https to https
                // on another host by itself in every Android version)
                var hops = 0
                var at = URL(url)
                while (conn.responseCode in 300..399 && hops < 5) {
                    val next = conn.getHeaderField("Location") ?: break
                    conn.disconnect()
                    at = URL(at, next)
                    // the storage link must stay on https: never a plain-text hop an attacker on the network could rewrite
                    if (at.protocol != "https") throw IllegalStateException("insecure redirect")
                    conn = open(at.toString())
                    hops++
                }
                if (conn.responseCode !in 200..299) throw IllegalStateException("HTTP ${conn.responseCode}")
                total = conn.contentLengthLong
                conn.inputStream.use { input ->
                    out.outputStream().use { output ->
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val n = input.read(buf)
                            if (n < 0) break
                            output.write(buf, 0, n)
                            read += n
                        }
                    }
                }
                conn.disconnect()
                // a download cut short would reach the installer as a broken package ("problem parsing the package")
                if (total > 0 && read != total) throw IllegalStateException("incomplete download")
                file = out
                state = "done"
            } catch (e: Exception) {
                error = "تعذّر تنزيل التحديث. تأكد من الإنترنت ثم أعد المحاولة."
                state = "failed"
            }
        }.start()
    }

    private fun open(url: String): HttpURLConnection = (URL(url).openConnection() as HttpURLConnection).apply {
        // redirects are followed by hand above, so each hop is checked
        instanceFollowRedirects = false
        connectTimeout = 20_000
        readTimeout = 60_000
    }

    /** Whether this app may install packages (Android 8+ asks once per installing app). */
    fun canInstall(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()

    /** Opens the one switch «السماح من هذا المصدر» for this app. */
    fun openInstallSettings(context: Context): Boolean = try {
        val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        true
    } catch (e: Exception) {
        false
    }

    /**
     * Opens Android's installer on the downloaded build: "ok", "missing" (nothing downloaded, or the phone's «مسح
     * ذاكرة التخزين المؤقت» removed it: download again) or "no_installer".
     */
    fun install(context: Context): String {
        val f = file
        if (f == null || !f.exists()) {
            file = null
            state = "idle"
            return "missing"
        }
        return try {
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.updates", f)
            val intent = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            "ok"
        } catch (e: Exception) {
            "no_installer"
        }
    }

    private fun sameHost(url: String, base: String): Boolean = try {
        val a = URL(url)
        val b = URL(base)
        val host = a.host.lowercase()
        // the API's own host, or the company's domain (the server names its public address, which may differ from the
        // address this build was compiled with)
        a.protocol == "https" && (host == b.host.lowercase() || host == "motafaredcrm.com" || host.endsWith(".motafaredcrm.com"))
    } catch (e: Exception) {
        false
    }
}
