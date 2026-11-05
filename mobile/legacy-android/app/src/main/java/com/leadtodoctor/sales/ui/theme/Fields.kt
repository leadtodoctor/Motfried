package com.leadtodoctor.sales.ui.theme

import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.TextFieldColors
import androidx.compose.runtime.Composable

/**
 * One set of colours for every text field in the app.
 *
 * Left to Material's defaults, a field's *text* colour comes from the ambient colour
 * scheme rather than from this app's palette, and it came out so pale on a white dialog
 * that a rep could not read the name they were editing - the label pink, the value a
 * ghost of itself. Every field now states its own colours: the value in the app's
 * near-black foreground, the label and placeholder in the muted grey, the caret and the
 * focused border in the brand blue.
 *
 * Applied everywhere rather than at the one dialog that was reported, because the others
 * were the same field with the same defaults and only happened to be read less often.
 */
@Composable
fun formFieldColors(): TextFieldColors = OutlinedTextFieldDefaults.colors(
    focusedTextColor = DashboardPalette.Foreground,
    unfocusedTextColor = DashboardPalette.Foreground,
    disabledTextColor = DashboardPalette.MutedForeground,
    errorTextColor = DashboardPalette.Foreground,
    focusedBorderColor = DashboardPalette.Primary,
    unfocusedBorderColor = DashboardPalette.Border,
    focusedLabelColor = DashboardPalette.Primary,
    unfocusedLabelColor = DashboardPalette.MutedForeground,
    focusedPlaceholderColor = DashboardPalette.MutedForeground,
    unfocusedPlaceholderColor = DashboardPalette.MutedForeground,
    focusedSupportingTextColor = DashboardPalette.MutedForeground,
    unfocusedSupportingTextColor = DashboardPalette.MutedForeground,
    cursorColor = DashboardPalette.Primary,
    focusedContainerColor = DashboardPalette.Surface,
    unfocusedContainerColor = DashboardPalette.Surface,
    disabledContainerColor = DashboardPalette.Surface,
)
