package com.motfried.sales

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager

/**
 * Places a call straight from the app (no trip through the phone's dialer screen), on the rep's work SIM when the
 * phone can tell which one that is. The work line is the PHONE_ACCOUNT_ID the call log reports for that SIM, which
 * on most phones is also the id of the SIM's PhoneAccountHandle.
 */
object PhoneCaller {
    /** "placed", "no_permission" or "failed". */
    fun place(context: Context, phone: String, workLine: String?): String {
        // the call screen names the lead (CallerId), also when the phone's dialer places it instead
        CallerId.noteDialed(context, phone)
        if (context.checkSelfPermission(Manifest.permission.CALL_PHONE) != PackageManager.PERMISSION_GRANTED) return "no_permission"
        val intent = Intent(Intent.ACTION_CALL, Uri.fromParts("tel", phone, null))
        handleFor(context, workLine)?.let { intent.putExtra(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, it) }
        return try {
            context.startActivity(intent)
            "placed"
        } catch (e: SecurityException) {
            "no_permission"
        } catch (e: Exception) {
            "failed"
        }
    }

    /** The phone's SIMs that can place calls: id (as the call log reports it on most phones) and the SIM's own name. */
    @SuppressLint("MissingPermission")
    fun sims(context: Context): List<Map<String, String>> {
        if (context.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) return emptyList()
        return try {
            val telecom = context.getSystemService(Context.TELECOM_SERVICE) as TelecomManager
            telecom.callCapablePhoneAccounts.mapIndexed { i, h ->
                val label = try {
                    telecom.getPhoneAccount(h)?.label?.toString()
                } catch (e: Exception) {
                    null
                }
                mapOf("id" to h.id, "label" to (label?.takeIf { it.isNotBlank() } ?: "الشريحة ${i + 1}"))
            }
        } catch (e: Exception) {
            emptyList()
        }
    }

    /** The SIM matching the work line, or null to let the phone choose (its default or its own SIM prompt). */
    @SuppressLint("MissingPermission")
    private fun handleFor(context: Context, workLine: String?): PhoneAccountHandle? {
        if (workLine.isNullOrBlank()) return null
        if (context.checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) return null
        return try {
            val telecom = context.getSystemService(Context.TELECOM_SERVICE) as TelecomManager
            telecom.callCapablePhoneAccounts.firstOrNull { it.id == workLine }
        } catch (e: Exception) {
            null
        }
    }
}
