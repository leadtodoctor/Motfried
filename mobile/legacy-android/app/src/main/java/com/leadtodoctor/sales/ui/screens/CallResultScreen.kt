package com.leadtodoctor.sales.ui.screens

import android.Manifest
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.Lead
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.LeadStatus
import com.leadtodoctor.sales.data.PendingOutcome
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import com.leadtodoctor.sales.ui.theme.pressScale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The single-lead call screen - the lead's detail page, as far as a rep is concerned.
 *
 * Everything on it is [LeadWorkPanel], shared with the auto-dialer: who the client is
 * (clinic, service, second contact), the ways to reach them (call or WhatsApp, either
 * number), the outcome, the notes, and the one "تم" that saves outcome and notes together.
 * This screen only adds the frame: the back arrow, the call permission, the booking form
 * hand-off, and flushing unsaved notes on the way out.
 *
 * Calls are placed directly (ACTION_CALL, same as the auto-dialer) once the call
 * permissions are granted. Every "responded" outcome and the booking form first push the
 * device call log up to the server, which is the evidence the server demands before it
 * accepts them - see [com.leadtodoctor.sales.data.OutcomeSubmitter].
 */
@Composable
fun CallResultScreen(session: SessionStore, lead: Lead, onDone: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // The lead as it stands now: edits from the panel (a name, a second number, a status)
    // land here so the screen never shows a stale copy of what it just saved.
    var current by remember(lead.id) { mutableStateOf(lead) }
    val notes = rememberLeadNotes(current)
    var showSuccess by remember { mutableStateOf(false) }
    // Saveable: a rep whose phone reclaims the app mid-call comes back to the same
    // screen with the outcome they already recorded still shown.
    var lastOutcome by rememberSaveable { mutableStateOf<LeadStatus?>(null) }
    // Rendered in place of the call screen rather than navigated to, so backing out of
    // the form returns here with every bit of state - lastOutcome, notes - untouched.
    var showBooking by rememberSaveable { mutableStateOf(false) }
    var hasCallLog by remember { mutableStateOf(hasCallLogPermission(context)) }

    val callLogLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        hasCallLog = granted
    }
    // Which of the lead's numbers a tap asked to ring, held until the permission comes back.
    var pendingPhone by remember { mutableStateOf(lead.phone) }
    val callPermission = rememberCallPermission { placeCall(context, pendingPhone) }

    // A call was placed from here and nothing has been recorded for it yet: the screen
    // does not let the rep out until something is - an outcome, a booking, a written
    // contact. The owner's rule; the dialog says so in as many words.
    var mustRecord by remember { mutableStateOf(false) }

    /** Leaves the screen, but not before anything typed into the notes has gone up. */
    fun leave() {
        // A lead with a live booking takes no ordinary outcome - the server refuses them all -
        // so holding the rep until one is recorded locked her in with no way out but killing
        // the app (a rep, 2026-09-22: "أنا حرفياً بتحبس جوة").
        if (PendingOutcome.has(current.id) && current.activeBookingId == null && current.status != LeadStatus.BOOKED.key) {
            mustRecord = true
            return
        }
        PendingOutcome.clear(current.id)
        scope.launch {
            notes.flush(session, current.id)
            onDone()
        }
    }

    BackHandler { leave() }

    if (mustRecord) {
        AlertDialog(
            onDismissRequest = { mustRecord = false },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text("سجّل نتيجة المكالمة الأول") },
            text = { Text("إنت اتصلت بالعميل ده ولسه مسجلتش حاجة. اختار نتيجة، أو احجز، أو سجّل إنه رد على الواتساب - وبعدين اطلع.") },
            confirmButton = { TextButton(onClick = { mustRecord = false }) { Text("تمام", color = DashboardPalette.Primary) } },
        )
    }

    if (showBooking) {
        // Saving comes back to this lead's own screen, exactly like backing out of the form
        // and like every other outcome. It used to leave the lead entirely: the rep booked a
        // client and was dropped back into a list with nothing selected, then had to go and
        // find the same client again - to send the confirmation message, which is only
        // fillable once the appointment exists. The auto-dialer learned this already; this
        // screen, the one reps actually open from their lists, never did.
        BookingScreen(
            session = session,
            lead = current,
            onSaved = {
                showBooking = false
                PendingOutcome.clear(current.id)
                lastOutcome = LeadStatus.BOOKED
                // Re-read so the panel shows the booking, the story below it gains the
                // appointment, and the clinic's ready-made messages come back filled with
                // the day and time just chosen.
                scope.launch {
                    val token = session.token ?: return@launch
                    runCatching { ApiClient.getLead(token, current.id) }.getOrNull()?.let { current = it }
                }
            },
            onBack = { showBooking = false },
        )
        return
    }

    CallPermissionDeniedDialog(visible = callPermission.denied, onDismiss = callPermission.dismissDenied)

    Box(modifier = Modifier.fillMaxSize().background(DashboardPalette.Background)) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .imePadding()
                .padding(20.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(bottom = 20.dp)) {
                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(CircleShape)
                        .background(DashboardPalette.SurfaceAlt)
                        .clickable(role = Role.Button) { leave() },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = "رجوع للقائمة", tint = DashboardPalette.Foreground, modifier = Modifier.size(18.dp))
                }
                Text("تفاصيل العميل", color = DashboardPalette.MutedForeground, fontWeight = FontWeight.Medium, fontSize = 14.sp, modifier = Modifier.padding(start = 12.dp))
            }

            LeadWorkPanel(
                session = session,
                lead = current,
                onLeadUpdated = { current = it },
                notes = notes,
                hasCallLog = hasCallLog,
                onRequestCallLog = { callLogLauncher.launch(Manifest.permission.READ_CALL_LOG) },
                onCall = { phone ->
                    pendingPhone = phone
                    if (current.activeBookingId == null && current.status != LeadStatus.BOOKED.key) PendingOutcome.mark(current.id)
                    callPermission.request()
                },
                onLeadDeleted = {
                    PendingOutcome.clear(current.id)
                    onDone()
                },
                onBook = { showBooking = true },
                lastOutcome = lastOutcome,
                onOutcomeRecorded = { status ->
                    PendingOutcome.clear(current.id)
                    lastOutcome = status
                    scope.launch {
                        showSuccess = true
                        delay(500)
                        showSuccess = false
                    }
                },
            ) {
                if (lastOutcome != null) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 20.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(DashboardPalette.SurfaceAlt)
                            .pressScale()
                            .clickable(role = Role.Button) { leave() }
                            .padding(vertical = 13.dp),
                        horizontalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
                    ) {
                        Text("رجوع للقائمة", color = DashboardPalette.Foreground, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    }
                }
            }
        }

        SuccessOverlay(visible = showSuccess)
    }
}
