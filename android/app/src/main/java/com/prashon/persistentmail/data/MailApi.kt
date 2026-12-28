package com.prashon.persistentmail.data

import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody

/** `message` is safe to show: the server's error texts are fixed and hold no private data. */
open class ApiException(val status: Int, val code: String, override val message: String) :
    IOException(message)

/** The server no longer accepts this device's token. */
class DeviceRevokedException : ApiException(401, "UNAUTHORIZED", "Device was revoked")

private val JSON_TYPE = "application/json".toMediaType()
private val NO_BODY = ByteArray(0).toRequestBody()

/** The JSON API of the web app. Requests and answers are never logged. */
class MailApi {
    private val http = OkHttpClient.Builder()
        .callTimeout(30, TimeUnit.SECONDS)
        // The API never redirects. Following one could hand the token to another server.
        .followRedirects(false)
        .build()

    suspend fun pair(baseUrl: String, code: String, deviceLabel: String): PairResponse {
        val body = json(AppJson.encodeToString(PairRequest(code, deviceLabel)))
        return decode(send(Request.Builder().url(url(baseUrl, "devices", "pair")).post(body).build()))
    }

    suspend fun inboxes(device: Credentials): List<InboxDto> =
        decode<InboxList>(call(device, "GET", "inboxes")).inboxes

    /** The server picks a random address when no name is given. */
    suspend fun createInbox(device: Credentials, localPart: String?): InboxDto {
        val body = localPart?.let { name -> json(buildJsonObject { put("localPart", name) }.toString()) }
        return decode<InboxAnswer>(call(device, "POST", "inboxes", body = body ?: NO_BODY)).inbox
    }

    suspend fun deleteInbox(device: Credentials, inboxId: String) {
        call(device, "DELETE", "inboxes", inboxId)
    }

    suspend fun messages(device: Credentials, inboxId: String): Pair<InboxDto, List<MessageSummaryDto>> {
        val messages = mutableListOf<MessageSummaryDto>()
        var cursor: String? = null
        while (true) {
            val page = decode<MessagePage>(
                call(device, "GET", "inboxes", inboxId, "messages") {
                    addQueryParameter("limit", "100")
                    cursor?.let { addQueryParameter("cursor", it) }
                },
            )
            messages += page.messages
            cursor = page.nextCursor ?: return page.inbox to messages
        }
    }

    suspend fun clearMessages(device: Credentials, inboxId: String) {
        call(device, "DELETE", "inboxes", inboxId, "messages")
    }

    suspend fun message(device: Credentials, inboxId: String, messageId: String): MessageDetail =
        decode<MessageAnswer>(call(device, "GET", "inboxes", inboxId, "messages", messageId)).message

    suspend fun deleteMessage(device: Credentials, inboxId: String, messageId: String) {
        call(device, "DELETE", "inboxes", inboxId, "messages", messageId)
    }

    suspend fun exportInbox(device: Credentials, inboxId: String, format: ExportFormat): String =
        call(device, "GET", "inboxes", inboxId, "export") { addQueryParameter("format", format.query) }

    suspend fun updatePush(device: Credentials, fcmToken: String?, hideDetails: Boolean) {
        val body = buildJsonObject {
            put("fcmToken", fcmToken)
            put("hideDetails", hideDetails)
        }
        call(device, "PUT", "devices", "current", "push", body = json(body.toString()))
    }

    suspend fun unpair(device: Credentials) {
        call(device, "DELETE", "devices", "current")
    }

    private fun json(text: String): RequestBody = text.toByteArray().toRequestBody(JSON_TYPE)

    private fun url(baseUrl: String, vararg path: String, query: HttpUrl.Builder.() -> Unit = {}) =
        baseUrl.toHttpUrl().newBuilder()
            .addPathSegment("api")
            .apply { path.forEach(::addPathSegment) }
            .apply(query)
            .build()

    private suspend fun call(
        device: Credentials,
        method: String,
        vararg path: String,
        body: RequestBody? = null,
        query: HttpUrl.Builder.() -> Unit = {},
    ): String {
        val request = Request.Builder()
            .url(url(device.baseUrl, *path, query = query))
            .header("Authorization", "Bearer ${device.token}")
            .method(method, body)
            .build()
        try {
            return send(request)
        } catch (error: ApiException) {
            throw if (error.status == 401) DeviceRevokedException() else error
        }
    }

    private suspend fun send(request: Request): String = runInterruptible(Dispatchers.IO) {
        val (status, text) = try {
            http.newCall(request).execute().use { it.code to it.body?.string().orEmpty() }
        } catch (_: IOException) {
            throw ApiException(0, "NETWORK_ERROR", "Could not reach the server. Check your connection.")
        }
        if (status in 200..299) text else throw serverError(status, text)
    }

    private fun serverError(status: Int, text: String): ApiException {
        val error = runCatching { AppJson.parseToJsonElement(text).jsonObject["error"] as? JsonObject }.getOrNull()
        fun field(name: String) = (error?.get(name) as? JsonPrimitive)?.contentOrNull
        return ApiException(
            status,
            field("code") ?: "REQUEST_FAILED",
            field("message") ?: "The server answered with an error ($status).",
        )
    }

    private inline fun <reified T> decode(text: String): T = try {
        AppJson.decodeFromString<T>(text)
    } catch (_: SerializationException) {
        // The original error quotes the answer, which can contain mail.
        throw ApiException(200, "UNEXPECTED_ANSWER", "The server sent an answer this app does not understand.")
    }
}

enum class ExportFormat(val query: String, val label: String, val extension: String, val mimeType: String) {
    Markdown("markdown", "Markdown", "md", "text/markdown"),
    Json("json", "JSON", "json", "application/json"),
}
