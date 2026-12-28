package com.prashon.persistentmail

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.lifecycleScope
import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.push.MessageLink
import com.prashon.persistentmail.push.messageLink
import com.prashon.persistentmail.ui.AppRoot
import com.prashon.persistentmail.ui.AppTheme
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch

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
            AppTheme { AppRoot(application as PersistentMailApp, requestedMessage) }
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
