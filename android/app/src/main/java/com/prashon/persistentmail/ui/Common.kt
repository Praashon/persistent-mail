@file:OptIn(ExperimentalMaterial3Api::class)

package com.prashon.persistentmail.ui

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PersistableBundle
import android.os.SystemClock
import android.text.format.DateUtils
import android.widget.Toast
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LargeTopAppBar
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarScrollBehavior
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.prashon.persistentmail.R
import com.prashon.persistentmail.data.ApiException
import com.prashon.persistentmail.data.ExportFormat
import com.prashon.persistentmail.data.InboxEntity
import com.prashon.persistentmail.mail.isAllowedLink
import com.prashon.persistentmail.mail.monogram
import java.io.File
import java.time.Instant
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Runs work with one busy flag and shows failures as short messages. */
abstract class MailViewModel : ViewModel() {
    val messages = Channel<String>(Channel.BUFFERED)
    var busy by mutableStateOf(false)
        private set

    protected fun launchBusy(work: suspend () -> Unit) = viewModelScope.launch {
        busy = true
        try {
            work()
        } catch (error: ApiException) {
            messages.send(error.message)
        } finally {
            busy = false
        }
    }
}

@Composable
fun AppScreen(
    title: String,
    model: MailViewModel,
    onBack: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
    floatingActionButton: @Composable () -> Unit = {},
    titleBadge: @Composable () -> Unit = {},
    /** Given, the title is large and collapses. Connect the same behavior to the scrolling content. */
    collapse: TopAppBarScrollBehavior? = null,
    content: @Composable (PaddingValues) -> Unit,
) {
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(model) {
        for (message in model.messages) snackbar.showSnackbar(message)
    }
    val titleContent = @Composable {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis)
            titleBadge()
        }
    }
    val navigationIcon = @Composable {
        if (onBack != null) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
            }
        }
    }
    Scaffold(
        topBar = {
            if (collapse != null) {
                LargeTopAppBar(titleContent, navigationIcon = navigationIcon, actions = actions, scrollBehavior = collapse)
            } else {
                TopAppBar(titleContent, navigationIcon = navigationIcon, actions = actions)
            }
        },
        snackbarHost = { SnackbarHost(snackbar) },
        floatingActionButton = floatingActionButton,
        content = content,
    )
}

@Composable
fun ConfirmDialog(
    title: String,
    text: String,
    confirmLabel: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) = AlertDialog(
    onDismissRequest = onDismiss,
    title = { Text(title) },
    text = { Text(text) },
    confirmButton = {
        TextButton(
            onClick = {
                onDismiss()
                onConfirm()
            },
        ) { Text(confirmLabel, color = MaterialTheme.colorScheme.error) }
    },
    dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
)

@Composable
fun EvictionNotice(count: Int, max: Int, modifier: Modifier = Modifier) = Surface(
    modifier = modifier,
    color = MaterialTheme.colorScheme.secondaryContainer,
    shape = MaterialTheme.shapes.medium,
) {
    Text(
        if (count >= max) {
            "Full: the next email removes the oldest one."
        } else {
            "Nearly full: past $max messages, the oldest is removed."
        },
        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
        style = MaterialTheme.typography.bodySmall,
    )
}

/** Marks a sender or an address. The name is always written next to it, so it is not read out. */
@Composable
fun Avatar(name: String, colorKey: String, modifier: Modifier = Modifier) {
    val colors = avatarColors(colorKey)
    Box(
        modifier.size(44.dp).background(colors.container, CircleShape).clearAndSetSemantics {},
        contentAlignment = Alignment.Center,
    ) { Text(monogram(name), color = colors.content, style = MaterialTheme.typography.titleMedium) }
}

@Composable
fun Pill(
    text: String,
    modifier: Modifier = Modifier,
    icon: Int? = null,
    color: Color = MaterialTheme.colorScheme.secondaryContainer,
) = Surface(modifier, shape = CircleShape, color = color) {
    Row(
        Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        icon?.let { Icon(painterResource(it), contentDescription = null, Modifier.size(14.dp)) }
        Text(text, maxLines = 1, style = MaterialTheme.typography.labelMedium)
    }
}

/** How full an inbox is. It turns amber when the oldest messages are about to be removed. */
@Composable
fun Capacity(inbox: InboxEntity, modifier: Modifier = Modifier) = Row(
    modifier,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    val scheme = MaterialTheme.colorScheme
    val warning = inbox.evictionWarning
    Pill(
        "${inbox.messageCount} / ${inbox.maxMessages}",
        Modifier.clearAndSetSemantics { contentDescription = "${inbox.messageCount} of ${inbox.maxMessages} messages" },
        icon = R.drawable.ic_mail,
        color = if (warning) scheme.secondaryContainer else scheme.surfaceContainerHighest,
    )
    val used = if (inbox.maxMessages > 0) inbox.messageCount / inbox.maxMessages.toFloat() else 0f
    LinearProgressIndicator(
        progress = { used },
        modifier = Modifier.weight(1f).clearAndSetSemantics {},
        color = if (warning) scheme.secondary else scheme.primary,
        trackColor = scheme.surfaceContainerHighest,
        drawStopIndicator = {},
    )
}

