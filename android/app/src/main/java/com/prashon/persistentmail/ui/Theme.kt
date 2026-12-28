package com.prashon.persistentmail.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

// The web app's palette, from src/app/globals.css.
private val Light = lightColorScheme(
    primary = Color(0xFF1B4332),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFE0F2E9),
    onPrimaryContainer = Color(0xFF0E3727),
    secondary = Color(0xFF914D00),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFFFEDE3),
    onSecondaryContainer = Color(0xFF6E3900),
    error = Color(0xFFBA1A1A),
    onError = Color(0xFFFFFFFF),
    errorContainer = Color(0xFFFFDAD6),
    onErrorContainer = Color(0xFF93000A),
    background = Color(0xFFFDF9F3),
    onBackground = Color(0xFF1C1C18),
    surface = Color(0xFFFDF9F3),
    onSurface = Color(0xFF1C1C18),
    surfaceVariant = Color(0xFFEBE8E2),
    onSurfaceVariant = Color(0xFF414844),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF7F3ED),
    surfaceContainer = Color(0xFFF1EDE7),
    surfaceContainerHigh = Color(0xFFEBE8E2),
    surfaceContainerHighest = Color(0xFFE6E2DC),
    outline = Color(0xFF717973),
    outlineVariant = Color(0xFFD5DDD7),
    inverseSurface = Color(0xFF31302D),
    inverseOnSurface = Color(0xFFF4F0EA),
    inversePrimary = Color(0xFFA5D0B9),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFA5D0B9),
    onPrimary = Color(0xFF0E3727),
    primaryContainer = Color(0xFF1B4332),
    onPrimaryContainer = Color(0xFFE0F2E9),
    secondary = Color(0xFFFFB77E),
    onSecondary = Color(0xFF4D2600),
    secondaryContainer = Color(0xFF6E3900),
    onSecondaryContainer = Color(0xFFFFEDE3),
    error = Color(0xFFFFB4AB),
    onError = Color(0xFF690005),
    errorContainer = Color(0xFF93000A),
    onErrorContainer = Color(0xFFFFDAD6),
    background = Color(0xFF141310),
    onBackground = Color(0xFFE6E2DC),
    surface = Color(0xFF141310),
    onSurface = Color(0xFFE6E2DC),
    surfaceVariant = Color(0xFF2B2A26),
    onSurfaceVariant = Color(0xFFC1C8C2),
    surfaceContainerLowest = Color(0xFF0F0E0B),
    surfaceContainerLow = Color(0xFF1C1C18),
    surfaceContainer = Color(0xFF20201C),
    surfaceContainerHigh = Color(0xFF2B2A26),
    surfaceContainerHighest = Color(0xFF363531),
    outline = Color(0xFF8B938D),
    outlineVariant = Color(0xFF414844),
    inverseSurface = Color(0xFFE6E2DC),
    inverseOnSurface = Color(0xFF31302D),
    inversePrimary = Color(0xFF1B4332),
)

@Composable
fun AppTheme(content: @Composable () -> Unit) =
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) Dark else Light, content = content)
