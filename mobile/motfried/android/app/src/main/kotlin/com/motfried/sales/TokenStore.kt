package com.motfried.sales

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The session token, encrypted with a key that lives in the phone's Android Keystore and never leaves it: a copy of the
 * app's files (a rooted phone, a debug backup) carries only ciphertext. Both the app (channel "motfried/secure") and the
 * background upload (SyncWorker) read it from here. A phone whose Keystore refuses (rare, some old ROMs) keeps it in the
 * app's private storage as before, so the rep is never locked out.
 */
object TokenStore {
    private const val PREFS = "motfried_secure"
    private const val ENC = "token_enc"
    private const val PLAIN = "token_plain"
    private const val ALIAS = "motfried_token_key"
    private const val TRANSFORM = "AES/GCM/NoPadding"

    fun get(context: Context): String? {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val enc = p.getString(ENC, null) ?: return p.getString(PLAIN, null)
        return try {
            val (iv, data) = enc.split(':', limit = 2).let { Base64.decode(it[0], Base64.NO_WRAP) to Base64.decode(it[1], Base64.NO_WRAP) }
            val cipher = Cipher.getInstance(TRANSFORM)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv))
            String(cipher.doFinal(data), Charsets.UTF_8)
        } catch (e: Exception) {
            null // the key is gone (a restored phone): the rep signs in again
        }
    }

    /** Saves [token], or removes it when null. Written at once (commit), so the background upload reads the new one. */
    fun set(context: Context, token: String?) {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        if (token == null) {
            p.remove(ENC).remove(PLAIN).commit()
            return
        }
        try {
            val cipher = Cipher.getInstance(TRANSFORM)
            cipher.init(Cipher.ENCRYPT_MODE, key())
            val data = cipher.doFinal(token.toByteArray(Charsets.UTF_8))
            val value = Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(data, Base64.NO_WRAP)
            p.putString(ENC, value).remove(PLAIN).commit()
        } catch (e: Exception) {
            p.putString(PLAIN, token).remove(ENC).commit()
        }
    }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }
}
