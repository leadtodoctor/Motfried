package com.leadtodoctor.sales.data

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * Stores the login session. The token is a bearer credential for this rep's entire
 * lead list, so it is encrypted at rest via the Android Keystore rather than sitting
 * in a plain SharedPreferences XML file that any backup or rooted device could read.
 */
class SessionStore(context: Context) {

    private val prefs: SharedPreferences = buildPrefs(context)

    var token: String?
        get() = prefs.getString("token", null)
        set(value) = prefs.edit().putString("token", value).apply()

    var userName: String?
        get() = prefs.getString("userName", null)
        set(value) = prefs.edit().putString("userName", value).apply()

    /**
     * Call-log `PHONE_ACCOUNT_ID` of the rep's work SIM. Only calls on this line count
     * towards their daily figures, so personal calls on a second SIM are excluded.
     * Null means no line has been chosen yet and everything is counted.
     */
    var workLineAccountId: String?
        get() = prefs.getString("workLineAccountId", null)
        set(value) = prefs.edit().putString("workLineAccountId", value).apply()

    /**
     * Which WhatsApp the rep wants messages to open in, when the phone has more than one.
     * Null means never chosen - see [WhatsappApps.resolve], which only asks when it has to.
     */
    var whatsappPackage: String?
        get() = prefs.getString("whatsappPackage", null)
        set(value) = prefs.edit().putString("whatsappPackage", value).apply()

    var workLineLabel: String?
        get() = prefs.getString("workLineLabel", null)
        set(value) = prefs.edit().putString("workLineLabel", value).apply()

    /** Distinguishes "not chosen yet" from "deliberately counting every line". */
    var workLineChosen: Boolean
        get() = prefs.getBoolean("workLineChosen", false)
        set(value) = prefs.edit().putBoolean("workLineChosen", value).apply()

    /**
     * What claim-status last reported as available, so [NewLeadsReceiver] can tell "new
     * leads arrived" apart from "the count went down because someone claimed". -1 means
     * no background check has run yet, which suppresses the very first comparison - the
     * app has no real prior count to compare against on a fresh login.
     */
    var lastKnownAvailableLeads: Int
        get() = prefs.getInt("lastKnownAvailableLeads", -1)
        set(value) = prefs.edit().putInt("lastKnownAvailableLeads", value).apply()

    /**
     * Signs out. The work-line choice is deliberately kept: it describes this phone's SIM,
     * not the person, and the choice screen promises it is made once per device - wiping
     * it here would re-show a "one time only" gate on every login.
     */
    fun clear() {
        val lineId = workLineAccountId
        val lineLabel = workLineLabel
        val lineChosen = workLineChosen
        prefs.edit().clear().apply()
        if (lineChosen) {
            workLineAccountId = lineId
            workLineLabel = lineLabel
            workLineChosen = true
        }
    }

    private companion object {
        const val FILE_NAME = "session_secure"

        fun buildPrefs(context: Context): SharedPreferences {
            return try {
                create(context)
            } catch (e: Exception) {
                // A keystore entry can be invalidated (restored device, changed lock
                // screen), which makes the existing file permanently unreadable. Dropping
                // it costs the user one re-login instead of bricking the app on launch.
                Log.w("SessionStore", "Encrypted prefs unreadable, recreating", e)
                context.deleteSharedPreferences(FILE_NAME)
                create(context)
            }
        }

        fun create(context: Context): SharedPreferences {
            val masterKey = MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            return EncryptedSharedPreferences.create(
                context,
                FILE_NAME,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
            )
        }
    }
}
