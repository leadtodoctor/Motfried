package com.motfried.sales

import android.app.Application
import android.content.Context
import android.os.Build
import org.json.JSONObject
import java.io.File
import java.io.PrintWriter
import java.io.StringWriter
import java.net.HttpURLConnection
import java.net.URL

/**
 * The app's process. Installed before anything else starts (even before the content providers), it catches a crash
 * that would close the app, sends its stack trace to the server (POST /api/mobile/crash-report, where it is logged) and
 * keeps a copy in the app's files, then lets Android close the app as it would have. Nothing personal is sent: the
 * phone model, the Android version, the app version and the error.
 */
class MotfriedApplication : Application() {
    override fun attachBaseContext(base: Context) {
        super.attachBaseContext(base)
        CrashReporter.install(this)
    }
}

object CrashReporter {
    /** The same server the app talks to (lib/core/api.dart); a phone that never signed in has nothing stored yet. */
    private const val DEFAULT_BASE = "https://backend-production-2bac.up.railway.app/api/mobile"

    fun install(app: Application) {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            try {
                report(app, "native", thread.name, error)
            } catch (ignored: Throwable) {
            }
            previous?.uncaughtException(thread, error)
        }
    }

    fun report(context: Context, kind: String, where: String, error: Throwable) {
        val trace = StringWriter().also { error.printStackTrace(PrintWriter(it)) }.toString()
        send(context, kind, where, trace)
    }

    /** Saves the report and posts it, waiting at most a few seconds (the process is about to end). */
    fun send(context: Context, kind: String, where: String, trace: String) {
        val version = try {
            val pi = context.packageManager.getPackageInfo(context.packageName, 0)
            "${pi.versionName} (${if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()})"
        } catch (ignored: Throwable) {
            "?"
        }
        val body = JSONObject()
            .put("kind", kind)
            .put("where", where)
            .put("app", version)
            .put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
            .put("android", "${Build.VERSION.RELEASE} (sdk ${Build.VERSION.SDK_INT})")
            .put("abis", Build.SUPPORTED_ABIS.joinToString(","))
            .put("trace", trace.take(30000))
        try {
            File(context.filesDir, "last_crash.json").writeText(body.toString())
        } catch (ignored: Throwable) {
        }
        val prefs = context.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE)
        val base = prefs.getString("flutter.apiBase", null) ?: DEFAULT_BASE
        val post = Thread {
            try {
                val c = URL("$base/crash-report").openConnection() as HttpURLConnection
                c.requestMethod = "POST"
                c.connectTimeout = 3000
                c.readTimeout = 3000
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(body.toString().toByteArray()) }
                c.responseCode
                c.disconnect()
            } catch (ignored: Throwable) {
            }
        }
        post.start()
        post.join(4000)
    }
}
