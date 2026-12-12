package com.steriolith.scanner.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object SteriolithColors {
    val ObsidianCanvas = Color(0xFF0B0D10)
    val AnodizedSlate = Color(0xFF151921)
    val SurfaceBorderHairline = Color(0xFF262C38)
    val StereoCyan = Color(0xFF00D2FF)
    val ParallaxCoral = Color(0xFFFF4D4D)
    val LaserEmerald = Color(0xFF10B981)
    val TechnicalWhite = Color(0xFFF8FAFC)
    val MutedSlate = Color(0xFF94A3B8)
}

private val SteriolithDarkScheme = darkColorScheme(
    primary = SteriolithColors.StereoCyan,
    onPrimary = SteriolithColors.ObsidianCanvas,
    secondary = SteriolithColors.ParallaxCoral,
    onSecondary = SteriolithColors.TechnicalWhite,
    tertiary = SteriolithColors.LaserEmerald,
    background = SteriolithColors.ObsidianCanvas,
    onBackground = SteriolithColors.TechnicalWhite,
    surface = SteriolithColors.AnodizedSlate,
    onSurface = SteriolithColors.TechnicalWhite,
    surfaceVariant = SteriolithColors.AnodizedSlate,
    onSurfaceVariant = SteriolithColors.MutedSlate,
    outline = SteriolithColors.SurfaceBorderHairline,
    error = SteriolithColors.ParallaxCoral
)

@Composable
fun SteriolithTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = SteriolithDarkScheme,
        typography = SteriolithTypography,
        content = content
    )
}
