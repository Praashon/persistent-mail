package com.prashon.persistentmail.data

import android.content.Context
import androidx.datastore.core.CorruptionException
import androidx.datastore.core.DataStore
import androidx.datastore.core.DataStoreFactory
import androidx.datastore.core.Serializer
import androidx.datastore.core.handlers.ReplaceFileCorruptionHandler
import androidx.datastore.dataStoreFile
import com.google.crypto.tink.Aead
import com.google.crypto.tink.KeyTemplates
import com.google.crypto.tink.RegistryConfiguration
import com.google.crypto.tink.aead.AeadConfig
import com.google.crypto.tink.integration.android.AndroidKeysetManager
import java.io.InputStream
import java.io.OutputStream
import java.security.GeneralSecurityException
import kotlinx.serialization.SerializationException

private const val KEYSET_PREFERENCES = "credential_keyset"
private const val MASTER_KEY_URI = "android-keystore://persistent_mail_master_key"
private val ASSOCIATED_DATA = "credentials.v1".toByteArray()

/** Encrypts the credentials with a Tink key that is itself wrapped by the Android Keystore. */
class EncryptedCredentialStore(context: Context) : CredentialStore {
    private val file: DataStore<Credentials?> = DataStoreFactory.create(
        serializer = CredentialSerializer(lazy { openKeyset(context) }),
        // Unreadable credentials cannot be recovered, so the phone has to be paired again.
        corruptionHandler = ReplaceFileCorruptionHandler { null },
        produceFile = { context.dataStoreFile("credentials.bin") },
    )

    override val credentials = file.data

    override suspend fun update(transform: (Credentials?) -> Credentials?) {
        file.updateData { transform(it) }
    }
}

private fun openKeyset(context: Context): Aead {
    AeadConfig.register()
    fun open(): Aead {
        val manager = AndroidKeysetManager.Builder()
            .withSharedPref(context, "keyset", KEYSET_PREFERENCES)
            .withKeyTemplate(KeyTemplates.get("AES256_GCM"))
            .withMasterKeyUri(MASTER_KEY_URI)
            .build()
        // Tink would otherwise fall back to an unencrypted keyset on a phone with a broken Keystore.
        check(manager.isUsingKeystore) { "The Android Keystore is not available." }
        return manager.keysetHandle.getPrimitive(RegistryConfiguration.get(), Aead::class.java)
    }
    return try {
        open()
    } catch (_: Exception) {
        // The Keystore key was lost, for example after a restore. Start again with a new one.
        context.deleteSharedPreferences(KEYSET_PREFERENCES)
        open()
    }
}

private class CredentialSerializer(aead: Lazy<Aead>) : Serializer<Credentials?> {
    private val aead by aead

    override val defaultValue: Credentials? = null

    override suspend fun readFrom(input: InputStream): Credentials? {
        val encrypted = input.readBytes()
        if (encrypted.isEmpty()) return null
        return try {
            AppJson.decodeFromString<Credentials>(aead.decrypt(encrypted, ASSOCIATED_DATA).decodeToString())
        } catch (_: GeneralSecurityException) {
            throw CorruptionException("Credentials could not be decrypted.")
        } catch (_: SerializationException) {
            throw CorruptionException("Credentials could not be read.")
        }
    }

    override suspend fun writeTo(t: Credentials?, output: OutputStream) {
        if (t != null) output.write(aead.encrypt(AppJson.encodeToString(t).toByteArray(), ASSOCIATED_DATA))
    }
}
