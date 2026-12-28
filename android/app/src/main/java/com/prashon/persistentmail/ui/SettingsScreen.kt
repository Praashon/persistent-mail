package com.prashon.persistentmail.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.prashon.persistentmail.BuildConfig
import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.data.Credentials
import com.prashon.persistentmail.data.DeviceRevokedException
import com.prashon.persistentmail.data.MailRepository

class SettingsViewModel(private val repository: MailRepository) : MailViewModel() {
    /** Offers to remove the pairing on this phone only, after the server could not be told. */
    var unpairFailed by mutableStateOf(false)

    fun setPush(enabled: Boolean, hideDetails: Boolean) = launchBusy { repository.setPush(enabled, hideDetails) }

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

    AppScreen(title = "Settings", model = model, onBack = onBack) { padding ->
        Column(
            Modifier.padding(padding).verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Detail("Signed in as", device.email)
            Detail("Mail domain", device.mailDomain)
            Detail("This phone", device.deviceLabel)
            Detail("Server", device.baseUrl)
            HorizontalDivider()
            val canChange = BuildConfig.FCM_ENABLED && !model.busy
            Toggle(
                "Background notifications",
                if (BuildConfig.FCM_ENABLED) {
                    "Tell me about new mail, even when the app is closed."
                } else {
                    "Not available: this build was made without Firebase."
                },
                checked = device.pushEnabled,
                enabled = canChange,
            ) { on -> if (on) askingPermission = true else model.setPush(false, device.hideDetails) }
            Toggle(
                "Hide sender and subject",
                "Google delivers notifications and can read them. This sends only “New email”.",
                checked = device.hideDetails,
                enabled = canChange,
            ) { model.setPush(device.pushEnabled, it) }
            HorizontalDivider()
            OutlinedButton(
                onClick = { unpairing = true },
                enabled = !model.busy,
                colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Unpair this device") }
        }
    }

    if (askingPermission) {
        NotificationPermission { allowed ->
            askingPermission = false
            if (allowed) model.setPush(true, device.hideDetails) else model.notificationsBlocked()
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
