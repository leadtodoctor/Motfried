package com.leadtodoctor.sales.ui.screens

import android.Manifest
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.PhoneMissed
import androidx.compose.material.icons.filled.PhoneInTalk
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.ApiException
import com.leadtodoctor.sales.data.DialQueue
import com.leadtodoctor.sales.data.Lead
import com.leadtodoctor.sales.data.LeadStatus
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.dialer.CallState
import com.leadtodoctor.sales.dialer.CallStateMonitor
import com.leadtodoctor.sales.dialer.RingTimeTracker
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import com.leadtodoctor.sales.ui.theme.pressScale
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** How long we wait for a call to reach IN_CALL/end before giving up and asking for a manual outcome anyway. */
private const val CALL_TIMEOUT_MS = 45_000L

/** How long a "skipped" notice stays on screen before the session moves on by itself. */
private const val SKIP_NOTICE_MS = 1_600L

/**
 * The auto-dialer: rings a queue of leads one after another, and between calls shows the
 * same [LeadWorkPanel] the single-call screen does - the clinic and service, the second
 * contact, WhatsApp, the notes, the outcome - so nothing a rep can do on one screen is
 * missing from the other.
 *
 * Before every ring the lead is fetched fresh from the server and checked against
 * [DialQueue.skipReason]: one that was reached in the meantime (by this rep on another
 * screen, or by a colleague it was handed to), one that is closed, or one that already had
 * its two calls today is announced and skipped rather than rung again off a list that was
 * loaded ten minutes ago. That check, not the queue, is what enforces "nobody more than
 * twice a day".
 *
 * A call the rep needs to repeat - the client hung up, an incoming call cut the session
 * short - is placed from the panel's own call buttons, so the rep never has to leave the
 * session and start over to ring the same person again.
 */
