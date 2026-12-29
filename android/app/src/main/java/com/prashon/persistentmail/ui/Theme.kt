package com.prashon.persistentmail.ui

import android.content.res.Configuration
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.prashon.persistentmail.data.ThemePreference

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

private fun style(size: Int, line: Int, weight: FontWeight, spacing: Double = 0.0) =
    TextStyle(fontSize = size.sp, lineHeight = line.sp, fontWeight = weight, letterSpacing = spacing.sp)

private val AppTypography = Typography(
    headlineLarge = style(32, 40, FontWeight.Bold, -0.5),
    headlineMedium = style(28, 36, FontWeight.Bold, -0.25),
    headlineSmall = style(22, 30, FontWeight.SemiBold),
    titleLarge = style(20, 28, FontWeight.SemiBold),
    titleMedium = style(16, 24, FontWeight.SemiBold, 0.1),
    titleSmall = style(14, 20, FontWeight.SemiBold, 0.1),
    bodyLarge = style(16, 24, FontWeight.Normal, 0.15),
    bodyMedium = style(14, 21, FontWeight.Normal, 0.2),
    bodySmall = style(12, 17, FontWeight.Normal, 0.3),
    labelLarge = style(14, 20, FontWeight.SemiBold, 0.1),
    labelMedium = style(12, 16, FontWeight.Medium, 0.4),
    labelSmall = style(11, 16, FontWeight.Medium, 0.4),
)

private val AppShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(22.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

class AvatarColors(val container: Color, val content: Color)

private val LightAvatars = listOf(
    AvatarColors(Color(0xFFD3E9DC), Color(0xFF0E3727)),
    AvatarColors(Color(0xFFFFDFC8), Color(0xFF6E3900)),
    AvatarColors(Color(0xFFEFDFCB), Color(0xFF553716)),
    AvatarColors(Color(0xFFF6DAD4), Color(0xFF7A2E22)),
    AvatarColors(Color(0xFFE6E2BD), Color(0xFF47430F)),
    AvatarColors(Color(0xFFE6DAEA), Color(0xFF4F3B57)),
)

private val DarkAvatars = listOf(
    AvatarColors(Color(0xFF1B4332), Color(0xFFE0F2E9)),
    AvatarColors(Color(0xFF6E3900), Color(0xFFFFEDE3)),
    AvatarColors(Color(0xFF4F3A26), Color(0xFFF3E3D3)),
    AvatarColors(Color(0xFF5E2B22), Color(0xFFF6E0DC)),
    AvatarColors(Color(0xFF45411A), Color(0xFFEDE8C8)),
    AvatarColors(Color(0xFF463A4B), Color(0xFFE9E0EC)),
)

/** The same text always gets the same colours. */
@Composable
fun avatarColors(key: String): AvatarColors {
    val colors = if (isSystemInDarkTheme()) DarkAvatars else LightAvatars
    return colors[Math.floorMod(key.hashCode(), colors.size)]
}

@Composable
fun ThemePreference.isDark(): Boolean = when (this) {
    ThemePreference.SYSTEM -> isSystemInDarkTheme()
    ThemePreference.LIGHT -> false
    ThemePreference.DARK -> true
}

@Composable
fun AppTheme(dark: Boolean, content: @Composable () -> Unit) {
    // Makes isSystemInDarkTheme() below here answer for the app, also inside Material's bottom sheet.
    val system = LocalConfiguration.current
    val configuration = remember(system, dark) {
        Configuration(system).apply {
            val night = if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
            uiMode = (uiMode and Configuration.UI_MODE_NIGHT_MASK.inv()) or night
        }
    }
    CompositionLocalProvider(LocalConfiguration provides configuration) {
        MaterialTheme(if (dark) Dark else Light, AppShapes, AppTypography, content)
    }
}
