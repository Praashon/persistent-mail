@file:OptIn(ExperimentalMaterial3Api::class)

package com.prashon.persistentmail.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.data.ExportFormat
import com.prashon.persistentmail.data.MailRepository
import com.prashon.persistentmail.data.MessageRow
import com.prashon.persistentmail.mail.cleanText
import com.prashon.persistentmail.mail.parseSender
import java.io.File
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

private const val WAIT_SECONDS = 90
private const val WAIT_INTERVAL_SECONDS = 5

class MessagesViewModel(private val repository: MailRepository, private val inboxId: String) : MailViewModel() {
    val inbox = repository.inbox(inboxId).stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    /** Null until the saved messages are read. */
    val mail = repository.messages(inboxId).stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    /** Above zero while waiting for mail. */
    var secondsLeft by mutableIntStateOf(0)
        private set
    private var waiting: Job? = null

    init {
        refresh()
    }

    fun refresh() = launchBusy { repository.refreshMessages(inboxId) }

    fun clear() = launchBusy { repository.clearMessages(inboxId) }

    fun delete(messageId: String) = launchBusy { repository.deleteMessage(inboxId, messageId) }

    fun export(format: ExportFormat, share: (File) -> Unit) = launchBusy {
        share(repository.exportInbox(inboxId, format))
    }

    /** Checks every 5 seconds and always stops after 90, as PLAN.md requires. */
    fun waitForMail() {
        if (waiting?.isActive == true) return
        waiting = viewModelScope.launch {
            var check: Job? = null
            try {
                for (left in WAIT_SECONDS downTo 1) {
                    secondsLeft = left
                    if ((WAIT_SECONDS - left) % WAIT_INTERVAL_SECONDS == 0 && check?.isActive != true) {
                        check = launch { checkForMail() }
                    }
                    delay(1_000)
                }
            } finally {
                secondsLeft = 0
            }
        }
    }

    fun stopWaiting() {
        waiting?.cancel()
    }

    private suspend fun checkForMail() {
        try {
            val count = repository.refreshMessages(inboxId)
            if (count > 0) messages.send(if (count == 1) "1 new message" else "$count new messages")
        } catch (error: ApiException) {
            messages.send(error.message)
            stopWaiting()
        }
    }
}

@Composable
fun MessagesScreen(model: MessagesViewModel, onOpen: (String) -> Unit, onBack: () -> Unit) {
    val context = LocalContext.current
    val inbox by model.inbox.collectAsStateWithLifecycle()
    val mail by model.mail.collectAsStateWithLifecycle()
    var menuOpen by rememberSaveable { mutableStateOf(false) }
    var clearing by rememberSaveable { mutableStateOf(false) }
    var deletingId by rememberSaveable { mutableStateOf<String?>(null) }

    // Nothing is checked while the app is in the background.
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { model.stopWaiting() }

    AppScreen(
        title = inbox?.localPart ?: "Inbox",
        model = model,
        onBack = onBack,
        actions = {
            IconButton(onClick = { menuOpen = true }) {
                Icon(Icons.Default.MoreVert, contentDescription = "More")
            }
            DropdownMenu(menuOpen, onDismissRequest = { menuOpen = false }) {
                ExportFormat.entries.forEach { format ->
                    DropdownMenuItem(
                        text = { Text("Export inbox as ${format.label}") },
                        onClick = {
                            menuOpen = false
                            model.export(format) { shareFile(context, it, format) }
                        },
                    )
                }
                DropdownMenuItem(
                    text = { Text("Clear all messages", color = MaterialTheme.colorScheme.error) },
                    enabled = mail?.isNotEmpty() == true,
                    onClick = {
                        menuOpen = false
                        clearing = true
                    },
                )
            }
        },
    ) { padding ->
        PullToRefreshBox(
            isRefreshing = model.busy,
            onRefresh = { model.refresh() },
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
                inbox?.let { inbox ->
                    item {
                        Column(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(4.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(inbox.address, Modifier.weight(1f), fontFamily = FontFamily.Monospace)
                                TextButton(onClick = { copy(context, inbox.address) }) { Text("Copy") }
                            }
                            if (inbox.evictionWarning) EvictionNotice(inbox.messageCount, inbox.maxMessages, Modifier.fillMaxWidth())
                            val waiting = model.secondsLeft > 0
                            FilterChip(
                                selected = waiting,
                                onClick = { if (waiting) model.stopWaiting() else model.waitForMail() },
                                label = { Text(if (waiting) "Waiting… ${model.secondsLeft}s · tap to stop" else "Wait for mail") },
                            )
                        }
                    }
                }
                if (mail?.isEmpty() == true) {
                    item {
                        Text(
                            "No messages. Pull down to check again.",
                            Modifier.fillMaxWidth().padding(top = 72.dp),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            textAlign = TextAlign.Center,
                        )
                    }
                }
                items(mail.orEmpty(), key = { it.id }) { message ->
                    MessageItem(message, onOpen = { onOpen(message.id) }, onDelete = { deletingId = message.id })
                    HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.outlineVariant)
                }
            }
        }
    }

    if (clearing) {
        ConfirmDialog(
            title = "Clear all messages?",
            text = "Every message in this inbox is deleted for good. The address stays active and keeps receiving mail.",
            confirmLabel = "Clear messages",
            onDismiss = { clearing = false },
            onConfirm = { model.clear() },
        )
    }
    deletingId?.let { id ->
        ConfirmDialog(
            title = "Delete this message?",
            text = "It is deleted for good and cannot be restored.",
            confirmLabel = "Delete",
            onDismiss = { deletingId = null },
            onConfirm = { model.delete(id) },
        )
    }
}

@Composable
private fun MessageItem(message: MessageRow, onOpen: () -> Unit, onDelete: () -> Unit) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onOpen).padding(start = 16.dp, top = 12.dp, end = 4.dp, bottom = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    parseSender(message.sender, message.envelopeFrom).name,
                    Modifier.weight(1f),
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(relativeTime(message.receivedAt), color = muted, style = MaterialTheme.typography.bodySmall)
            }
            Text(
                cleanText(message.subject).ifEmpty { "(No subject)" },
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.bodyMedium,
            )
            val signs = listOfNotNull(
                "Possible code".takeIf { message.otpCount > 0 },
                when (message.attachmentCount) {
                    0 -> null
                    1 -> "1 attachment"
                    else -> "${message.attachmentCount} attachments"
                },
            )
            if (signs.isNotEmpty()) {
                Text(
                    signs.joinToString(" · "),
                    color = MaterialTheme.colorScheme.secondary,
                    style = MaterialTheme.typography.labelMedium,
                )
            }
        }
        IconButton(onClick = onDelete) {
            Icon(Icons.Default.Delete, contentDescription = "Delete message", tint = muted)
        }
    }
}
