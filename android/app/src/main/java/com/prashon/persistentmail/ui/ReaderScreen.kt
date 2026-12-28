@file:OptIn(ExperimentalLayoutApi::class)

package com.prashon.persistentmail.ui

import android.text.format.Formatter
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.AssistChip
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.prashon.persistentmail.data.AppJson
import com.prashon.persistentmail.data.AuthSummary
import com.prashon.persistentmail.data.Candidates
import com.prashon.persistentmail.data.ExportFormat
import com.prashon.persistentmail.data.MailRepository
import com.prashon.persistentmail.data.MessageDetail
import com.prashon.persistentmail.mail.cleanText
import com.prashon.persistentmail.mail.isAllowedLink
import com.prashon.persistentmail.mail.messageToMarkdown
import com.prashon.persistentmail.mail.parseSender
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlinx.serialization.json.Json

private val PrettyJson = Json(AppJson) { prettyPrint = true }

class ReaderViewModel(
    private val repository: MailRepository,
    private val inboxId: String,
    private val messageId: String,
) : MailViewModel() {
    var message by mutableStateOf<MessageDetail?>(null)
        private set
    var deleted by mutableStateOf(false)
        private set

    init {
        load()
    }

    fun load() = launchBusy { message = repository.openMessage(inboxId, messageId) }

    fun delete() = launchBusy {
        repository.deleteMessage(inboxId, messageId)
        deleted = true
    }

    /** Only this message. The server's export always covers the whole inbox. */
    fun export(format: ExportFormat, share: (File) -> Unit) {
        val message = message ?: return
        launchBusy {
            val text = when (format) {
                ExportFormat.Markdown -> messageToMarkdown(message)
                ExportFormat.Json -> PrettyJson.encodeToString(message)
            }
            share(repository.writeExport("message", format, text))
        }
    }
}

@Composable
fun ReaderScreen(model: ReaderViewModel, onBack: () -> Unit) {
    val context = LocalContext.current
    val message = model.message
    var menuOpen by rememberSaveable { mutableStateOf(false) }
    var deleting by rememberSaveable { mutableStateOf(false) }

    LaunchedEffect(model.deleted) { if (model.deleted) onBack() }

    AppScreen(
        title = "Message",
        model = model,
        onBack = onBack,
        actions = {
            IconButton(onClick = { menuOpen = true }, enabled = message != null) {
                Icon(Icons.Default.Share, contentDescription = "Share message")
            }
            DropdownMenu(menuOpen, onDismissRequest = { menuOpen = false }) {
                ExportFormat.entries.forEach { format ->
                    DropdownMenuItem(
                        text = { Text("Share as ${format.label}") },
                        onClick = {
                            menuOpen = false
                            model.export(format) { shareFile(context, it, format) }
                        },
                    )
                }
            }
            IconButton(onClick = { deleting = true }, enabled = !model.busy) {
                Icon(Icons.Default.Delete, contentDescription = "Delete message")
            }
        },
    ) { padding ->
        Column(Modifier.padding(padding)) {
            if (model.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (message != null) {
                MessageContent(message)
            } else if (!model.busy) {
                TextButton(onClick = { model.load() }, Modifier.padding(16.dp)) { Text("Try again") }
            }
        }
    }

    if (deleting) {
        ConfirmDialog(
            title = "Delete this message?",
            text = "It is deleted for good and cannot be restored.",
            confirmLabel = "Delete",
            onDismiss = { deleting = false },
            onConfirm = { model.delete() },
        )
    }
}

@Composable
private fun MessageContent(message: MessageDetail) {
    val hasHtml = message.sanitizedHtml.isNotBlank()
    var showHtml by rememberSaveable { mutableStateOf(hasHtml) }
    Column(
        Modifier.verticalScroll(rememberScrollState()).padding(bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp)) {
            Header(message)
            CandidatesCard(message.extractedCandidates)
            Attachments(message)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(showHtml, onClick = { showHtml = true }, enabled = hasHtml, label = { Text("Formatted") })
                FilterChip(!showHtml, onClick = { showHtml = false }, label = { Text("Plain text") })
            }
            if (message.bodyTruncated) {
                Text(
                    "This message was longer than 64 KiB, so only the beginning is kept.",
                    color = MaterialTheme.colorScheme.secondary,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        if (showHtml) {
            EmailWebView(message.sanitizedHtml, dark = isSystemInDarkTheme(), Modifier.fillMaxWidth())
        } else {
            SelectionContainer(Modifier.padding(horizontal = 16.dp)) {
                Text(message.textBody.ifBlank { "This message has no plain text." }, style = MaterialTheme.typography.bodyLarge)
            }
        }
    }
}

@Composable
private fun Header(message: MessageDetail) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val small = MaterialTheme.typography.bodySmall
    val sender = parseSender(message.sender, message.envelopeFrom)
    val envelope = cleanText(message.envelopeFrom)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        SelectionContainer {
            Text(cleanText(message.subject).ifEmpty { "(No subject)" }, style = MaterialTheme.typography.headlineSmall)
        }
        Text(sender.name, style = MaterialTheme.typography.titleMedium)
        if (sender.email != null && sender.email != sender.name) {
            Text(sender.email, color = muted, fontFamily = FontFamily.Monospace, style = small)
        }
        if (envelope.isNotEmpty() && !envelope.equals(sender.email, ignoreCase = true)) {
            Text("Envelope from: $envelope", color = muted, style = small)
        }
        Text(fullTime(message.receivedAt), color = muted, style = small)
        Text(describeAuth(message.authSummary), color = muted, style = small)
    }
}

