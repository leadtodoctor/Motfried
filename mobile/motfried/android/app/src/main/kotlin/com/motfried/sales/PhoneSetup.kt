package com.motfried.sales

import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings

/**
 * What a phone needs so the app keeps working in the background: Android's battery optimisation off for the app,
 * and, on makers that block apps from starting on their own (Xiaomi, Oppo, Realme, Vivo, Huawei, Honor, Transsion…),
 * the maker's "auto-start" switch. The battery state can be read; the auto-start switch cannot, so the rep confirms it.
 */
object PhoneSetup {
    private val AUTOSTART: Map<String, List<ComponentName>> = mapOf(
        "xiaomi" to listOf(ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")),
        "oppo" to listOf(
            ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
            ComponentName("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
            ComponentName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
        ),
        "vivo" to listOf(
            ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
            ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"),
        ),
        "huawei" to listOf(
            ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
            ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"),
        ),
        "transsion" to listOf(ComponentName("com.transsion.phonemaster", "com.cyin.himgr.autostart.AutoStartActivity")),
        "letv" to listOf(ComponentName("com.letv.android.letvsafe", "com.letv.android.letvsafe.AutobootManageActivity")),
        "asus" to listOf(ComponentName("com.asus.mobilemanager", "com.asus.mobilemanager.autostart.AutoStartActivity")),
    )

    private fun family(): String? {
        val m = Build.MANUFACTURER.lowercase()
        return when {
            m in setOf("xiaomi", "redmi", "poco") -> "xiaomi"
            m in setOf("oppo", "realme", "oneplus") -> "oppo"
            m in setOf("vivo", "iqoo") -> "vivo"
            m in setOf("huawei", "honor") -> "huawei"
            m in setOf("infinix", "tecno", "itel") -> "transsion"
            m == "letv" -> "letv"
            m == "asus" -> "asus"
            else -> null
        }
    }

    fun state(context: Context): Map<String, Any?> {
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        return mapOf(
            "batteryRestricted" to !pm.isIgnoringBatteryOptimizations(context.packageName),
            "autostartNeeded" to (family() != null),
            "manufacturer" to Build.MANUFACTURER,
            // the lead's name over the call screen (CallerId)
            "overlay" to Settings.canDrawOverlays(context),
        )
    }

    /** The system's "display over other apps" switch for this app. */
    fun requestOverlay(activity: Activity): Boolean {
        val direct = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${activity.packageName}"))
        if (tryStart(activity, direct)) return true
        return tryStart(activity, Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION))
    }

    /** The system's "let this app run in the background" prompt, or the battery settings list when a phone hides it. */
    fun requestBattery(activity: Activity): Boolean {
        val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${activity.packageName}"))
        if (tryStart(activity, direct)) return true
        return tryStart(activity, Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
    }

    /** The maker's auto-start screen; failing that, the app's own settings page. */
    fun openAutostart(activity: Activity): String {
        val f = family()
        val candidates = if (f == null) emptyList() else AUTOSTART[f] ?: emptyList()
        for (c in candidates) {
            if (tryStart(activity, Intent().setComponent(c))) return "opened"
        }
        val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${activity.packageName}"))
        return if (tryStart(activity, details)) "app_settings" else "none"
    }

    private fun tryStart(activity: Activity, intent: Intent): Boolean = try {
        activity.startActivity(intent)
        true
    } catch (e: Exception) {
        false
    }
}
