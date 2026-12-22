package app.hfsmediasuite.player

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
 * The saved HFS login. The password is encrypted with a key that lives in the phone's keystore
 * (it never leaves it, and can't be copied off with a backup); only the encrypted form is in the app's settings.
 */
object Login {
    private const val ALIAS = "media-suite-login"

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build())
        return gen.generateKey()
    }

    private fun prefs(c: Context) = c.getSharedPreferences("hfsmediasuite", Context.MODE_PRIVATE)

    fun save(c: Context, user: String, pass: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val sealed = cipher.doFinal(pass.toByteArray())
        prefs(c).edit()
            .putString("loginUser", user)
            .putString("loginIv", Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
            .putString("loginPass", Base64.encodeToString(sealed, Base64.NO_WRAP))
            .apply()
    }

    fun saved(c: Context): Pair<String, String>? {
        val p = prefs(c)
        val user = p.getString("loginUser", null) ?: return null
        val iv = p.getString("loginIv", null) ?: return null
        val sealed = p.getString("loginPass", null) ?: return null
        return runCatching {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
            user to String(cipher.doFinal(Base64.decode(sealed, Base64.NO_WRAP)))
        }.getOrNull()
    }

    fun clear(c: Context) { prefs(c).edit().remove("loginUser").remove("loginIv").remove("loginPass").apply() }
}
