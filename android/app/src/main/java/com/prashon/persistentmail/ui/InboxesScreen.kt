@file:OptIn(ExperimentalMaterial3Api::class)

package com.prashon.persistentmail.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.prashon.persistentmail.data.InboxEntity
import com.prashon.persistentmail.data.MailRepository
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.stateIn

class InboxesViewModel(private val repository: MailRepository) : MailViewModel() {
    /** Null until the saved inboxes are read. */
    val inboxes = repository.inboxes().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    init {
        refresh()
    }

    fun refresh() = launchBusy { repository.refreshInboxes() }

    fun create(localPart: String) = launchBusy {
        val inbox = repository.createInbox(localPart.trim().ifEmpty { null })
        messages.send("Created ${inbox.address}")
    }

    fun delete(inbox: InboxEntity) = launchBusy { repository.deleteInbox(inbox.id) }
}

@Composable
fun InboxesScreen(
    model: InboxesViewModel,
    mailDomain: String,
    onOpen: (String) -> Unit,
    onSettings: () -> Unit,
) {
    val inboxes by model.inboxes.collectAsStateWithLifecycle()
    var creating by rememberSaveable { mutableStateOf(false) }
    var deletingId by rememberSaveable { mutableStateOf<String?>(null) }

    AppScreen(
        title = "Inboxes",
        model = model,
        actions = {
            IconButton(onClick = { model.refresh() }, enabled = !model.busy) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh")
            }
            IconButton(onClick = onSettings) {
                Icon(Icons.Default.Settings, contentDescription = "Settings")
            }
        },
        floatingActionButton = {
            FloatingActionButton(onClick = { creating = true }) {
                Icon(Icons.Default.Add, contentDescription = "New address")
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
                contentPadding = PaddingValues(start = 16.dp, top = 8.dp, end = 16.dp, bottom = 96.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (inboxes?.isEmpty() == true) {
                    item {
                        Text(
                            "No addresses yet. Tap + to create one.",
                            Modifier.fillMaxWidth().padding(top = 96.dp),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            textAlign = TextAlign.Center,
                        )
                    }
                }
                items(inboxes.orEmpty(), key = { it.id }) { inbox ->
                    InboxCard(inbox, onOpen = { onOpen(inbox.id) }, onDelete = { deletingId = inbox.id })
                }
            }
        }
    }

    if (creating) {
        CreateInboxDialog(mailDomain, onDismiss = { creating = false }) {
            creating = false
            model.create(it)
        }
    }
    inboxes?.find { it.id == deletingId }?.let { inbox ->
        ConfirmDialog(
            title = "Delete this inbox?",
            text = "${inbox.address} and its messages are deleted for good. " +
                "The address is permanently retired: nobody can ever use it again, including you.",
            confirmLabel = "Delete inbox",
            onDismiss = { deletingId = null },
            onConfirm = { model.delete(inbox) },
        )
    }
}

@Composable
private fun InboxCard(inbox: InboxEntity, onOpen: () -> Unit, onDelete: () -> Unit) {
    val context = LocalContext.current
    Card(
        onClick = onOpen,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(start = 16.dp, top = 16.dp, end = 8.dp, bottom = 4.dp)) {
            Text(
                inbox.address,
                Modifier.padding(end = 8.dp),
                fontFamily = FontFamily.Monospace,
                style = MaterialTheme.typography.bodyLarge,
            )
            if (inbox.evictionWarning) {
                EvictionNotice(inbox.messageCount, inbox.maxMessages, Modifier.padding(top = 8.dp, end = 8.dp))
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "${inbox.messageCount} / ${inbox.maxMessages} messages",
                    Modifier.weight(1f),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodyMedium,
                )
                TextButton(onClick = { copy(context, inbox.address) }) { Text("Copy") }
                IconButton(onClick = onDelete) {
                    Icon(
                        Icons.Default.Delete,
                        contentDescription = "Delete ${inbox.address}",
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

@Composable
private fun CreateInboxDialog(mailDomain: String, onDismiss: () -> Unit, onCreate: (String) -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("New address") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Choose a name, or leave it empty for a random address.")
                OutlinedTextField(
                    name,
                    { name = it.take(64) },
                    label = { Text("Name (optional)") },
                    supportingText = { Text("@$mailDomain · 2–64 letters, numbers, dots, hyphens, or underscores") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Email),
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onCreate(name) }) { Text(if (name.isBlank()) "Create random" else "Create") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
