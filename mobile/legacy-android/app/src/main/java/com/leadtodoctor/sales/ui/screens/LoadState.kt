package com.leadtodoctor.sales.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.ApiException
import com.leadtodoctor.sales.data.SessionExpiredException
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import java.io.IOException

/**
 * The four things a list screen can be showing. Kept as one value rather than three
 * booleans so "empty" can only ever mean "the server answered and there was nothing" -
 * never "the request failed and the list is still blank".
 */
sealed class LoadState<out T> {
    data object Loading : LoadState<Nothing>()
    data class Error(val messageAr: String) : LoadState<Nothing>()
    data object Empty : LoadState<Nothing>()
    data class Data<T>(val value: T) : LoadState<T>()

    val dataOrNull: T? get() = (this as? Data<T>)?.value
}

/** Builds the state for a list result: empty list -> Empty, anything else -> Data. */
fun <T> List<T>.toLoadState(): LoadState<List<T>> = if (isEmpty()) LoadState.Empty else LoadState.Data(this)

const val NETWORK_ERROR_AR = "مفيش اتصال بالإنترنت، اتأكد من الشبكة وحاول تاني"

/**
 * The one place an exception becomes something a rep can read. Server errors already
 * arrive in Arabic; everything the network stack throws arrives in English, which is
 * useless to the people using this app.
 */
fun arabicErrorMessage(e: Throwable, fallback: String = "حصل خطأ، حاول تاني"): String = when (e) {
    is SessionExpiredException -> e.message ?: fallback
    is ApiException -> e.message?.takeIf { it.isNotBlank() && !it.startsWith("Request failed") } ?: fallback
    is IOException -> NETWORK_ERROR_AR
    else -> fallback
}

/** Centered spinner in the dashboard's colours - the same one CallsScreen already shows. */
@Composable
fun LoadingView(modifier: Modifier = Modifier) {
    Box(modifier = modifier.fillMaxWidth().padding(top = 40.dp), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(color = DashboardPalette.Primary)
    }
}

/**
 * An Arabic error with a retry pill - never a bare empty state on failure. The pill is the
 * same gradient pill CallsScreen uses for "تفعيل الإذن".
 */
@Composable
fun ErrorView(message: String, onRetry: () -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier.fillMaxWidth().padding(top = 40.dp, start = 8.dp, end = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(message, color = DashboardPalette.MutedForeground, fontSize = 13.sp, textAlign = TextAlign.Center)
        Box(
            modifier = Modifier
                .padding(top = 12.dp)
                .clip(RoundedCornerShape(999.dp))
                .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                .clickable(role = Role.Button, onClick = onRetry)
                .padding(horizontal = 20.dp, vertical = 10.dp),
        ) {
            Text("حاول تاني", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.PrimaryForeground)
        }
    }
}

/** The empty state, in the existing muted style. Only rendered for a successful, genuinely empty response. */
@Composable
fun EmptyView(text: String, modifier: Modifier = Modifier) {
    Box(modifier = modifier.fillMaxWidth().padding(top = 40.dp), contentAlignment = Alignment.Center) {
        Text(text, color = DashboardPalette.MutedForeground, fontSize = 13.sp, textAlign = TextAlign.Center)
    }
}

/** A small inline error line under an action that failed (WhatsApp, close, claim). */
@Composable
fun InlineError(message: String?, modifier: Modifier = Modifier) {
    if (message == null) return
    Text(
        message,
        color = DashboardPalette.Destructive,
        fontSize = 12.sp,
        modifier = modifier.fillMaxWidth().padding(vertical = 6.dp),
    )
}
