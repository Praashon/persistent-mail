@file:OptIn(ExperimentalMaterial3Api::class)

package com.prashon.persistentmail.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.datastore.core.DataStore
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.prashon.persistentmail.BuildConfig
import com.prashon.persistentmail.R
import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.data.Credentials
import com.prashon.persistentmail.data.DeviceRevokedException
import com.prashon.persistentmail.data.MailRepository
import com.prashon.persistentmail.data.ThemePreference
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

data class PushChoice(val enabled: Boolean, val hideDetails: Boolean)

class SettingsViewModel(
    private val repository: MailRepository,
    private val themes: DataStore<ThemePreference>,
) : MailViewModel() {
    /** Null until the choice is read. */
    val theme = themes.data.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)

    fun setTheme(theme: ThemePreference) {
        viewModelScope.launch { themes.updateData { theme } }
    }

    /** Offers to remove the pairing on this phone only, after the server could not be told. */
    var unpairFailed by mutableStateOf(false)

    val push = LatestSave<PushChoice> { repository.setPush(it.enabled, it.hideDetails) }

    fun setPush(choice: PushChoice) = launchBusy { push.set(choice) }

    fun notificationsBlocked() {
        messages.trySend("Allow notifications for this app in Android settings first.")
    }

    fun unpair() = launchBusy {
        try {
            repository.unpair()
        } catch (_: DeviceRevokedException) {
            // Already revoked, and this phone was just cleaned up.
        } catch (_: ApiException) {
            unpairFailed = true
        }
    }

    fun forget() = launchBusy { repository.forgetDevice() }
}

@Composable
fun SettingsScreen(model: SettingsViewModel, device: Credentials, onBack: () -> Unit) {
    var unpairing by rememberSaveable { mutableStateOf(false) }
    var askingPermission by rememberSaveable { mutableStateOf(false) }
    val push = model.push.choice ?: PushChoice(device.pushEnabled, device.hideDetails)

    AppScreen(title = "Settings", model = model, onBack = onBack) { padding ->
        Column(
            Modifier.padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            SettingsCard("Account and device", rememberVectorPainter(Icons.Default.Person)) {
                Detail("Signed in as", device.email)
                Detail("Mail domain", device.mailDomain)
                Detail("This phone", device.deviceLabel)
                Detail("Server", device.baseUrl)
            }
            SettingsCard("Appearance", painterResource(R.drawable.ic_palette)) {
                val theme by model.theme.collectAsStateWithLifecycle()
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                    ThemePreference.entries.forEachIndexed { index, option ->
                        SegmentedButton(
                            selected = option == theme,
                            onClick = { model.setTheme(option) },
                            shape = SegmentedButtonDefaults.itemShape(index, ThemePreference.entries.size),
                        ) { Text(option.label) }
                    }
                }
            }
            SettingsCard("Notifications", rememberVectorPainter(Icons.Default.Notifications)) {
                val canChange = BuildConfig.FCM_ENABLED && (!model.busy || model.push.saving)
                Toggle(
                    "Background notifications",
                    if (BuildConfig.FCM_ENABLED) {
                        "Tell me about new mail, even when the app is closed."
                    } else {
                        "Not available: this build was made without Firebase."
                    },
                    checked = push.enabled,
                    enabled = canChange,
                ) { on -> if (on) askingPermission = true else model.setPush(push.copy(enabled = false)) }
                Toggle(
                    "Hide sender and subject",
                    "Google delivers notifications and can read them. This sends only “New email”.",
                    checked = push.hideDetails,
                    enabled = canChange,
                ) { model.setPush(push.copy(hideDetails = it)) }
            }
            SettingsCard("Danger zone", rememberVectorPainter(Icons.Default.Warning), MaterialTheme.colorScheme.error) {
                Text(
                    "Unpairing removes saved mail from this phone. Your inboxes stay on the server.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    style = MaterialTheme.typography.bodySmall,
                )
                OutlinedButton(
                    onClick = { unpairing = true },
                    enabled = !model.busy && !model.push.saving,
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Unpair this device") }
            }
            Text(
                "v${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
                Modifier.fillMaxWidth(),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }

    if (askingPermission) {
        NotificationPermission { allowed ->
            askingPermission = false
            if (allowed) model.setPush(push.copy(enabled = true)) else model.notificationsBlocked()
        }
    }
    if (unpairing) {
        ConfirmDialog(
            title = "Unpair this phone?",
            text = "Saved mail is removed from this phone. Your inboxes stay on the server.",
            confirmLabel = "Unpair",
            onDismiss = { unpairing = false },
            onConfirm = { model.unpair() },
        )
    }
    if (model.unpairFailed) {
        ConfirmDialog(
            title = "Could not reach the server",
            text = "You can still remove the pairing and saved mail from this phone. " +
                "Then also revoke it in the web app, under Mobile app.",
            confirmLabel = "Remove from this phone",
            onDismiss = { model.unpairFailed = false },
            onConfirm = { model.forget() },
        )
    }
}

@Composable
private fun SettingsCard(
    title: String,
    icon: Painter,
    accent: Color = MaterialTheme.colorScheme.primary,
    content: @Composable ColumnScope.() -> Unit,
) = Surface(
    Modifier.fillMaxWidth(),
    color = MaterialTheme.colorScheme.surfaceContainerLow,
    shape = MaterialTheme.shapes.large,
) {
    Column(Modifier.padding(16.dp), Arrangement.spacedBy(14.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, contentDescription = null, Modifier.size(20.dp), tint = accent)
            Text(
                title,
                Modifier.semantics { heading() },
                color = accent,
                style = MaterialTheme.typography.titleMedium,
            )
        }
        content()
    }
}

@Composable
private fun Detail(label: String, value: String) = Column {
    Text(label, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
    Text(value, style = MaterialTheme.typography.bodyLarge)
}

@Composable
private fun Toggle(
    title: String,
    description: String,
    checked: Boolean,
    enabled: Boolean,
    onChange: (Boolean) -> Unit,
) = Row(
    Modifier.fillMaxWidth().toggleable(checked, enabled, Role.Switch, onValueChange = onChange),
    horizontalArrangement = Arrangement.spacedBy(16.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    Column(Modifier.weight(1f)) {
        Text(title, style = MaterialTheme.typography.bodyLarge)
        Text(
            description,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodySmall,
        )
    }
    Switch(checked, onCheckedChange = null, enabled = enabled)
}
