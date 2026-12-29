package com.prashon.persistentmail.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContentTransitionScope.SlideDirection
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.IntOffset
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.toRoute
import com.prashon.persistentmail.PersistentMailApp
import com.prashon.persistentmail.data.Credentials
import com.prashon.persistentmail.push.MessageLink
import com.prashon.persistentmail.push.canNotify
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.serialization.Serializable

@Serializable
private object InboxesRoute

@Serializable
private data class MessagesRoute(val inboxId: String)

@Serializable
private data class ReaderRoute(val inboxId: String, val messageId: String)

@Serializable
private object SettingsRoute

private val SLIDE = tween<IntOffset>(300)
private val FADE = tween<Float>(300)

/** Tells "not read from disk yet" apart from "not paired". */
private class Pairing(val device: Credentials?)

@Composable
fun AppRoot(app: PersistentMailApp, requestedMessage: MutableStateFlow<MessageLink?>) {
    val pairing by remember { app.credentialStore.credentials.map(::Pairing) }
        .collectAsStateWithLifecycle(null)
    Surface(Modifier.fillMaxSize()) {
        val device = (pairing ?: return@Surface).device
        val pairModel = viewModel { PairViewModel(app.repository, app.session) }
        if (device == null) {
            PairScreen(pairModel)
        } else {
            // A new pairing starts over with fresh screens.
            key(device.deviceId) { MailScreens(app, device, requestedMessage) }
            if (pairModel.offerNotifications) {
                NotificationPermission(pairModel::notificationsAnswered)
            }
        }
    }
}

/** Runs [onAnswer] with whether notifications may be shown, asking first when Android requires it. */
@Composable
fun NotificationPermission(onAnswer: (Boolean) -> Unit) {
    val context = LocalContext.current
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        onAnswer(canNotify(context))
    }
    LaunchedEffect(Unit) {
        if (canNotify(context) || Build.VERSION.SDK_INT < 33) {
            onAnswer(canNotify(context))
        } else {
            ask.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
}

@Composable
private fun MailScreens(
    app: PersistentMailApp,
    device: Credentials,
    requestedMessage: MutableStateFlow<MessageLink?>,
) {
    val navigation = rememberNavController()
    val repository = app.repository
    NavHost(
        navigation,
        startDestination = InboxesRoute,
        enterTransition = { slideIntoContainer(SlideDirection.Start, SLIDE) + fadeIn(FADE) },
        exitTransition = { slideOutOfContainer(SlideDirection.Start, SLIDE) { it / 4 } + fadeOut(FADE) },
        popEnterTransition = { slideIntoContainer(SlideDirection.End, SLIDE) { it / 4 } + fadeIn(FADE) },
        popExitTransition = { slideOutOfContainer(SlideDirection.End, SLIDE) + fadeOut(FADE) },
    ) {
        composable<InboxesRoute> {
            InboxesScreen(
                viewModel { InboxesViewModel(repository) },
                mailDomain = device.mailDomain,
                onOpen = { navigation.navigate(MessagesRoute(it)) },
                onSettings = { navigation.navigate(SettingsRoute) },
            )
        }
        composable<MessagesRoute> { entry ->
            val inboxId = entry.toRoute<MessagesRoute>().inboxId
            MessagesScreen(
                viewModel { MessagesViewModel(repository, inboxId) },
                onOpen = { navigation.navigate(ReaderRoute(inboxId, it)) },
                onBack = navigation::popBackStack,
            )
        }
        composable<ReaderRoute> { entry ->
            val (inboxId, messageId) = entry.toRoute<ReaderRoute>()
            ReaderScreen(
                viewModel { ReaderViewModel(repository, inboxId, messageId) },
                onBack = navigation::popBackStack,
            )
        }
        composable<SettingsRoute> {
            SettingsScreen(
                viewModel { SettingsViewModel(repository, app.themeStore) },
                device = device,
                onBack = navigation::popBackStack,
            )
        }
    }
    LaunchedEffect(navigation) {
        requestedMessage.filterNotNull().collect { (inboxId, messageId) ->
            requestedMessage.value = null
            navigation.popBackStack(InboxesRoute, inclusive = false)
            navigation.navigate(MessagesRoute(inboxId))
            navigation.navigate(ReaderRoute(inboxId, messageId))
        }
    }
}
