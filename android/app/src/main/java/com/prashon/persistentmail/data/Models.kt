package com.prashon.persistentmail.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** The server may add fields at any time. */
val AppJson = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
}

@Serializable
data class Credentials(
    val baseUrl: String,
    val deviceId: String,
    val token: String,
    val email: String,
    val mailDomain: String,
    val deviceLabel: String,
    val hideDetails: Boolean = false,
    val pushEnabled: Boolean = false,
) {
    /** Keeps the token out of logs and crash reports. */
    override fun toString() = "Credentials(deviceId=$deviceId)"
}

@Serializable
class PairRequest(val code: String, val deviceLabel: String)

@Serializable
class PairResponse(val deviceId: String, val token: String, val email: String, val mailDomain: String)

@Serializable
data class InboxDto(
    val id: String,
    val localPart: String,
    val address: String,
    val createdAt: String,
    val messageCount: Int,
    val maxMessages: Int,
    val evictionWarning: Boolean,
)

/** Shown until the server has told its own limit. */
const val DEFAULT_MAX_INBOXES = 30

@Serializable
class InboxList(val inboxes: List<InboxDto>, val maxInboxesPerAccount: Int = DEFAULT_MAX_INBOXES)

@Serializable
class InboxAnswer(val inbox: InboxDto)

@Serializable
data class MessageSummaryDto(
    val id: String,
    val inboxId: String,
    val receivedAt: String,
    val envelopeFrom: String? = null,
    val sender: String? = null,
    val subject: String? = null,
    val attachmentCount: Int = 0,
    val otpCount: Int = 0,
    val linkCount: Int = 0,
)

@Serializable
class MessagePage(
    val inbox: InboxDto,
    val messages: List<MessageSummaryDto>,
    val nextCursor: String? = null,
)

@Serializable
class MessageAnswer(val message: MessageDetail)

@Serializable
data class MessageDetail(
    val id: String,
    val inboxId: String,
    val receivedAt: String,
    val envelopeFrom: String? = null,
    val sender: String? = null,
    val subject: String? = null,
    val headers: List<MessageHeader> = emptyList(),
    val authSummary: AuthSummary = AuthSummary(),
    val textBody: String = "",
    val sanitizedHtml: String = "",
    val bodyTruncated: Boolean = false,
    val attachments: List<Attachment> = emptyList(),
    val extractedCandidates: Candidates = Candidates(),
    val rawSizeBytes: Long = 0,
)

@Serializable
data class MessageHeader(val name: String, val value: String)

@Serializable
data class AuthSummary(
    val available: Boolean = false,
    val spf: String? = null,
    val dkim: String? = null,
    val dmarc: String? = null,
)

@Serializable
data class Attachment(val filename: String? = null, val contentType: String, val sizeBytes: Long = 0)

@Serializable
data class Candidates(
    val otps: List<OtpCandidate> = emptyList(),
    val links: List<LinkCandidate> = emptyList(),
)

@Serializable
data class OtpCandidate(val value: String, val confidence: String, val contextLabel: String)

@Serializable
data class LinkCandidate(val url: String, val label: String? = null)
