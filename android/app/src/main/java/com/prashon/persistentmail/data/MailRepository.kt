package com.prashon.persistentmail.data

import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Saved mail is what the screens show. The network only updates it. */
class MailRepository(
    private val api: MailApi,
    private val mail: MailDao,
    private val session: Session,
    private val exportDir: File,
    private val requestPushToken: suspend () -> String,
) {
    fun inboxes() = mail.inboxes()

    fun inbox(id: String) = mail.inbox(id)

    fun messages(inboxId: String) = mail.messages(inboxId)

    suspend fun pair(baseUrl: String, code: String, deviceLabel: String) {
        val paired = api.pair(baseUrl, code, deviceLabel)
        session.start(
            Credentials(baseUrl, paired.deviceId, paired.token, paired.email, paired.mailDomain, deviceLabel),
        )
    }

    /** Signs this phone out on the server, then removes everything saved here. */
    suspend fun unpair() {
        session.run { device ->
            api.unpair(device)
            session.end(device, null)
        }
    }

    /** For when the server cannot be reached. It keeps accepting the token until it is revoked. */
    suspend fun forgetDevice() {
        session.current()?.let { session.end(it, null) }
    }

    /** Returns how many inboxes the server allows. */
    suspend fun refreshInboxes(): Int = session.sync { device ->
        val list = api.inboxes(device)
        mail.replaceInboxes(list.inboxes.map { it.toEntity() })
        list.maxInboxesPerAccount
    }

    suspend fun createInbox(localPart: String?): InboxEntity = session.sync { device ->
        api.createInbox(device, localPart).toEntity().also { mail.saveInboxes(listOf(it)) }
    }

    suspend fun deleteInbox(inboxId: String) = session.sync { device ->
        ignoreMissing { api.deleteInbox(device, inboxId) }
        mail.deleteInbox(inboxId)
    }

    /** Returns how many messages are new to this phone. */
    suspend fun refreshMessages(inboxId: String): Int = session.sync { device ->
        try {
            val (inbox, messages) = api.messages(device, inboxId)
            mail.replaceMessages(inbox.toEntity(), messages.map { it.toRow() })
        } catch (error: ApiException) {
            if (error.status == 404) mail.deleteInbox(inboxId)
            throw error
        }
    }

    suspend fun clearMessages(inboxId: String) {
        session.sync { device -> api.clearMessages(device, inboxId) }
        refreshMessages(inboxId)
    }

    suspend fun deleteMessage(inboxId: String, messageId: String) = session.sync { device ->
        ignoreMissing { api.deleteMessage(device, inboxId, messageId) }
        mail.deleteMessage(inboxId, messageId)
    }

    /** Opened messages come from this phone, also offline. Others are fetched once and kept. */
    suspend fun openMessage(inboxId: String, messageId: String): MessageDetail {
        if (mail.message(inboxId, messageId) == null) {
            // Opened from a notification, before the list was synced.
            refreshMessages(inboxId)
        }
        mail.message(inboxId, messageId)?.detailJson?.let { return AppJson.decodeFromString(it) }
        return session.run { device ->
            try {
                val detail = api.message(device, inboxId, messageId)
                session.save(device) { mail.saveDetail(messageId, AppJson.encodeToString(detail)) }
                detail
            } catch (error: ApiException) {
                if (error.status == 404) mail.deleteMessage(inboxId, messageId)
                throw error
            }
        }
    }

    suspend fun exportInbox(inboxId: String, format: ExportFormat): File =
        writeExport("inbox", format, session.run { api.exportInbox(it, inboxId, format) })

    /** Keeps only the newest export, in the private cache folder. */
    suspend fun writeExport(name: String, format: ExportFormat, text: String): File =
        withContext(Dispatchers.IO) {
            exportDir.deleteRecursively()
            exportDir.mkdirs()
            File(exportDir, "persistent-mail-$name.${format.extension}").apply { writeText(text) }
        }

    suspend fun setPush(enabled: Boolean, hideDetails: Boolean) = session.sync { device ->
        api.updatePush(device, if (enabled) requestPushToken() else null, hideDetails)
        session.update(device) { it.copy(pushEnabled = enabled, hideDetails = hideDetails) }
    }

    /** Sends the current push address again, in case it changed or the server dropped it. */
    suspend fun renewPush() {
        session.current()?.takeIf { it.pushEnabled }?.let { setPush(true, it.hideDetails) }
    }
}

private suspend fun ignoreMissing(request: suspend () -> Unit) {
    try {
        request()
    } catch (error: ApiException) {
        if (error.status != 404) throw error
    }
}

private fun InboxDto.toEntity() =
    InboxEntity(id, localPart, address, createdAt, messageCount, maxMessages, evictionWarning)

private fun MessageSummaryDto.toRow() =
    MessageRow(id, inboxId, receivedAt, envelopeFrom, sender, subject, attachmentCount, otpCount, linkCount)
