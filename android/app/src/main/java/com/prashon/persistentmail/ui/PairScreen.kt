@file:OptIn(ExperimentalMaterial3Api::class)

package com.prashon.persistentmail.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.prashon.persistentmail.BuildConfig
import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.data.MailRepository
import com.prashon.persistentmail.data.Session
import com.prashon.persistentmail.mail.PairingTarget
import com.prashon.persistentmail.mail.normalizeBaseUrl
import com.prashon.persistentmail.mail.normalizePairingCode
import com.prashon.persistentmail.mail.parsePairingQr
import kotlinx.coroutines.launch

private const val DEFAULT_SERVER = ""
private const val MAX_LABEL = 64

class PairViewModel(private val repository: MailRepository, session: Session) : MailViewModel() {
    val notice = session.notice
    var server by mutableStateOf(DEFAULT_SERVER)
    var code by mutableStateOf("")
    var label by mutableStateOf(Build.MODEL.take(MAX_LABEL))

    /** Set right after pairing, to ask about notifications once. */
    var offerNotifications by mutableStateOf(false)
        private set

    fun submit() {
        val baseUrl = normalizeBaseUrl(server, allowEmulator = BuildConfig.DEBUG)
        val pairingCode = normalizePairingCode(code)
        when {
            baseUrl == null -> say("Enter the server as an https:// address without a path.")
            pairingCode == null -> say("The pairing code has 16 letters and numbers, without I, L, O, or U.")
            label.isBlank() -> say("Enter a name for this phone.")
            else -> pair(PairingTarget(baseUrl, pairingCode))
        }
    }

    fun scanned(target: PairingTarget) {
        server = target.baseUrl
        pair(target)
    }

    fun say(text: String) {
        messages.trySend(text)
    }

    fun notificationsAnswered(allowed: Boolean) {
        offerNotifications = false
        if (!allowed) return
        viewModelScope.launch {
            try {
                repository.setPush(enabled = true, hideDetails = false)
            } catch (_: ApiException) {
                // This screen is gone by now. Settings shows that notifications are still off.
            }
        }
    }

    private fun pair(target: PairingTarget) {
        if (busy) return
        launchBusy {
            repository.pair(target.baseUrl, target.code, label.trim().ifEmpty { Build.MODEL })
            code = ""
            offerNotifications = BuildConfig.FCM_ENABLED
        }
    }
}

@Composable
fun PairScreen(model: PairViewModel) {
    val notice by model.notice.collectAsStateWithLifecycle()
    var scanning by rememberSaveable { mutableStateOf(false) }
    val askForCamera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) scanning = true else model.say("Without the camera, type the code below instead.")
    }

    BackHandler(scanning) { scanning = false }
    AppScreen(
        title = if (scanning) "Scan the code" else "Pair this phone",
        model = model,
        onBack = if (scanning) ({ scanning = false }) else null,
    ) { padding ->
        if (scanning) {
            QrScanner(
                Modifier.padding(padding).fillMaxSize(),
                onUnavailable = {
                    scanning = false
                    model.say("The camera is not available. Type the code below instead.")
                },
            ) { text ->
                val target = parsePairingQr(text, allowEmulator = BuildConfig.DEBUG)
                scanning = false
                if (target != null) model.scanned(target) else model.say("That is not a Persistent Mail pairing code.")
            }
            return@AppScreen
        }
        Column(
            Modifier.padding(padding).imePadding().verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            notice?.let {
                Surface(
                    color = MaterialTheme.colorScheme.errorContainer,
                    shape = MaterialTheme.shapes.medium,
                    modifier = Modifier.fillMaxWidth(),
                ) { Text(it, Modifier.padding(16.dp)) }
            }
            Text(
                "In the web app, open Mobile app and choose Pair Android device. Then scan the code it shows.",
                style = MaterialTheme.typography.bodyLarge,
            )
            Button(
                onClick = { askForCamera.launch(Manifest.permission.CAMERA) },
                enabled = !model.busy,
                modifier = Modifier.fillMaxWidth(),
            ) { Text(if (model.busy) "Pairing…" else "Scan QR code") }
            HorizontalDivider(Modifier.padding(vertical = 4.dp))
            Text("Or type the code", style = MaterialTheme.typography.titleMedium)
            OutlinedTextField(
                model.server,
                { model.server = it },
                label = { Text("Server URL") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                model.code,
                { model.code = it },
                label = { Text("Pairing code") },
                placeholder = { Text("XXXX-XXXX-XXXX-XXXX") },
                singleLine = true,
                // No suggestions: the keyboard should not learn the code.
                keyboardOptions = KeyboardOptions(
                    capitalization = KeyboardCapitalization.Characters,
                    autoCorrectEnabled = false,
                    keyboardType = KeyboardType.Ascii,
                ),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                model.label,
                { model.label = it.take(MAX_LABEL) },
                label = { Text("Device name") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedButton(onClick = model::submit, enabled = !model.busy, modifier = Modifier.fillMaxWidth()) {
                Text("Pair with code")
            }
        }
    }
}
