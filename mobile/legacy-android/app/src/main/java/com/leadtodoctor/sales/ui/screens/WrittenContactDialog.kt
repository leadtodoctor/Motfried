package com.leadtodoctor.sales.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.WrittenContact
import com.leadtodoctor.sales.data.WrittenContactOffer
import com.leadtodoctor.sales.data.writtenChannelLabel
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import com.leadtodoctor.sales.ui.theme.formFieldColors
import com.leadtodoctor.sales.ui.theme.pressScale

/**
 * A refused outcome, held while the rep decides whether to record a written reply instead.
 *
 * [resubmit] is the very same call that was refused, with the evidence attached - not a
 * different, laxer request - so the server applies exactly the rules it always did. One
 * shape for every screen that can hit the guard, so the booking card and the lead panel
 * cannot end up offering two different-looking doors out of the same refusal.
 */
class WrittenContactRequest(
    val clientName: String,
    /** What the rep was trying to record, in their own words: "ألغى الحجز"، "مهتم"… */
    val actionLabel: String,
    val offer: WrittenContactOffer,
    val resubmit: (WrittenContact) -> Unit,
)

/**
 * The way through the server's "لازم تتصل بالعميل فعليًا الأول".
 *
 * Half this business is conducted in the chat: a client cancels her appointment on
 * WhatsApp, the rep taps ألغى, and a guard that only knows about answered phone calls
 * refuses - forever, because a WhatsApp reply will never produce one. The rep was left
 * with a red line and nothing to do about it, which is how "الزراير مش شغالة" is born.
 *
 * So the refusal now ends in a door rather than a wall. It is deliberately not a
 * "continue anyway" button: the rep names the channel and writes down what the client
 * actually said, both go on the lead and into the booking's timeline where the clinic and
 * the admin read them, and the outcome is filed as one recorded without a call. The copy
 * says so plainly - a rep tapping this is attesting to something, not dismissing a
 * nuisance, and the one thing worse than a dead end would be a way past it that felt free.
 *
 * The channels come from [offer], which is read off the server's own refusal, so a channel
 * added there tomorrow appears here without a new build.
 */
@Composable
fun WrittenContactDialog(
    clientName: String,
    /**
     * What the rep was trying to record, in their own words: "ألغى الحجز"، "مهتم"…
     *
     * Null when the rep opened this themselves rather than being sent here by a refusal.
     * The two need different words: explaining which outcome was rejected is the point in
     * one case and nonsense in the other, where nothing has been rejected at all.
     */
    actionLabel: String?,
    offer: WrittenContactOffer,
    onDismiss: () -> Unit,
    onConfirm: (WrittenContact) -> Unit,
) {
    // One channel is the usual case and picking it for the rep saves a tap that decides
    // nothing; the row still shows, so what is being recorded is never implicit.
    var channel by remember { mutableStateOf(offer.channels.firstOrNull().orEmpty()) }
    var note by remember { mutableStateOf("") }
    val noteOk = !offer.noteRequired || note.isNotBlank()
    val canConfirm = channel.isNotBlank() && noteOk

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = DashboardPalette.Surface,
        titleContentColor = DashboardPalette.Foreground,
        textContentColor = DashboardPalette.MutedForeground,
        title = { Text(if (actionLabel == null) "سجّل تواصل مكتوب" else "العميل رد عليك مكتوب؟") },
        text = {
            Column(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.verticalScroll(rememberScrollState()),
            ) {
                Text(
                    if (actionLabel == null) {
                        "سجّل إن $clientName ردت عليك في الشات، وبعدها تقدر تسجّل أي نتيجة أو تحجز " +
                            "من غير ما النظام يطلب منك مكالمة."
                    } else {
                        "مفيش مكالمة متصلة مسجلة على $clientName، عشان كده «$actionLabel» اترفضت. " +
                            "لو $clientName ردت عليك في الشات، سجّل ده هنا."
                    },
                    fontSize = 13.sp,
                    color = DashboardPalette.Foreground,
                )
                Text("اتواصلت معاه على:", fontSize = 12.sp, color = DashboardPalette.MutedForeground)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    offer.channels.forEach { option ->
                        val selected = option == channel
                        Row(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(14.dp))
                                .background(DashboardPalette.Success.copy(alpha = if (selected) 0.3f else 0.12f))
                                .border(
                                    if (selected) 2.dp else 0.dp,
                                    if (selected) DashboardPalette.Success else DashboardPalette.Success.copy(alpha = 0f),
                                    RoundedCornerShape(14.dp),
                                )
                                .pressScale()
                                .clickable(role = Role.Button) { channel = option }
                                .padding(vertical = 11.dp),
                            horizontalArrangement = Arrangement.Center,
                        ) {
                            Text(
                                if (selected) "✓ ${writtenChannelLabel(option)}" else writtenChannelLabel(option),
                                textAlign = TextAlign.Center,
                                color = DashboardPalette.Success,
                                fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold,
                                fontSize = 13.sp,
                            )
                        }
                    }
                }
                OutlinedTextField(
                    value = note,
                    // Cut at the server's own limit instead of letting the rep write a
                    // paragraph and have it refused after the fact.
                    onValueChange = { note = it.take(offer.noteMaxLength) },
                    label = { Text("العميل قال إيه؟") },
                    placeholder = { Text("بعتت على الواتس إنها هتلغي بسبب سفر...") },
                    minLines = 2,
                    maxLines = 4,
                    shape = RoundedCornerShape(14.dp),
                    colors = formFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(
                    "${note.length}/${offer.noteMaxLength}",
                    fontSize = 11.sp,
                    color = DashboardPalette.MutedForeground,
                )
                // The honest part. A rep who reads this and taps anyway knows what they
                // are putting their name to - and a rep who actually called does not end
                // up here at all, because the call log is synced and retried first.
                Text(
                    "الكلام ده بيتسجل باسمك على الليد: إن مفيش مكالمة حصلت وإن العميل رد مكتوب. " +
                        "الأدمن بيشوفه، وفي الحجوزات العيادة كمان بتشوفه. متكتبش غير اللي حصل فعلاً.",
                    fontSize = 11.sp,
                    color = DashboardPalette.Warning,
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = canConfirm,
                onClick = { onConfirm(WrittenContact(channel, note.trim())) },
            ) {
                Text(
                    if (canConfirm) "سجّل إنه رد مكتوب" else "اكتب سبب مختصر الأول",
                    color = if (canConfirm) DashboardPalette.Primary else DashboardPalette.MutedForeground,
                )
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("رجوع", color = DashboardPalette.MutedForeground) }
        },
    )
}
