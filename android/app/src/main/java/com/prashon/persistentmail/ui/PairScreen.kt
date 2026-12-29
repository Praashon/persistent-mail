@file:OptIn(ExperimentalMaterial3Api::class)

package com.prashon.persistentmail.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.prashon.persistentmail.BuildConfig
import com.prashon.persistentmail.R
import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.data.MailRepository
import com.prashon.persistentmail.data.Session
import com.prashon.persistentmail.mail.PairingTarget
import com.prashon.persistentmail.mail.normalizeBaseUrl
import com.prashon.persistentmail.mail.normalizePairingCode
import com.prashon.persistentmail.mail.parsePairingQr
import kotlinx.coroutines.launch

private const val MAX_LABEL = 64

class PairViewModel(private val repository: MailRepository, session: Session) : MailViewModel() {
    val notice = session.notice
    var server by mutableStateOf("")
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
    var typing by rememberSaveable { mutableStateOf(false) }
    val askForCamera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) {
            scanning = true
        } else {
            typing = true
            model.say("Without the camera, type the code below instead.")
        }
    }

    BackHandler(scanning) { scanning = false }
    AppScreen(
        title = if (scanning) "Scan the code" else "",
        model = model,
        onBack = if (scanning) ({ scanning = false }) else null,
    ) { padding ->
        if (scanning) {
            QrScanner(
                Modifier.padding(padding).fillMaxSize(),
                onUnavailable = {
                    scanning = false
                    typing = true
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
            BrandHeader()
            notice?.let {
                Surface(
                    color = MaterialTheme.colorScheme.errorContainer,
                    shape = MaterialTheme.shapes.medium,
                    modifier = Modifier.fillMaxWidth(),
                ) { Text(it, Modifier.padding(16.dp)) }
            }
            ScanCard(busy = model.busy) { askForCamera.launch(Manifest.permission.CAMERA) }
            OutlinedTextField(
                model.label,
                { model.label = it.take(MAX_LABEL) },
                label = { Text("Device name") },
                singleLine = true,
                shape = MaterialTheme.shapes.small,
                modifier = Modifier.fillMaxWidth(),
            )
            Collapsible("Enter code manually", R.drawable.ic_key, typing, onToggle = { typing = !typing }) {
                ManualCode(model)
            }
        }
    }
}

@Composable
private fun BrandHeader() = Column(
    Modifier.fillMaxWidth(),
    verticalArrangement = Arrangement.spacedBy(8.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
) {
    Image(
        painterResource(R.drawable.ic_launcher_foreground),
        contentDescription = null,
        Modifier.size(88.dp).background(colorResource(R.color.launcher_background), MaterialTheme.shapes.extraLarge),
    )
    Text(
        "Persistent Mail",
        Modifier.semantics { heading() },
        style = MaterialTheme.typography.headlineMedium,
    )
    Text(
        "Your private inboxes, on this phone.",
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
        style = MaterialTheme.typography.bodyMedium,
    )
}

@Composable
private fun ScanCard(busy: Boolean, onScan: () -> Unit) = Surface(
    Modifier.fillMaxWidth(),
    color = MaterialTheme.colorScheme.primaryContainer,
    shape = MaterialTheme.shapes.extraLarge,
) {
    Column(
        Modifier.padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(painterResource(R.drawable.ic_qr_code), contentDescription = null, Modifier.size(72.dp))
        Text("Pair this phone", style = MaterialTheme.typography.titleLarge)
        Text(
            "In the web app, open Mobile app and choose Pair Android device. Then scan the code it shows.",
            textAlign = TextAlign.Center,
            style = MaterialTheme.typography.bodyMedium,
        )
        Button(onScan, Modifier.fillMaxWidth(), enabled = !busy) { Text(if (busy) "Pairing…" else "Scan QR code") }
    }
}

@Composable
private fun ManualCode(model: PairViewModel) = Column(
    Modifier.padding(top = 8.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp),
) {
    OutlinedTextField(
        model.server,
        { model.server = it },
        label = { Text("Server URL") },
        placeholder = { Text("https://your-app.example.com") },
        singleLine = true,
        shape = MaterialTheme.shapes.small,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
        modifier = Modifier.fillMaxWidth(),
    )
    OutlinedTextField(
        model.code,
        { model.code = it },
        label = { Text("Pairing code") },
        placeholder = { Text("XXXX-XXXX-XXXX-XXXX") },
        singleLine = true,
        shape = MaterialTheme.shapes.small,
        // No suggestions: the keyboard should not learn the code.
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.Characters,
            autoCorrectEnabled = false,
            keyboardType = KeyboardType.Ascii,
        ),
        modifier = Modifier.fillMaxWidth(),
    )
    OutlinedButton(onClick = model::submit, enabled = !model.busy, modifier = Modifier.fillMaxWidth()) {
        Text("Pair with code")
    }
}
