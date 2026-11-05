package com.leadtodoctor.sales.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.AppUpdateInfo
import com.leadtodoctor.sales.data.AppUpdater
import com.leadtodoctor.sales.data.UpdateDownload
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import java.io.File
import java.util.Locale

/**
 * Every state the one dialog can be in. The rep never leaves it: download, permission and
 * install all happen behind the same box, so nothing about this reads as "go install an
 * app from somewhere else".
 */
private sealed interface UpdateStep {
    /** The offer, exactly as it looked before any of this existed. */
    data object Offer : UpdateStep

    data class Downloading(val bytesRead: Long, val totalBytes: Long) : UpdateStep

    /** Downloaded, but Android has not been told this app may open an installer yet. */
    data class NeedsPermission(val file: File) : UpdateStep

    /** The system installer is open (or was, and the rep backed out of it). */
    data class HandedOff(val file: File) : UpdateStep

    /** Anything that went wrong, with something the rep can actually do about it. */
    data class Failed(val messageAr: String, val file: File?) : UpdateStep
}

/**
 * The "فيه تحديث جديد" dialog.
 *
 * Same shape and tone as the browser-handoff version it replaces - a title, the release
 * notes, "حمّل دلوقتي" and "لاحقاً" - except the confirm button now downloads the build
 * here, shows the progress in place, and opens the system installer itself. The wording
 * leans on "تحديث" and says the data stays, because "am I about to lose my leads?" is the
 * actual fear behind reps not updating.
 *
 * [downloadUrl] is null when version.json pointed somewhere that is not the backend's own
 * host; the dialog then explains itself instead of offering a button that does nothing.
 * [onDismiss] carries the existing per-versionCode "لاحقاً" behaviour and is what closes
 * the dialog in every case, so a rep can always get back to work.
 */
