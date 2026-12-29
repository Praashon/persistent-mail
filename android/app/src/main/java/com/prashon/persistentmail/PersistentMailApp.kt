package com.prashon.persistentmail

import android.app.Application
import androidx.room.Room
import com.google.firebase.messaging.FirebaseMessaging
import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.data.EncryptedCredentialStore
import com.prashon.persistentmail.data.MailApi
import com.prashon.persistentmail.data.MailDatabase
import com.prashon.persistentmail.data.MailRepository
import com.prashon.persistentmail.data.Session
import com.prashon.persistentmail.data.themeStore
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext

class PersistentMailApp : Application() {
    val credentialStore by lazy { EncryptedCredentialStore(this) }
    val themeStore by lazy { themeStore(this) }

    private val database by lazy {
        Room.databaseBuilder(this, MailDatabase::class.java, "mail.db")
            // Only a copy of the server's mail, so a new version may start empty.
            .fallbackToDestructiveMigration(dropAllTables = true)
            .build()
    }
    private val exportDir by lazy { File(cacheDir, "exports") }

    val session by lazy {
        Session(credentialStore) {
            withContext(Dispatchers.IO) {
                database.clearAllTables()
                exportDir.deleteRecursively()
            }
        }
    }

    val repository by lazy {
        MailRepository(MailApi(), database.mail(), session, exportDir) {
            try {
                FirebaseMessaging.getInstance().token.await()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                throw ApiException(0, "PUSH_UNAVAILABLE", "Google's notification service is not available right now.")
            }
        }
    }
}
