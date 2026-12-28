package com.prashon.persistentmail.push

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.prashon.persistentmail.MainActivity
import com.prashon.persistentmail.PersistentMailApp
import com.prashon.persistentmail.R
import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.mail.cleanText
import java.util.UUID
import kotlinx.coroutines.runBlocking

private const val CHANNEL_ID = "new_mail"
private const val EXTRA_INBOX = "inboxId"
private const val EXTRA_MESSAGE = "messageId"

data class MessageLink(val inboxId: String, val messageId: String)

/** Null unless both values are IDs. They arrive from outside the app. */
fun messageLink(inboxId: String?, messageId: String?): MessageLink? = runCatching {
    MessageLink(UUID.fromString(inboxId).toString(), UUID.fromString(messageId).toString())
}.getOrNull()

fun Intent.messageLink() = messageLink(getStringExtra(EXTRA_INBOX), getStringExtra(EXTRA_MESSAGE))

fun canNotify(context: Context): Boolean =
    NotificationManagerCompat.from(context).areNotificationsEnabled() &&
        (
            Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        )

/** Firebase calls both methods on a background thread and waits for them. */
class PushService : FirebaseMessagingService() {
    private val app get() = application as PersistentMailApp

    override fun onNewToken(token: String) {
        try {
            runBlocking { app.repository.renewPush() }
        } catch (_: ApiException) {
            // The app sends the address again the next time it opens.
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val device = runBlocking { app.session.current() } ?: return
        val link = messageLink(message.data["inboxId"], message.data["messageId"]) ?: return
        if (!device.pushEnabled) return
        val hide = device.hideDetails
        showNewMail(
            this,
            link,
            title = cleanText(message.data["title"]).takeUnless { hide || it.isEmpty() } ?: "New email",
            body = if (hide) "" else cleanText(message.data["body"]),
        )
    }
}

@SuppressLint("MissingPermission") // canNotify() checks it.
fun showNewMail(context: Context, link: MessageLink, title: String, body: String) {
    if (!canNotify(context)) return
    val notifications = NotificationManagerCompat.from(context)
    notifications.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "New mail", NotificationManager.IMPORTANCE_HIGH),
    )
    val open = Intent(context, MainActivity::class.java)
        .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        .putExtra(EXTRA_INBOX, link.inboxId)
        .putExtra(EXTRA_MESSAGE, link.messageId)
    val id = link.messageId.hashCode()
    fun builder(title: String) = NotificationCompat.Builder(context, CHANNEL_ID)
        .setSmallIcon(R.drawable.ic_notification)
        .setContentTitle(title)
    val notification = builder(title)
        .setContentText(body)
        .setCategory(NotificationCompat.CATEGORY_EMAIL)
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        // A lock screen that hides sensitive content shows this version instead.
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setPublicVersion(builder("New email").build())
        .setContentIntent(
            PendingIntent.getActivity(
                context,
                id,
                open,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            ),
        )
        .setAutoCancel(true)
        .build()
    notifications.notify(id, notification)
}
