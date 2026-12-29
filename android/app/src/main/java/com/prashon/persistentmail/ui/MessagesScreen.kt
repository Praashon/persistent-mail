@file:OptIn(ExperimentalMaterial3Api::class)

package com.prashon.persistentmail.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.prashon.persistentmail.R
import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.data.ExportFormat
import com.prashon.persistentmail.data.InboxEntity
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
            LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 16.dp, top = 4.dp, end = 16.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                inbox?.let { inbox ->
                    item(key = "header") {
                        InboxHeader(inbox, model.secondsLeft, model::waitForMail, model::stopWaiting)
                    }
                }
                // Not while the server has messages that this phone could not fetch yet.
                if (mail?.isEmpty() == true && inbox?.messageCount == 0) {
                    item(key = "empty") {
                        EmptyState(
                            R.drawable.ic_mail,
                            "No messages",
                            "New mail shows up here. Pull down to check again, or tap Wait for mail.",
                            Modifier.animateItem(),
                        )
                    }
                }
                items(mail.orEmpty(), key = { it.id }) { message ->
                    MessageItem(
                        message,
                        onOpen = { onOpen(message.id) },
                        onDelete = { deletingId = message.id },
                        Modifier.animateItem(),
                    )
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
private fun InboxHeader(inbox: InboxEntity, secondsLeft: Int, onWait: () -> Unit, onStop: () -> Unit) = Surface(
    Modifier.fillMaxWidth(),
    color = MaterialTheme.colorScheme.surfaceContainer,
    shape = MaterialTheme.shapes.large,
) {
    Column(Modifier.padding(16.dp), Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                inbox.address,
                Modifier.weight(1f),
                fontFamily = FontFamily.Monospace,
                style = MaterialTheme.typography.bodyLarge,
            )
            CopyButton(inbox.address, "Copy address")
        }
        Capacity(inbox)
        if (inbox.evictionWarning) EvictionNotice(inbox.messageCount, inbox.maxMessages, Modifier.fillMaxWidth())
        AnimatedContent(secondsLeft > 0, label = "wait") { waiting ->
            if (waiting) {
                Waiting(secondsLeft, onStop)
            } else {
                Button(onWait, Modifier.fillMaxWidth()) {
                    Icon(painterResource(R.drawable.ic_timer), contentDescription = null, Modifier.size(18.dp))
                    Text("Wait for mail", Modifier.padding(start = 8.dp))
                }
            }
        }
    }
}

@Composable
private fun Waiting(secondsLeft: Int, onStop: () -> Unit) {
    val left by animateFloatAsState(
        secondsLeft / WAIT_SECONDS.toFloat(),
        tween(1_000, easing = LinearEasing),
        label = "time left",
    )
    val pulse by rememberInfiniteTransition(label = "pulse").animateFloat(
        initialValue = 0.3f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(800), RepeatMode.Reverse),
        label = "pulse",
    )
    Surface(color = MaterialTheme.colorScheme.primaryContainer, shape = MaterialTheme.shapes.medium) {
        Column(Modifier.fillMaxWidth().padding(start = 16.dp, top = 4.dp, end = 8.dp, bottom = 12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier
                        .size(10.dp)
                        .graphicsLayer { alpha = pulse }
                        .background(MaterialTheme.colorScheme.primary, CircleShape),
                )
                Text("Waiting for mail · ${secondsLeft}s", Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
                TextButton(onStop) { Text("Stop") }
            }
            LinearProgressIndicator(
                progress = { left },
                modifier = Modifier.fillMaxWidth().padding(end = 8.dp),
                trackColor = MaterialTheme.colorScheme.surfaceContainerHighest,
                drawStopIndicator = {},
            )
        }
    }
}

@Composable
private fun MessageItem(message: MessageRow, onOpen: () -> Unit, onDelete: () -> Unit, modifier: Modifier) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val sender = parseSender(message.sender, message.envelopeFrom)
    val currentOnDelete by rememberUpdatedState(onDelete)
    val swipe = rememberSwipeToDismissBoxState(
        confirmValueChange = {
            if (it == SwipeToDismissBoxValue.EndToStart) currentOnDelete()
            // The row always slides back. Only the confirmation dialog deletes.
            it == SwipeToDismissBoxValue.Settled
        },
    )
    SwipeToDismissBox(
        swipe,
        backgroundContent = {
            Surface(
                Modifier.fillMaxSize(),
                color = MaterialTheme.colorScheme.errorContainer,
                shape = MaterialTheme.shapes.large,
            ) {
                Box(Modifier.padding(horizontal = 24.dp), contentAlignment = Alignment.CenterEnd) {
                    Icon(Icons.Default.Delete, contentDescription = null)
                }
            }
        },
        modifier = modifier,
        enableDismissFromStartToEnd = false,
    ) {
        Surface(
            onClick = onOpen,
            // Swiping is not possible with a screen reader or a switch.
            modifier = Modifier.fillMaxWidth().semantics {
                customActions = listOf(
                    CustomAccessibilityAction("Delete message") {
                        onDelete()
                        true
                    },
                )
            },
            color = MaterialTheme.colorScheme.surfaceContainerLow,
            shape = MaterialTheme.shapes.large,
        ) {
            Row(Modifier.padding(14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Avatar(sender.name, sender.email?.lowercase() ?: sender.name)
                Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            sender.name,
                            Modifier.weight(1f),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.titleMedium,
                        )
                        Text(relativeTime(message.receivedAt), color = muted, style = MaterialTheme.typography.bodySmall)
                    }
                    Text(
                        cleanText(message.subject).ifEmpty { "(No subject)" },
                        color = muted,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    if (message.otpCount > 0 || message.attachmentCount > 0) {
                        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (message.otpCount > 0) Pill("Possible code", icon = R.drawable.ic_key)
                            if (message.attachmentCount > 0) {
                                val files = if (message.attachmentCount == 1) "1 attachment" else "${message.attachmentCount} attachments"
                                Pill(
                                    "${message.attachmentCount}",
                                    Modifier.clearAndSetSemantics { contentDescription = files },
                                    icon = R.drawable.ic_attachment,
                                    color = MaterialTheme.colorScheme.surfaceContainerHighest,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
