@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)

package com.prashon.persistentmail.ui

import android.text.format.Formatter
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.prashon.persistentmail.R
import com.prashon.persistentmail.data.AppJson
import com.prashon.persistentmail.data.AuthSummary
import com.prashon.persistentmail.data.ExportFormat
import com.prashon.persistentmail.data.LinkCandidate
import com.prashon.persistentmail.data.MailRepository
import com.prashon.persistentmail.data.MessageDetail
import com.prashon.persistentmail.data.OtpCandidate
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
        Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Header(message)
        Codes(message.extractedCandidates.otps)
        Links(message.extractedCandidates.links.filter { isAllowedLink(it.url) })
        Attachments(message)
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            SegmentedButton(
                selected = showHtml,
                onClick = { showHtml = true },
                shape = SegmentedButtonDefaults.itemShape(0, 2),
                enabled = hasHtml,
            ) { Text("Formatted") }
            SegmentedButton(
                selected = !showHtml,
                onClick = { showHtml = false },
                shape = SegmentedButtonDefaults.itemShape(1, 2),
            ) { Text("Plain text") }
        }
        if (message.bodyTruncated) {
            Text(
                "This message was longer than 64 KiB, so only the beginning is kept.",
                color = MaterialTheme.colorScheme.secondary,
                style = MaterialTheme.typography.bodySmall,
            )
        }
        Surface(
            Modifier.fillMaxWidth(),
            // The email's own background, from EmailDocument.kt.
            color = MaterialTheme.colorScheme.surfaceContainerLowest,
            shape = MaterialTheme.shapes.medium,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        ) {
            if (showHtml) {
                EmailWebView(message.sanitizedHtml, dark = isSystemInDarkTheme(), Modifier.fillMaxWidth())
            } else {
                SelectionContainer(Modifier.padding(16.dp)) {
                    Text(message.textBody.ifBlank { "This message has no plain text." }, style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }
}

@Composable
private fun Section(
    color: Color = MaterialTheme.colorScheme.surfaceContainer,
    content: @Composable ColumnScope.() -> Unit,
) = Surface(Modifier.fillMaxWidth(), color = color, shape = MaterialTheme.shapes.large) {
    Column(Modifier.padding(16.dp), Arrangement.spacedBy(8.dp), content = content)
}

@Composable
private fun Header(message: MessageDetail) = Section {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val small = MaterialTheme.typography.bodySmall
    val sender = parseSender(message.sender, message.envelopeFrom)
    val envelope = cleanText(message.envelopeFrom)
    SelectionContainer {
        Text(cleanText(message.subject).ifEmpty { "(No subject)" }, style = MaterialTheme.typography.headlineSmall)
    }
    Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Avatar(sender.name, sender.email?.lowercase() ?: sender.name)
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Text(sender.name, style = MaterialTheme.typography.titleMedium)
            if (sender.email != null && sender.email != sender.name) {
                Text(sender.email, color = muted, fontFamily = FontFamily.Monospace, style = small)
            }
            if (envelope.isNotEmpty() && !envelope.equals(sender.email, ignoreCase = true)) {
                Text("Envelope from: $envelope", color = muted, style = small)
            }
            Text(fullTime(message.receivedAt), color = muted, style = small)
        }
    }
    SenderChecks(message.authSummary)
}

private fun fullTime(iso: String): String =
    DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
        .format(Instant.parse(iso).atZone(ZoneId.systemDefault()))

/** Every result looks the same on purpose: a pass does not make a message safe. */
@Composable
private fun SenderChecks(auth: AuthSummary) {
    if (!auth.available) {
        Text(
            "SPF, DKIM, and DMARC results are not available.",
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodySmall,
        )
        return
    }
    var open by rememberSaveable { mutableStateOf(false) }
    Collapsible("Sender checks (informational only)", R.drawable.ic_shield, open, onToggle = { open = !open }) {
        FlowRow(
            Modifier.padding(top = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            listOf("SPF" to auth.spf, "DKIM" to auth.dkim, "DMARC" to auth.dmarc).forEach { (check, result) ->
                Pill("$check ${result ?: "none"}", color = MaterialTheme.colorScheme.surfaceContainerHighest)
            }
        }
    }
}

@Composable
private fun Codes(codes: List<OtpCandidate>) {
    if (codes.isEmpty()) return
    Section(MaterialTheme.colorScheme.primaryContainer) {
        Text(
            if (codes.size == 1) "Possible verification code" else "Possible verification codes",
            style = MaterialTheme.typography.titleSmall,
        )
        codes.forEach { Code(it.value) }
        GuessNotice()
    }
}

@Composable
private fun Code(code: String) {
    val (copied, onCopy) = rememberCopy(code, sensitive = true)
    Surface(
        onCopy,
        Modifier.fillMaxWidth().semantics { role = Role.Button },
        color = MaterialTheme.colorScheme.surfaceContainerLowest,
        shape = MaterialTheme.shapes.medium,
    ) {
        Row(
            Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                code,
                Modifier.weight(1f),
                fontFamily = FontFamily.Monospace,
                letterSpacing = 4.sp,
                style = MaterialTheme.typography.headlineMedium,
            )
            Text(if (copied) "Copied" else "Copy", style = MaterialTheme.typography.labelLarge)
            CopyIcon(copied, description = null)
        }
    }
}

@Composable
private fun Links(links: List<LinkCandidate>) {
    if (links.isEmpty()) return
    val context = LocalContext.current
    Section {
        Text("Possible links", style = MaterialTheme.typography.titleSmall)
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
                CopyButton(link.url, "Copy link")
                TextButton(onClick = { openLink(context, link.url) }) { Text("Open") }
            }
        }
        GuessNotice()
    }
}

@Composable
private fun GuessNotice() = Text(
    "Heuristic: found by guessing, so check it against the message.",
    style = MaterialTheme.typography.bodySmall,
)

@Composable
private fun Attachments(message: MessageDetail) {
    if (message.attachments.isEmpty()) return
    val context = LocalContext.current
    Section {
        Text("Attachments (details only, files are not kept)", style = MaterialTheme.typography.titleSmall)
        message.attachments.forEach {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(painterResource(R.drawable.ic_attachment), contentDescription = null, Modifier.size(16.dp))
                Text(
                    "${cleanText(it.filename).ifEmpty { "(unnamed)" }} · ${cleanText(it.contentType)} · " +
                        Formatter.formatShortFileSize(context, it.sizeBytes),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
}
