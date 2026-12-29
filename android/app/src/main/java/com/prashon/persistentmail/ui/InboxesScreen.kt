@file:OptIn(ExperimentalMaterial3Api::class)

package com.prashon.persistentmail.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.prashon.persistentmail.R
import com.prashon.persistentmail.data.DEFAULT_MAX_INBOXES
import com.prashon.persistentmail.data.InboxEntity
import com.prashon.persistentmail.data.MailRepository
import com.prashon.persistentmail.mail.localPartProblem
import com.prashon.persistentmail.mail.normalizeLocalPart
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

private const val SEARCH_FROM = 4

class InboxesViewModel(private val repository: MailRepository) : MailViewModel() {
    /** Null until the saved inboxes are read. */
    val inboxes = repository.inboxes().stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    /** How many inboxes the server allows. */
    var limit by mutableIntStateOf(DEFAULT_MAX_INBOXES)
        private set

    /** Until then, an empty list may only mean that nothing was fetched yet. */
    var firstSyncDone by mutableStateOf(false)
        private set

    init {
        refresh().invokeOnCompletion { firstSyncDone = true }
    }

    fun refresh() = launchBusy { limit = repository.refreshInboxes() }

    /** Without a name, the server picks a random address. */
    fun create(localPart: String?) = launchBusy {
        val inbox = repository.createInbox(localPart)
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
    var search by rememberSaveable { mutableStateOf("") }
    val collapse = TopAppBarDefaults.exitUntilCollapsedScrollBehavior()

    val all = inboxes.orEmpty()
    val searchable = all.size >= SEARCH_FROM
    // A search left over from a longer list must not hide what remains.
    val query = if (searchable) search.trim() else ""
    val shown = all.filter { it.address.contains(query, ignoreCase = true) }

    AppScreen(
        title = "Inboxes",
        model = model,
        titleBadge = {
            if (inboxes != null) {
                Pill(
                    "${all.size} / ${model.limit}",
                    Modifier.clearAndSetSemantics { contentDescription = "${all.size} of ${model.limit} inboxes used" },
                    color = MaterialTheme.colorScheme.primaryContainer,
                )
            }
        },
        collapse = collapse,
        actions = {
            IconButton(onClick = { model.refresh() }, enabled = !model.busy) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh")
            }
            IconButton(onClick = onSettings) {
                Icon(Icons.Default.Settings, contentDescription = "Settings")
            }
        },
        floatingActionButton = {
            // The empty screen has its own button.
            if (all.isNotEmpty()) {
                ExtendedFloatingActionButton(
                    onClick = { creating = true },
                    // Material hides the text from screen readers, so the icon carries the name.
                    icon = { Icon(Icons.Default.Add, contentDescription = "New address") },
                    text = { Text("New address") },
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
                // Inside the refresh box, so pulling down first opens the title and only then refreshes.
                Modifier.fillMaxSize().nestedScroll(collapse.nestedScrollConnection),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 96.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                // Always there: the list holds on to its first item, so a new inbox shows up below it
                // instead of above the screen.
                item(key = "search") {
                    if (searchable) SearchField(search, onChange = { search = it })
                }
                if (inboxes?.isEmpty() == true && model.firstSyncDone) {
                    item(key = "empty") {
                        EmptyState(
                            R.drawable.ic_mail,
                            "No addresses yet",
                            "Create an address, give it to a website, and read what arrives here.",
                            Modifier.animateItem(),
                        ) { Button(onClick = { creating = true }) { Text("Create an address") } }
                    }
                }
                if (all.isNotEmpty() && shown.isEmpty()) {
                    item(key = "no results") {
                        EmptyState(
                            R.drawable.ic_search,
                            "No matches",
                            "No address contains “$query”.",
                            Modifier.animateItem(),
                        )
                    }
                }
                items(shown, key = { it.id }) { inbox ->
                    InboxCard(
                        inbox,
                        onOpen = { onOpen(inbox.id) },
                        onDelete = { deletingId = inbox.id },
                        Modifier.animateItem(),
                    )
                }
            }
        }
    }

    if (creating) {
        CreateInboxSheet(mailDomain, onDismiss = { creating = false }) { model.create(it) }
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
private fun SearchField(text: String, onChange: (String) -> Unit) = TextField(
    text,
    onChange,
    Modifier.fillMaxWidth(),
    placeholder = { Text("Search addresses") },
    leadingIcon = { Icon(painterResource(R.drawable.ic_search), contentDescription = null) },
    trailingIcon = {
        if (text.isNotEmpty()) {
            IconButton(onClick = { onChange("") }) { Icon(Icons.Default.Clear, contentDescription = "Clear search") }
        }
    },
    singleLine = true,
    shape = CircleShape,
    keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Email),
    colors = TextFieldDefaults.colors(
        focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
        unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainer,
        focusedIndicatorColor = Color.Transparent,
        unfocusedIndicatorColor = Color.Transparent,
    ),
)

@Composable
private fun InboxCard(inbox: InboxEntity, onOpen: () -> Unit, onDelete: () -> Unit, modifier: Modifier) {
    var menuOpen by remember { mutableStateOf(false) }
    Card(
        onClick = onOpen,
        shape = MaterialTheme.shapes.large,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(start = 16.dp, top = 14.dp, end = 4.dp, bottom = 16.dp), Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Avatar(inbox.localPart, inbox.localPart)
                Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                    Text(inbox.localPart, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                    Text(
                        inbox.address.removePrefix(inbox.localPart),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                CopyButton(inbox.address, "Copy ${inbox.address}")
                Box {
                    IconButton(onClick = { menuOpen = true }) {
                        Icon(Icons.Default.MoreVert, contentDescription = "More for ${inbox.address}")
                    }
                    DropdownMenu(menuOpen, onDismissRequest = { menuOpen = false }) {
                        DropdownMenuItem(
                            text = { Text("Delete inbox", color = MaterialTheme.colorScheme.error) },
                            onClick = {
                                menuOpen = false
                                onDelete()
                            },
                        )
                    }
                }
            }
            Capacity(inbox, Modifier.padding(end = 12.dp))
            if (inbox.evictionWarning) {
                EvictionNotice(inbox.messageCount, inbox.maxMessages, Modifier.fillMaxWidth().padding(end = 12.dp))
            }
        }
    }
}

@Composable
private fun CreateInboxSheet(mailDomain: String, onDismiss: () -> Unit, onCreate: (String?) -> Unit) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    var typed by rememberSaveable { mutableStateOf("") }
    var submitted by remember { mutableStateOf(false) }
    val name = normalizeLocalPart(typed)
    val problem = if (name.isEmpty()) null else localPartProblem(name)

    fun submit(localPart: String?) {
        // The buttons stay on screen while the sheet slides away.
        if (submitted) return
        submitted = true
        onCreate(localPart)
        scope.launch { sheet.hide() }.invokeOnCompletion { onDismiss() }
    }

    ModalBottomSheet(onDismiss, sheetState = sheet) {
        Column(
            Modifier.imePadding().verticalScroll(rememberScrollState()).padding(start = 24.dp, end = 24.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text("New address", style = MaterialTheme.typography.headlineSmall)
            Surface(
                Modifier.fillMaxWidth(),
                color = MaterialTheme.colorScheme.primaryContainer,
                shape = MaterialTheme.shapes.medium,
            ) {
                Text(
                    "${name.ifEmpty { "your-name" }}@$mailDomain",
                    Modifier.padding(16.dp),
                    fontFamily = FontFamily.Monospace,
                    style = MaterialTheme.typography.bodyLarge,
                )
            }
            OutlinedTextField(
                typed,
                { typed = it.take(64) },
                label = { Text("Name") },
                isError = problem != null,
                supportingText = { Text(problem ?: "2–64 letters, numbers, dots, hyphens, or underscores") },
                singleLine = true,
                shape = MaterialTheme.shapes.small,
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Email),
                modifier = Modifier.fillMaxWidth(),
            )
            Button(
                onClick = { submit(name) },
                enabled = name.isNotEmpty() && problem == null,
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Create this address") }
            OutlinedButton(onClick = { submit(null) }, Modifier.fillMaxWidth()) { Text("Create a random address instead") }
            Text(
                "A random address is harder to guess, so it gets less spam. A deleted address can never be used again.",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}
