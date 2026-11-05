package com.leadtodoctor.sales.ui.theme

import androidx.compose.ui.graphics.Color

val BluePrimary = Color(0xFF1E5FBF)
val BluePrimaryDark = Color(0xFF9FC2FF)
val BlueContainer = Color(0xFFD8E2FF)
val BlueContainerDark = Color(0xFF00468A)

val TealSecondary = Color(0xFF12876F)
val TealSecondaryDark = Color(0xFF5FDBBE)

val SuccessGreen = Color(0xFF2E8B57)
val WarningAmber = Color(0xFFC77B00)
val NeutralGray = Color(0xFF6B7280)

val SurfaceLight = Color(0xFFF7F9FC)
val SurfaceDark = Color(0xFF10151C)

/**
 * The dashboard's own palette, ported from a Lovable mockup the user built and asked to
 * be copied exactly. Kept separate from the app's MaterialTheme colors above rather than
 * replacing them - the mockup only ever showed a light-mode dashboard, so forcing it onto
 * every other screen (and dark mode) would be inventing a design decision nobody made.
 * Values are the sRGB conversion of the mockup's own OKLCH tokens, not eyeballed.
 */
object DashboardPalette {
    val Background = Color(0xFFF4F6F8)
    val Surface = Color(0xFFFFFFFF)
    val SurfaceAlt = Color(0xFFECF1F5)
    val Foreground = Color(0xFF121B29)
    val MutedForeground = Color(0xFF6A727E)
    val Border = Color(0xFFDDE2E6)
    val Primary = Color(0xFF0462D3)
    val PrimaryGradientEnd = Color(0xFF1745C2)
    val PrimaryForeground = Color(0xFFFCFCFC)
    val Accent = Color(0xFF2F8ADC)
    val Success = Color(0xFF00AF61)
    val Warning = Color(0xFFE99B2A)
    val Destructive = Color(0xFFDE3B3D)
}
