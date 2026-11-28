package com.motfried.sales

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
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
    private val main = Handler(Looper.getMainLooper())
    private var pickResult: MethodChannel.Result? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        registerCalls(flutterEngine)
        registerSetup(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "device" -> result.success(RecordingFinder.device())
                "find" -> {
                    val from = call.argument<Number>("from")?.toLong() ?: 0L
                    val to = call.argument<Number>("to")?.toLong() ?: System.currentTimeMillis()
                    io.execute {
                        val rows = try {
                            RecordingFinder.find(applicationContext, from, to)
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
                        io.execute {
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
                else -> result.notImplemented()
            }
        }
    }

    /** Background work and the phone settings it needs ("motfried/setup"). */
    private fun registerSetup(flutterEngine: FlutterEngine) {
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, SETUP_CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "state" -> result.success(PhoneSetup.state(this))
                "requestBattery" -> result.success(PhoneSetup.requestBattery(this))
                "openAutostart" -> result.success(PhoneSetup.openAutostart(this))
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
                else -> result.notImplemented()
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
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
        private const val PICK_REQUEST = 7311
    }
}
