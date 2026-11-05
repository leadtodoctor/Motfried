package com.leadtodoctor.sales.data

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri

/**
 * Which WhatsApp a message should open in.
 *
 * Plenty of the reps run both WhatsApp and WhatsApp Business on one phone - the clinic's
 * line on one, their own on the other. Handing the chat to Android with no package named
 * meant whichever app the phone had been told to prefer took every message, and a rep who
 * wanted the other one had to leave the app, open it themselves and paste the number. So
 * the choice is asked once and remembered, and the number is copyable for the times it is
 * not enough.
 *
 * Package visibility on Android 11+ needs the matching <queries> block in the manifest, or
 * [installed] answers "neither" on a phone that has both.
 */
object WhatsappApps {

    const val CONSUMER = "com.whatsapp"
    const val BUSINESS = "com.whatsapp.w4b"

    data class Choice(val packageName: String, val label: String)

    private val KNOWN = listOf(
        Choice(CONSUMER, "واتساب"),
        Choice(BUSINESS, "واتساب بيزنس"),
    )

    /** The WhatsApp apps actually on this phone, in the order they are offered. */
    fun installed(context: Context): List<Choice> =
        KNOWN.filter { isInstalled(context, it.packageName) }

    private fun isInstalled(context: Context, packageName: String): Boolean = try {
        context.packageManager.getPackageInfo(packageName, 0)
        true
    } catch (_: PackageManager.NameNotFoundException) {
        false
    }

    /**
     * The app to use without asking: the remembered one while it is still installed, or the
     * only one there is. Null means the rep has both and has not chosen, which is the one
     * case worth a question.
     */
    fun resolve(context: Context, session: SessionStore): String? {
        val present = installed(context)
        val remembered = session.whatsappPackage
        if (remembered != null && present.any { it.packageName == remembered }) return remembered
        return if (present.size == 1) present.first().packageName else null
    }

    /**
     * Opens the chat. [packageName] null lets Android pick, which is also the fallback when
     * the chosen app cannot handle the link - a message that opens in the wrong WhatsApp is
     * still better than a rep staring at an error.
     */
    fun open(context: Context, url: String, packageName: String?) {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
        if (packageName != null) {
            intent.setPackage(packageName)
            try {
                context.startActivity(intent)
                return
            } catch (_: Exception) {
                // Fall through to the unrestricted intent below.
            }
        }
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
    }
}