@Composable
fun AutoDialerScreen(
    session: SessionStore,
    leads: List<Lead>,
    onFinished: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val monitor = remember { CallStateMonitor(context) }

    // Everything that describes "where in the session are we" is saveable, so a
    // recreated screen (process death; the activity is also locked to portrait) picks up
    // at the same lead instead of starting over - and, crucially, never re-dials.
    var index by rememberSaveable { mutableIntStateOf(0) }
    // The index whose call has already been placed. The dial effect below refuses to
    // place a call for an index it has already dialled, which is what stops a recreation
    // from ringing lead #N a second time.
    var dialedIndex by rememberSaveable { mutableIntStateOf(-1) }
    // Bumped to re-run the dial for the current index after the call permission is granted.
    var dialRequest by rememberSaveable { mutableIntStateOf(0) }
    var awaitingOutcome by rememberSaveable { mutableStateOf(false) }
    var lastOutcome by rememberSaveable { mutableStateOf<LeadStatus?>(null) }
    var error by rememberSaveable { mutableStateOf<String?>(null) }
    var skipNotice by remember { mutableStateOf<String?>(null) }
    var showSuccess by remember { mutableStateOf(false) }
    var showStopConfirm by remember { mutableStateOf(false) }
    var callPermissionMissing by remember { mutableStateOf(false) }
    var hasCallLog by remember { mutableStateOf(hasCallLogPermission(context)) }
    // The lead on screen, as the server last described it - null while the pre-ring
    // check is still running for a new index.
    var current by remember { mutableStateOf<Lead?>(null) }
    // Rendered in place of the dialer, rather than navigated to, so the session's index
    // and the rest of its state survive the round trip through the booking form. Routing
    // this through the shared nav stack instead was the previous design, and it reset the
    // whole session back to the lead list on every booking - each booking would silently
    // end the call run instead of moving on to the next lead.
    var bookingLead by remember { mutableStateOf<Lead?>(null) }

    val queued = leads.getOrNull(index)
    val notes = rememberLeadNotes(current ?: queued ?: leads.first())

    val callPermission = rememberCallPermission {
        callPermissionMissing = false
        dialRequest += 1
    }
    val callLogLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        hasCallLog = granted
    }

    fun advanceOrFinish() {
        scope.launch {
            current?.let { notes.flush(session, it.id) }
            if (index + 1 < leads.size) index += 1 else onFinished()
        }
    }

    LaunchedEffect(index, dialRequest) {
        val lead = leads.getOrNull(index) ?: return@LaunchedEffect
        if (dialedIndex == index) {
            // Already rang this one before the screen was recreated. Whatever the call's
            // state now, the only sensible thing is to ask for the outcome.
            if (current == null) current = lead
            awaitingOutcome = true
            return@LaunchedEffect
        }
        error = null
        skipNotice = null
        awaitingOutcome = false
        lastOutcome = null
        current = null

        // Fresh from the server, and skipped when it should not be rung any more. A
        // network failure is not a reason to skip: the queue was the server's answer a
        // few minutes ago, and ringing it is the safer of the two mistakes.
        var fresh = lead
        val token = session.token
        if (token != null) {
            var skipBecause: String? = null
            try {
                fresh = ApiClient.getLead(token, lead.id)
                skipBecause = DialQueue.skipReason(fresh, lead.status)
            } catch (e: ApiException) {
                // Only the server's own "not yours any more" answer is a reason to skip. A
                // bare 404 is also what a backend that predates GET /leads/:id returns for
                // the route itself, and that must not empty a whole session.
                if (e.statusCode == 404 && e.message.orEmpty().contains("مبقاش في قايمتك")) skipBecause = "مبقاش في قايمتك"
            } catch (_: Exception) {
            }
            if (skipBecause != null) {
                skipNotice = "اتعدّى ${lead.name} — $skipBecause"
                delay(SKIP_NOTICE_MS)
                if (index + 1 < leads.size) index += 1 else onFinished()
                return@LaunchedEffect
            }
        }
        current = fresh

        if (!hasCallPermissions(context)) {
            callPermissionMissing = true
            error = "مفيش صلاحية إجراء المكالمات"
            awaitingOutcome = true
            return@LaunchedEffect
        }
        dialedIndex = index

        try {
            context.startActivity(Intent(Intent.ACTION_CALL, Uri.parse("tel:${fresh.phone}")))
        } catch (e: SecurityException) {
            callPermissionMissing = true
            error = "مفيش صلاحية إجراء المكالمات"
            awaitingOutcome = true
            return@LaunchedEffect
        }

        // The dial starts here, so the gap until the call goes off-hook is the ring the
        // call log can never tell us about. Measured once per call and only when the call
        // actually connects - an unanswered call has no ring time to average in.
        val dialedAt = System.currentTimeMillis()
        var connectedAt: Long? = null

        withTimeoutOrNull(CALL_TIMEOUT_MS) {
            var sawInCall = false
            monitor.observe().first { state ->
                if (state == CallState.IN_CALL && connectedAt == null) {
                    connectedAt = System.currentTimeMillis()
                    sawInCall = true
                }
                state == CallState.IDLE && sawInCall
            }
        }
        connectedAt?.let { RingTimeTracker.record(context, it - dialedAt) }
        awaitingOutcome = true
    }

    /** Leaving with a call rung but no outcome recorded loses that call - ask first. */
    fun requestStop() {
        if (current != null && lastOutcome == null && awaitingOutcome) showStopConfirm = true else onFinished()
    }

    /** Stops for real: unsaved notes go up first, then the session ends. */
    fun stopNow() {
        scope.launch {
            current?.let { notes.flush(session, it.id) }
            onFinished()
        }
    }

    bookingLead?.let { lead ->
        // System back from the form returns to this lead's outcome screen, not out of
        // the whole session.
        BackHandler { bookingLead = null }
        // Saving comes back to this lead's own screen, exactly like every other outcome:
        // the rep still has the confirmation message to send, and that message is only
        // fillable once the appointment exists. Advancing here dialled the next client
        // mid-sentence and left no way back to the one just booked. "التالي" is the rep's
        // to press. Backing out returns to the same screen too, in case they meant a
        // different outcome.
        BookingScreen(
            session = session,
            lead = lead,
            onSaved = {
                bookingLead = null
                lastOutcome = LeadStatus.BOOKED
                // Re-read so the panel shows the booking and the clinic's ready-made
                // messages come back filled with the day and time just chosen.
                scope.launch {
                    val token = session.token ?: return@launch
                    runCatching { ApiClient.getLead(token, lead.id) }.getOrNull()?.let { current = it }
                }
            },
            onBack = { bookingLead = null },
        )
        return
    }

    BackHandler { requestStop() }

    CallPermissionDeniedDialog(visible = callPermission.denied, onDismiss = callPermission.dismissDenied)

    if (showStopConfirm) {
        AlertDialog(
            onDismissRequest = { showStopConfirm = false },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text("توقف الجلسة؟") },
            text = { Text("لسه مسجلتش نتيجة المكالمة دي. لو وقفت دلوقتي، المكالمة مش هتتحسب.") },
            confirmButton = {
                TextButton(onClick = { showStopConfirm = false; stopNow() }) { Text("إيقاف", color = DashboardPalette.Destructive) }
            },
            dismissButton = {
                TextButton(onClick = { showStopConfirm = false }) { Text("كمّل", color = DashboardPalette.Primary) }
            },
        )
    }

    Box(modifier = Modifier.fillMaxSize().background(DashboardPalette.Background)) {
        Column(modifier = Modifier.fillMaxSize()) {
            Box(modifier = Modifier.fillMaxWidth().height(4.dp).background(DashboardPalette.SurfaceAlt)) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth((index + if (awaitingOutcome) 0.5f else 0f) / leads.size.coerceAtLeast(1))
                        .fillMaxHeight()
                        .background(DashboardPalette.Primary),
                )
            }

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .padding(20.dp),
            ) {
                Text(
                    "اتصال تلقائي — ${index + 1} / ${leads.size}",
                    color = DashboardPalette.Foreground,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 19.sp,
                    modifier = Modifier.padding(bottom = 16.dp),
                )

                val lead = current
                when {
                    queued == null -> Text("خلصت كل العملاء", color = DashboardPalette.Foreground, fontWeight = FontWeight.Bold, fontSize = 18.sp)

                    skipNotice != null -> Column(
                        modifier = Modifier.fillMaxWidth().padding(top = 40.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Icon(Icons.Default.SkipNext, contentDescription = null, tint = DashboardPalette.Warning, modifier = Modifier.size(40.dp))
                        Text(skipNotice!!, color = DashboardPalette.Foreground, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, modifier = Modifier.padding(top = 12.dp))
                        Text("بننتقل للي بعده...", color = DashboardPalette.MutedForeground, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
                    }

                    lead == null -> Column(
                        modifier = Modifier.fillMaxWidth().padding(top = 40.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        CircularProgressIndicator(color = DashboardPalette.Primary, modifier = Modifier.size(24.dp), strokeWidth = 2.dp)
                        Text("بنتأكد من ${queued.name}...", color = DashboardPalette.MutedForeground, fontSize = 13.sp, modifier = Modifier.padding(top = 12.dp))
                    }

                    !awaitingOutcome -> Column(
                        modifier = Modifier.fillMaxWidth().padding(top = 24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text(if (lead.isUnnamed) "بدون اسم" else lead.name, color = DashboardPalette.Foreground, fontWeight = FontWeight.ExtraBold, fontSize = 22.sp)
                        Text(lead.phone, color = DashboardPalette.MutedForeground, fontSize = 14.sp, modifier = Modifier.padding(top = 4.dp))
                        Text(
                            listOfNotNull(lead.doctorName, lead.serviceName).joinToString(" — "),
                            color = DashboardPalette.Primary,
                            fontSize = 13.sp,
                            modifier = Modifier.padding(top = 4.dp, bottom = 24.dp),
                        )
                        Box(
                            modifier = Modifier
                                .size(120.dp)
                                .clip(CircleShape)
                                .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd))),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(Icons.Default.PhoneInTalk, contentDescription = null, tint = DashboardPalette.PrimaryForeground, modifier = Modifier.size(36.dp))
                        }
                        CircularProgressIndicator(color = DashboardPalette.Primary, modifier = Modifier.padding(top = 20.dp).size(20.dp), strokeWidth = 2.dp)
                        Text("جاري الاتصال...", color = DashboardPalette.MutedForeground, fontSize = 13.sp, modifier = Modifier.padding(top = 12.dp))
                    }

                    else -> {
                        if (callPermissionMissing) {
                            // Same pill as the Calls tab's "تفعيل الإذن".
                            Box(
                                modifier = Modifier
                                    .padding(bottom = 12.dp)
                                    .align(Alignment.CenterHorizontally)
                                    .clip(RoundedCornerShape(999.dp))
                                    .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                                    .clickable(role = Role.Button) { callPermission.request() }
                                    .padding(horizontal = 20.dp, vertical = 10.dp),
                            ) {
                                Text("إعطاء إذن الاتصال", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.PrimaryForeground)
                            }
                        }

                        LeadWorkPanel(
                            session = session,
                            lead = lead,
                            onLeadUpdated = { current = it },
                            notes = notes,
                            hasCallLog = hasCallLog,
                            onRequestCallLog = { callLogLauncher.launch(Manifest.permission.READ_CALL_LOG) },
                            // "اتصل مرة كمان": the permission was granted when the session
                            // started; placeCall falls back to the dialler if it was pulled since.
                            onCall = { phone -> placeCall(context, phone) },
                            onBook = { bookingLead = lead },
                            lastOutcome = lastOutcome,
                            onOutcomeRecorded = { status ->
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
                                        .padding(top = 12.dp)
                                        .clip(RoundedCornerShape(14.dp))
                                        .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
                                        .pressScale()
                                        .clickable(role = Role.Button) { advanceOrFinish() }
                                        .padding(vertical = 13.dp),
                                    horizontalArrangement = Arrangement.Center,
                                ) {
                                    Text(
                                        if (index + 1 < leads.size) "التالي" else "إنهاء الجلسة",
                                        color = DashboardPalette.PrimaryForeground,
                                        fontWeight = FontWeight.SemiBold,
                                        fontSize = 14.sp,
                                    )
                                }
                            }
                        }
                    }
                }

                error?.let {
                    Text(it, color = DashboardPalette.Destructive, fontSize = 12.sp, modifier = Modifier.padding(top = 16.dp))
                }

                if (queued != null) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 32.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(DashboardPalette.Destructive.copy(alpha = 0.1f))
                            .pressScale()
                            .clickable(role = Role.Button) { requestStop() }
                            .padding(vertical = 13.dp),
                        horizontalArrangement = Arrangement.Center,
                    ) {
                        Icon(Icons.AutoMirrored.Filled.PhoneMissed, contentDescription = null, tint = DashboardPalette.Destructive, modifier = Modifier.size(16.dp))
                        Text(" إيقاف الجلسة", color = DashboardPalette.Destructive, fontWeight = FontWeight.Medium, fontSize = 13.sp, modifier = Modifier.padding(start = 8.dp))
                    }
                }
            }
        }

        SuccessOverlay(visible = showSuccess)
    }
}