private fun fullTime(iso: String): String =
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
        .format(Instant.parse(iso).atZone(ZoneId.systemDefault()))

private fun describeAuth(auth: AuthSummary): String =
    if (auth.available) {
        "SPF ${auth.spf ?: "none"} · DKIM ${auth.dkim ?: "none"} · DMARC ${auth.dmarc ?: "none"} (informational only)"
    } else {
        "SPF, DKIM, and DMARC results are not available."
    }

@Composable
private fun CandidatesCard(candidates: Candidates) {
    val context = LocalContext.current
    val links = candidates.links.filter { isAllowedLink(it.url) }
    if (candidates.otps.isEmpty() && links.isEmpty()) return
    Surface(color = MaterialTheme.colorScheme.surfaceContainer, shape = MaterialTheme.shapes.medium) {
        Column(Modifier.fillMaxWidth().padding(12.dp), Arrangement.spacedBy(4.dp)) {
            Text("Possible codes and links", style = MaterialTheme.typography.titleSmall)
            Text(
                "Heuristic: found by guessing, so check them against the message.",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodySmall,
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                candidates.otps.forEach { otp ->
                    AssistChip(
                        onClick = { copy(context, otp.value, sensitive = true) },
                        label = { Text("Copy ${otp.value}", fontFamily = FontFamily.Monospace) },
                    )
                }
            }
            links.forEach { link ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        link.url,
                        Modifier.weight(1f),
                        fontFamily = FontFamily.Monospace,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodySmall,
                    )
                    TextButton(onClick = { copy(context, link.url) }) { Text("Copy") }
                    TextButton(onClick = { openLink(context, link.url) }) { Text("Open") }
                }
            }
        }
    }
}

@Composable
private fun Attachments(message: MessageDetail) {
    if (message.attachments.isEmpty()) return
    val context = LocalContext.current
    Surface(color = MaterialTheme.colorScheme.surfaceContainer, shape = MaterialTheme.shapes.medium) {
        Column(Modifier.fillMaxWidth().padding(12.dp), Arrangement.spacedBy(4.dp)) {
            Text("Attachments (details only, files are not kept)", style = MaterialTheme.typography.titleSmall)
            message.attachments.forEach {
                Text(
                    "${cleanText(it.filename).ifEmpty { "(unnamed)" }} · ${cleanText(it.contentType)} · " +
                        Formatter.formatShortFileSize(context, it.sizeBytes),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
}
