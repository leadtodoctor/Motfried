package com.leadtodoctor.sales.ui.screens

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import com.leadtodoctor.sales.ui.theme.pressScale

private val CALL_PERMISSIONS = arrayOf(Manifest.permission.CALL_PHONE, Manifest.permission.READ_PHONE_STATE)

fun hasCallPermissions(context: Context): Boolean =
    CALL_PERMISSIONS.all { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }

fun hasCallLogPermission(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CALL_LOG) == PackageManager.PERMISSION_GRANTED

/** Opens this app's page in system settings - the only way back once a permission is "never ask again". */
fun openAppSettings(context: Context) {
    val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
}

/**
 * Places a call directly, the same way the auto-dialer does. Falls back to the system
 * dialer with the number filled in if the permission was pulled between the check and
 * the call, so the tap always does *something* visible.
 */
fun placeCall(context: Context, phone: String) {
    try {
        context.startActivity(Intent(Intent.ACTION_CALL, Uri.parse("tel:$phone")))
    } catch (_: SecurityException) {
        context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$phone")))
    }
}

/** Handle returned by [rememberCallPermission]: ask, and know whether the rep said no. */
class CallPermissionRequester(
    val request: () -> Unit,
    val denied: Boolean,
    val dismissDenied: () -> Unit,
)

/**
 * Wraps the CALL_PHONE + READ_PHONE_STATE runtime request. [onGranted] runs immediately
 * when both are already held, or after the system dialog if the rep grants them; a refusal
 * flips [CallPermissionRequester.denied] so the caller can show [CallPermissionDeniedDialog].
 */
@Composable
fun rememberCallPermission(onGranted: () -> Unit): CallPermissionRequester {
    val context = LocalContext.current
    val latestOnGranted by rememberUpdatedState(onGranted)
    var denied by remember { mutableStateOf(false) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
        if (results.values.all { it }) latestOnGranted() else denied = true
    }
    return CallPermissionRequester(
        request = {
            if (hasCallPermissions(context)) latestOnGranted() else launcher.launch(CALL_PERMISSIONS)
        },
        denied = denied,
        dismissDenied = { denied = false },
    )
}

/** Shown after a refusal: explains what stops working and offers the settings page. */
@Composable
fun CallPermissionDeniedDialog(visible: Boolean, onDismiss: () -> Unit) {
    if (!visible) return
    val context = LocalContext.current
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = DashboardPalette.Surface,
        titleContentColor = DashboardPalette.Foreground,
        textContentColor = DashboardPalette.MutedForeground,
        title = { Text("محتاجين إذن الاتصال") },
        text = { Text("من غير إذن إجراء المكالمات ومتابعة حالة المكالمة، التطبيق مش هيقدر يتصل بالعملاء. فعّل الإذن من إعدادات التطبيق.") },
        confirmButton = {
            TextButton(onClick = { onDismiss(); openAppSettings(context) }) { Text("افتح الإعدادات", color = DashboardPalette.Primary) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("لاحقاً", color = DashboardPalette.MutedForeground) }
        },
    )
}

/**
 * The inline explanation shown above the outcome buttons when READ_CALL_LOG is missing.
 * The server refuses every "responded" outcome without a synced connected call, and the
 * sync cannot read the log without this permission - so the buttons are not just greyed,
 * the reason and the fix sit right next to them.
 */
@Composable
fun CallLogPermissionNotice(onRequest: () -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(DashboardPalette.Warning.copy(alpha = 0.12f))
            .padding(14.dp),
    ) {
        Text(
            "عشان تسجّل «مهتم» أو «غير مهتم» أو «متابعة» أو حجز، لازم السيستم يتأكد إنك اتصلت بالعميل فعلاً — وده محتاج إذن قراءة سجل المكالمات.",
            color = DashboardPalette.Foreground,
            fontSize = 12.sp,
        )
        // Same pill as ChooseWorkLineScreen's "إعطاء الإذن".
        Row(
            modifier = Modifier
                .padding(top = 10.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                .pressScale()
                .clickable(role = Role.Button, onClick = onRequest)
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("إعطاء الإذن", color = DashboardPalette.PrimaryForeground, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
        }
    }
}
