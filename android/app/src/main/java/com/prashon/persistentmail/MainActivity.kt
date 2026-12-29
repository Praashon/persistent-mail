package com.prashon.persistentmail

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.push.MessageLink
import com.prashon.persistentmail.push.messageLink
import com.prashon.persistentmail.ui.AppRoot
import com.prashon.persistentmail.ui.AppTheme
import com.prashon.persistentmail.ui.isDark
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

// The colours enableEdgeToEdge() uses behind navigation buttons by default.
private val LIGHT_SCRIM = Color.argb(0xe6, 0xff, 0xff, 0xff)
private val DARK_SCRIM = Color.argb(0x80, 0x1b, 0x1b, 0x1b)

class MainActivity : ComponentActivity() {
    /** The message a tapped notification asked for, until the screens open it. */
    private val requestedMessage = MutableStateFlow<MessageLink?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) {
            requestedMessage.value = intent.messageLink()
            renewPush()
        }
        setContent {
            val app = application as PersistentMailApp
            val theme by app.themeStore.data.collectAsStateWithLifecycle(null)
            // Nothing is drawn until the choice is read, so the wrong theme never flashes.
            val dark = (theme ?: return@setContent).isDark()
            LaunchedEffect(dark) {
                enableEdgeToEdge(
                    SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { dark },
                    SystemBarStyle.auto(LIGHT_SCRIM, DARK_SCRIM) { dark },
                )
            }
            AppTheme(dark) { AppRoot(app, requestedMessage) }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.messageLink()?.let { requestedMessage.value = it }
    }

    private fun renewPush() {
        if (!BuildConfig.FCM_ENABLED) return
        lifecycleScope.launch {
            try {
                (application as PersistentMailApp).repository.renewPush()
            } catch (_: ApiException) {
                // Tried again the next time the app opens.
            }
        }
    }
}