@Composable
fun UpdateDialog(
    update: AppUpdateInfo,
    downloadUrl: String?,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var step by remember { mutableStateOf<UpdateStep>(UpdateStep.Offer) }
    var job by remember { mutableStateOf<Job?>(null) }

    // Opening the installer is the same call whether we just downloaded, came back from
    // the permission screen, or the rep backed out of the installer and tapped again.
    fun handOffToInstaller(file: File) {
        step = if (AppUpdater.install(context, file)) {
            UpdateStep.HandedOff(file)
        } else {
            UpdateStep.Failed("مش لاقي مثبّت التطبيقات على الموبايل ده، بلّغ الإدارة", file)
        }
    }

    // Coming back from the unknown-sources settings page. Nothing is returned in the
    // result, so we re-ask the package manager rather than trust the round trip.
    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) {
        val file = (step as? UpdateStep.NeedsPermission)?.file ?: return@rememberLauncherForActivityResult
        if (AppUpdater.canInstallPackages(context)) {
            handOffToInstaller(file)
        } else {
            step = UpdateStep.Failed(
                "من غير السماح بتثبيت التحديثات مش هينفع نكمّل. التحديث نازل خلاص على الموبايل، افتح الإعداد واسمح وهيكمّل من نفسه.",
                file,
            )
        }
    }

    fun continueToInstall(file: File) {
        // Asked once, for this app, and never again - which is the whole point next to the
        // old flow, where the same warning appeared for the browser on every update.
        if (AppUpdater.canInstallPackages(context)) handOffToInstaller(file)
        else step = UpdateStep.NeedsPermission(file)
    }

    fun startDownload(url: String) {
        job?.cancel()
        step = UpdateStep.Downloading(0, -1)
        job = scope.launch {
            AppUpdater.download(context, url, update.versionCode).collect { state ->
                when (state) {
                    is UpdateDownload.Progress -> step = UpdateStep.Downloading(state.bytesRead, state.totalBytes)
                    is UpdateDownload.Done -> continueToInstall(state.file)
                    is UpdateDownload.Failed -> step = UpdateStep.Failed(state.messageAr, null)
                }
            }
        }
    }

    AlertDialog(
        // Tapping outside is "لاحقاً": same dismissal, and it also stops a download in
        // flight because the scope that runs it belongs to this composition.
        onDismissRequest = { job?.cancel(); onDismiss() },
        containerColor = DashboardPalette.Surface,
        titleContentColor = DashboardPalette.Foreground,
        textContentColor = DashboardPalette.MutedForeground,
        title = { Text("فيه تحديث جديد (${update.versionName})") },
        text = {
            Column {
                Text(update.notes ?: "في نسخة أحدث من التطبيق جاهزة للتنزيل.")
                // The reassurance is on every step, not just the first: the moment a rep
                // gets nervous is when the system installer opens.
                Text(
                    "ده تحديث للنسخة اللي عندك — كل بياناتك وحسابك زي ما هما، ومش هتسجّل دخول من الأول.",
                    color = DashboardPalette.MutedForeground,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(top = 8.dp),
                )
                when (val current = step) {
                    is UpdateStep.Offer ->
                        if (downloadUrl == null) {
                            Text(
                                "رابط التحديث مش من سيرفر الشركة، فمش هننزّله. بلّغ الإدارة.",
                                color = DashboardPalette.Destructive,
                                fontSize = 12.sp,
                                modifier = Modifier.padding(top = 10.dp),
                            )
                        }

                    is UpdateStep.Downloading -> DownloadProgress(current.bytesRead, current.totalBytes)

                    is UpdateStep.NeedsPermission -> Text(
                        "التحديث نزل على الموبايل. فاضل تسمح للتطبيق إنه يثبّت التحديثات — إذن بيتاخد مرة واحدة بس ومش هيتطلب منك تاني.",
                        color = DashboardPalette.Foreground,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(top = 10.dp),
                    )

                    is UpdateStep.HandedOff -> Text(
                        "شاشة التثبيت اتفتحت — اضغط «تحديث». لو قفلتها بالغلط، اضغط «ثبّت دلوقتي» تاني.",
                        color = DashboardPalette.MutedForeground,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(top = 10.dp),
                    )

                    is UpdateStep.Failed -> Text(
                        current.messageAr,
                        color = DashboardPalette.Destructive,
                        fontSize = 12.sp,
                        modifier = Modifier.padding(top = 10.dp),
                    )
                }
            }
        },
        confirmButton = {
            when (val current = step) {
                is UpdateStep.Offer -> if (downloadUrl != null) {
                    TextButton(onClick = { startDownload(downloadUrl) }) {
                        Text("حدّث دلوقتي", color = DashboardPalette.Primary)
                    }
                }
                // Nothing to confirm mid download - "لاحقاً" is still there to back out.
                is UpdateStep.Downloading -> Unit

                is UpdateStep.NeedsPermission -> TextButton(
                    onClick = { permissionLauncher.launch(AppUpdater.unknownSourcesSettingsIntent(context)) },
                ) { Text("اسمح وكمّل", color = DashboardPalette.Primary) }

                is UpdateStep.HandedOff -> TextButton(onClick = { handOffToInstaller(current.file) }) {
                    Text("ثبّت دلوقتي", color = DashboardPalette.Primary)
                }

                // A failure after the file is already on the phone retries the install, not
                // the download - re-downloading tens of megabytes for a permission the rep
                // just granted would be the wrong thing to make them wait for.
                is UpdateStep.Failed -> {
                    val file = current.file
                    if (file != null) {
                        TextButton(onClick = { continueToInstall(file) }) {
                            Text("كمّل التثبيت", color = DashboardPalette.Primary)
                        }
                    } else if (downloadUrl != null) {
                        TextButton(onClick = { startDownload(downloadUrl) }) {
                            Text("حاول تاني", color = DashboardPalette.Primary)
                        }
                    }
                }
            }
        },
        dismissButton = {
            TextButton(onClick = { job?.cancel(); onDismiss() }) {
                Text("لاحقاً", color = DashboardPalette.MutedForeground)
            }
        },
    )
}

/**
 * Percent and megabytes, over the same flat bar the auto-dialer uses for its own progress.
 * A server that sent no Content-Length leaves nothing to fill, so that case shows the
 * megabytes alone rather than a bar frozen at zero.
 */
@Composable
private fun DownloadProgress(bytesRead: Long, totalBytes: Long) {
    val fraction = if (totalBytes > 0) (bytesRead.toFloat() / totalBytes).coerceIn(0f, 1f) else null
    Column(modifier = Modifier.padding(top = 12.dp)) {
        Text(
            if (fraction != null) {
                "بينزّل… ${(fraction * 100).toInt()}٪ (${megabytes(bytesRead)} من ${megabytes(totalBytes)} ميجا)"
            } else {
                "بينزّل… ${megabytes(bytesRead)} ميجا"
            },
            color = DashboardPalette.Foreground,
            fontSize = 12.sp,
        )
        if (fraction != null) {
            Box(
                modifier = Modifier
                    .padding(top = 8.dp)
                    .fillMaxWidth()
                    .height(6.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(DashboardPalette.SurfaceAlt),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth(fraction)
                        .fillMaxHeight()
                        .clip(RoundedCornerShape(999.dp))
                        .background(DashboardPalette.Primary),
                )
            }
        }
        Text(
            "سيبه يخلّص، مش هياخد وقت.",
            color = DashboardPalette.MutedForeground,
            fontSize = 11.sp,
            modifier = Modifier.padding(top = 6.dp),
        )
    }
}

/** Locale.US so the decimal point never turns into a comma on an Arabic-locale phone. */
private fun megabytes(bytes: Long): String =
    String.format(Locale.US, "%.1f", bytes / 1_048_576.0)