/** Copies with a small vibration. The first value stays true for 1.5 seconds after a copy. */
@Composable
fun rememberCopy(text: String, sensitive: Boolean = false): Pair<Boolean, () -> Unit> {
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    var copiedAt by remember(text) { mutableLongStateOf(0) }
    LaunchedEffect(copiedAt) {
        if (copiedAt != 0L) {
            delay(1_500)
            copiedAt = 0
        }
    }
    return (copiedAt != 0L) to {
        copy(context, text, sensitive)
        haptics.performHapticFeedback(HapticFeedbackType.Confirm)
        copiedAt = SystemClock.uptimeMillis()
    }
}

@Composable
fun CopyIcon(copied: Boolean, description: String?) = AnimatedContent(
    copied,
    transitionSpec = { (scaleIn() + fadeIn()) togetherWith (scaleOut() + fadeOut()) },
    label = "copy",
) { done ->
    Icon(
        painterResource(if (done) R.drawable.ic_check else R.drawable.ic_copy),
        contentDescription = if (done) description?.let { "Copied" } else description,
    )
}

@Composable
fun CopyButton(text: String, description: String, modifier: Modifier = Modifier) {
    val (copied, onCopy) = rememberCopy(text)
    IconButton(onCopy, modifier) { CopyIcon(copied, description) }
}

/** A row that shows or hides what is below it. */
@Composable
fun Collapsible(
    title: String,
    icon: Int,
    open: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) = Column(modifier) {
    val turn by animateFloatAsState(if (open) 180f else 0f, label = "chevron")
    Row(
        Modifier
            .fillMaxWidth()
            .clip(MaterialTheme.shapes.small)
            .clickable(role = Role.Button, onClickLabel = if (open) "Hide" else "Show", onClick = onToggle)
            .semantics { stateDescription = if (open) "Expanded" else "Collapsed" }
            .heightIn(min = 48.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(icon), contentDescription = null, Modifier.size(18.dp))
        Text(title, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
        Icon(painterResource(R.drawable.ic_chevron), contentDescription = null, Modifier.rotate(turn))
    }
    AnimatedVisibility(open) { Column(Modifier.fillMaxWidth(), content = content) }
}

@Composable
fun EmptyState(
    icon: Int,
    title: String,
    text: String,
    modifier: Modifier = Modifier,
    action: @Composable () -> Unit = {},
) = Column(
    modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 56.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
) {
    val scheme = MaterialTheme.colorScheme
    Box(Modifier.size(88.dp).background(scheme.primaryContainer, CircleShape), contentAlignment = Alignment.Center) {
        Icon(painterResource(icon), contentDescription = null, Modifier.size(38.dp), tint = scheme.onPrimaryContainer)
    }
    Text(title, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleLarge)
    Text(
        text,
        color = scheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
        style = MaterialTheme.typography.bodyMedium,
    )
    action()
}

fun relativeTime(iso: String): String {
    val time = Instant.parse(iso).toEpochMilli()
    val now = System.currentTimeMillis()
    if (now - time < DateUtils.MINUTE_IN_MILLIS) return "Just now"
    return DateUtils.getRelativeTimeSpanString(
        time,
        now,
        DateUtils.MINUTE_IN_MILLIS,
        DateUtils.FORMAT_ABBREV_RELATIVE,
    ).toString()
}

/** Codes from emails are marked sensitive, so the system does not preview them. */
fun copy(context: Context, text: String, sensitive: Boolean = false) {
    val clip = ClipData.newPlainText("Persistent Mail", text)
    if (sensitive) {
        // The constant's value also works on Android versions that predate it.
        val key = if (Build.VERSION.SDK_INT >= 33) ClipDescription.EXTRA_IS_SENSITIVE else "android.content.extra.IS_SENSITIVE"
        clip.description.extras = PersistableBundle().apply { putBoolean(key, true) }
    }
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
    // Android 13 and later confirm a copy themselves.
    if (Build.VERSION.SDK_INT < 33) Toast.makeText(context, "Copied", Toast.LENGTH_SHORT).show()
}

/** Call only from a tap. Links leave the app and open in the browser or mail app. */
fun openLink(context: Context, url: String) {
    if (!isAllowedLink(url)) return
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url).normalizeScheme())
        .addCategory(Intent.CATEGORY_BROWSABLE)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
        context.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        Toast.makeText(context, "No app can open this link", Toast.LENGTH_SHORT).show()
    }
}

fun shareFile(context: Context, file: File, format: ExportFormat) {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
    val send = Intent(Intent.ACTION_SEND)
        .setType(format.mimeType)
        .putExtra(Intent.EXTRA_STREAM, uri)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    send.clipData = ClipData.newRawUri(null, uri)
    context.startActivity(Intent.createChooser(send, null))
}
