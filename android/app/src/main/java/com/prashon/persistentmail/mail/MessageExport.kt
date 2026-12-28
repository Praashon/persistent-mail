package com.prashon.persistentmail.mail

import com.prashon.persistentmail.data.MessageDetail

/** One message in the layout of the server's inbox export (`src/lib/services/export.ts`). */
fun messageToMarkdown(message: MessageDetail): String = buildString {
    fun inline(value: String) = value.replace(Regex("[\r\n]"), " ").replace('`', '\'')

    appendLine("# ${inline(message.subject?.ifBlank { null } ?: "(No subject)")}")
    appendLine()
    appendLine("- **Received At:** ${message.receivedAt}")
    appendLine("- **From:** ${inline(message.sender ?: message.envelopeFrom ?: "(unknown)")}")
    message.envelopeFrom?.let { appendLine("- **Envelope From:** ${inline(it)}") }
    message.attachments.forEach {
        appendLine("- **Attachment (not stored):** ${inline(it.filename ?: "(unnamed)")} (${inline(it.contentType)}, ${it.sizeBytes} bytes)")
    }
    message.extractedCandidates.otps.forEach { appendLine("- **Possible code (heuristic):** `${inline(it.value)}`") }
    message.extractedCandidates.links.forEach { appendLine("- **Possible link (heuristic):** ${inline(it.url)}") }
    appendLine()
    appendLine(message.textBody.ifBlank { "_No plain-text body. Export as JSON to include the HTML._" })
}
