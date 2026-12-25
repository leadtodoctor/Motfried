package com.motfried.sales

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.speech.RecognizerIntent
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.util.concurrent.Executors

/**
 * The Flutter app plus one channel, "motfried/recordings": finding the recordings the phone's own dialer made
 * (MediaStore), picking one by hand (the system file picker), and uploading a file to a signed link without loading it
 * into memory. The app never records anything itself.
 */
class MainActivity : FlutterActivity() {
    private val io = Executors.newSingleThreadExecutor()
    /** The call log has its own line, so a long recording upload on [io] never holds up the check after a call. */
    private val callLogIo = Executors.newSingleThreadExecutor()
    /**
     * Recording uploads have their own line too: one big file on a slow network takes up to two minutes, and the search
     * for the recording after a call (find, stat on [io]) waited behind it with the sheet spinning.
     */
    private val uploadIo = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var pickResult: MethodChannel.Result? = null
    private var dictateResult: MethodChannel.Result? = null
    /** The lead a tapped notification asked to open, until the app takes it. */
    private var pendingLead: Long? = null
    /** The unregistered number whose card asked to add it (CallerOverlay), until the app takes it. */
    private var pendingAdd: Map<String, Any>? = null

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        takeLeadFrom(intent)
    }

    private fun takeLeadFrom(intent: Intent?) {
        val id = intent?.getLongExtra(EXTRA_LEAD, 0L) ?: 0L
        if (id > 0) {
            pendingLead = id
            intent?.removeExtra(EXTRA_LEAD)
        }
        val number = intent?.getStringExtra(EXTRA_ADD_NUMBER)
        if (!number.isNullOrBlank()) {
            pendingAdd = mapOf("number" to number, "chat" to intent.getBooleanExtra(EXTRA_ADD_CHAT, false))
            intent.removeExtra(EXTRA_ADD_NUMBER)
            intent.removeExtra(EXTRA_ADD_CHAT)
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        registerCalls(flutterEngine)
        registerSetup(flutterEngine)
        registerUpdate(flutterEngine)
        registerSecure(flutterEngine)
        takeLeadFrom(intent)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "device" -> result.success(RecordingFinder.device())
                "find" -> {
                    val from = call.argument<Number>("from")?.toLong() ?: 0L
                    val to = call.argument<Number>("to")?.toLong() ?: System.currentTimeMillis()
                    val limit = (call.argument<Number>("limit")?.toInt() ?: 60).coerceIn(1, 1000)
                    io.execute {
                        val rows = try {
                            RecordingFinder.find(applicationContext, from, to, limit)
                        } catch (e: Exception) {
                            null
                        }
                        main.post {
                            if (rows == null) result.error("FIND_FAILED", "could not read recordings", null) else result.success(rows)
                        }
                    }
                }
                "stat" -> {
                    val uri = call.argument<String>("uri")
                    if (uri == null) {
                        result.success(null)
                    } else {
                        io.execute {
                            val info = try {
                                RecordingFinder.stat(applicationContext, Uri.parse(uri))
                            } catch (e: Exception) {
                                null
                            }
                            main.post { result.success(info) }
                        }
                    }
                }
                "pick" -> {
                    if (pickResult != null) {
                        result.error("BUSY", "a picker is already open", null)
                    } else {
                        pickResult = result
                        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "audio/*"
                        }
                        try {
                            startActivityForResult(intent, PICK_REQUEST)
                        } catch (e: Exception) {
                            pickResult = null
                            result.error("NO_PICKER", "no document picker on this device", null)
                        }
                    }
                }
                "upload" -> {
                    val uri = call.argument<String>("uri")
                    val url = call.argument<String>("url")
                    val mime = call.argument<String>("mime") ?: "application/octet-stream"
                    if (uri == null || url == null) {
                        result.success(-1)
                    } else {
                        uploadIo.execute {
                            val code = try {
                                RecordingFinder.put(applicationContext, Uri.parse(uri), url, mime)
                            } catch (e: Exception) {
                                -1
                            }
                            main.post { result.success(code) }
                        }
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    /** Calls placed from inside the app ("motfried/calls"). */
    private fun registerCalls(flutterEngine: FlutterEngine) {
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CALLS_CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "place" -> {
                    val phone = call.argument<String>("phone")
                    if (phone.isNullOrBlank()) result.success("failed")
                    else result.success(PhoneCaller.place(this, phone, call.argument<String>("workLine")))
                }
                "sims" -> result.success(PhoneCaller.sims(this))
                // the phone's call log, read off the main thread (CallLogReader.kt)
                "callLog" -> {
                    val from = call.argument<Number>("from")?.toLong() ?: 0L
                    val lines = call.argument<List<String>>("lines") ?: emptyList()
                    callLogIo.execute {
                        val rows = try {
                            CallLogReader.since(applicationContext, from, lines)
                        } catch (e: Exception) {
                            null
                        }
                        main.post {
                            if (rows == null) result.error("CALL_LOG_FAILED", "could not read the call log", null) else result.success(rows)
                        }
                    }
                }
                // how many calls each line has, for choosing the work line
                "callLines" -> {
                    val from = call.argument<Number>("from")?.toLong() ?: 0L
                    callLogIo.execute {
                        val counts = try {
                            CallLogReader.lines(applicationContext, from)
                        } catch (e: Exception) {
                            emptyMap()
                        }
                        main.post { result.success(counts) }
                    }
                }
                // which of WhatsApp / WhatsApp Business the phone has (the rep picks one when both are there)
                "whatsappApps" -> result.success(
                    listOf("com.whatsapp", "com.whatsapp.w4b").filter {
                        try {
                            packageManager.getPackageInfo(it, 0)
                            true
                        } catch (e: Exception) {
                            false
                        }
                    },
                )
                // opens a chat link in the chosen WhatsApp, not whichever one Android prefers
                "openWhatsapp" -> {
                    val url = call.argument<String>("url")
                    val pkg = call.argument<String>("package")
                    result.success(
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(pkg).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                            true
                        } catch (e: Exception) {
                            false
                        },
                    )
                }
                else -> result.notImplemented()
            }
        }
    }

    /** Downloading and installing the app's own update ("motfried/update", AppUpdater.kt). */
    private fun registerUpdate(flutterEngine: FlutterEngine) {
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, UPDATE_CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "start" -> {
                    AppUpdater.start(applicationContext, call.argument<String>("url") ?: "", call.argument<String>("apiBase") ?: "")
                    result.success(true)
                }
                "progress" -> result.success(AppUpdater.progress())
                "canInstall" -> result.success(AppUpdater.canInstall(this))
                "openInstallSettings" -> result.success(AppUpdater.openInstallSettings(this))
                "install" -> result.success(AppUpdater.install(this))
                else -> result.notImplemented()
            }
        }
    }

    /** The session token, kept encrypted (TokenStore.kt) ("motfried/secure"). */
    private fun registerSecure(flutterEngine: FlutterEngine) {
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, SECURE_CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "getToken" -> io.execute {
                    val t = TokenStore.get(applicationContext)
                    main.post { result.success(t) }
                }
                "setToken" -> {
                    val token = call.argument<String>("token")
                    io.execute {
                        TokenStore.set(applicationContext, token)
                        main.post { result.success(true) }
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    /** Background work and the phone settings it needs ("motfried/setup"). */
    private fun registerSetup(flutterEngine: FlutterEngine) {
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, SETUP_CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "state" -> result.success(PhoneSetup.state(this))
                // the installed build, so the app never reports a number other than its own (api.dart loadAppVersion)
                "version" -> result.success(
                    try {
                        val pi = packageManager.getPackageInfo(packageName, 0)
                        val code = if (android.os.Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
                        mapOf("code" to code, "name" to (pi.versionName ?: ""))
                    } catch (e: Exception) {
                        null
                    },
                )
                "requestBattery" -> result.success(PhoneSetup.requestBattery(this))
                "openAutostart" -> result.success(PhoneSetup.openAutostart(this))
                "requestOverlay" -> result.success(PhoneSetup.requestOverlay(this))
                "schedule" -> {
                    try {
                        SyncWorker.schedule(applicationContext)
                        result.success(true)
                    } catch (e: Exception) {
                        result.success(false)
                    }
                }
                "cancel" -> {
                    try {
                        SyncWorker.cancel(applicationContext)
                    } catch (e: Exception) {
                    }
                    result.success(true)
                }
                "refreshAlarms" -> {
                    try {
                        SyncWorker.refreshAlarms(applicationContext)
                    } catch (e: Exception) {
                    }
                    result.success(true)
                }
                // the warning before the end of the working hours (WorkEndAlarm.kt); "at" 0 removes it
                "workEndAlarm" -> {
                    try {
                        val at = call.argument<Number>("at")?.toLong() ?: 0L
                        val close = call.argument<Number>("close")?.toLong() ?: 0L
                        WorkEndAlarm.set(applicationContext, at, close, call.argument<String>("title").orEmpty(), call.argument<String>("body").orEmpty())
                    } catch (e: Exception) {
                    }
                    result.success(true)
                }
                "takeLaunchLead" -> {
                    result.success(pendingLead)
                    pendingLead = null
                }
                "takeLaunchNumber" -> {
                    result.success(pendingAdd)
                    pendingAdd = null
                }
                "dictate" -> {
                    if (dictateResult != null) {
                        result.error("BUSY", "already listening", null)
                    } else {
                        dictateResult = result
                        val speech = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                            putExtra(RecognizerIntent.EXTRA_LANGUAGE, call.argument<String>("language") ?: "ar-EG")
                            putExtra(RecognizerIntent.EXTRA_PROMPT, "تحدّث الآن")
                        }
                        try {
                            startActivityForResult(speech, DICTATE_REQUEST)
                        } catch (e: Exception) {
                            dictateResult = null
                            result.success(null)
                        }
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == DICTATE_REQUEST) {
            val r = dictateResult ?: return
            dictateResult = null
            val text = if (resultCode == Activity.RESULT_OK) data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull() else null
            r.success(text)
            return
        }
        if (requestCode != PICK_REQUEST) return
        val result = pickResult ?: return
        pickResult = null
        val uri = if (resultCode == Activity.RESULT_OK) data?.data else null
        if (uri == null) {
            result.success(null)
            return
        }
        // keep the right to read it after a restart, so a failed upload can be retried later
        try {
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (e: Exception) {
            // some providers do not offer persistable grants; the upload is tried right away anyway
        }
        io.execute {
            val info = try {
                RecordingFinder.stat(applicationContext, uri)
            } catch (e: Exception) {
                null
            }
            main.post { result.success(info) }
        }
    }

    companion object {
        private const val CHANNEL = "motfried/recordings"
        private const val CALLS_CHANNEL = "motfried/calls"
        private const val SETUP_CHANNEL = "motfried/setup"
        private const val UPDATE_CHANNEL = "motfried/update"
        private const val SECURE_CHANNEL = "motfried/secure"
        private const val PICK_REQUEST = 7311
        private const val DICTATE_REQUEST = 7312
        const val EXTRA_LEAD = "motfried.leadId"
        const val EXTRA_ADD_NUMBER = "motfried.addNumber"
        const val EXTRA_ADD_CHAT = "motfried.addChat"
    }
}
