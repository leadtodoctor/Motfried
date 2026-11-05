package com.leadtodoctor.sales.ui.screens

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import com.leadtodoctor.sales.data.formatWallClockStamp
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.DoneAll
import androidx.compose.material.icons.filled.EventRepeat
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.ApiException
import com.leadtodoctor.sales.data.CallLogRepository
import com.leadtodoctor.sales.data.DoctorMessage
import com.leadtodoctor.sales.data.Lead
import com.leadtodoctor.sales.data.LeadActivity
import com.leadtodoctor.sales.data.LeadStatus
import com.leadtodoctor.sales.data.PendingOutcome
import com.leadtodoctor.sales.data.WhatsappApps
import com.leadtodoctor.sales.data.WrittenContactOffer
import com.leadtodoctor.sales.data.OutcomeSubmitter
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.data.WrittenContact
import com.leadtodoctor.sales.data.WrittenContactMemo
import com.leadtodoctor.sales.data.clientContactLine
import com.leadtodoctor.sales.data.statusColor
import com.leadtodoctor.sales.data.formatMillisInCairo
import com.leadtodoctor.sales.data.formatUtcStampInCairo
import com.leadtodoctor.sales.data.whatsappChatUrl
import com.leadtodoctor.sales.data.whatsappUrlFor
import com.leadtodoctor.sales.reminders.ReminderScheduler
import com.leadtodoctor.sales.reminders.pickFollowUpDateTime
import com.leadtodoctor.sales.ui.theme.formFieldColors
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import com.leadtodoctor.sales.ui.theme.pressScale
import java.time.Instant
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.leadtodoctor.sales.data.CallLogSync

/** How long after the last keystroke the notes go up on their own. */
private const val NOTES_AUTOSAVE_MS = 1_500L

/**
 * The notes for one lead, as typed and as last saved.
 *
 * Kept outside the panel so the screen that owns the lead can flush them on its way out -
 * a rep who types a line and hits back must not lose it to a debounce that never fired.
 */
class LeadNotesState(initial: String) {
    var text by mutableStateOf(initial)
    var savedText by mutableStateOf(initial)
    var saving by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
    val dirty: Boolean get() = text.trim() != savedText.trim()
}

/** One notes state per lead: a new lead on the same screen (the auto-dialer) gets a fresh one. */
@Composable
fun rememberLeadNotes(lead: Lead): LeadNotesState = remember(lead.id) { LeadNotesState(lead.notes.orEmpty()) }

/**
 * Sends the notes up if they changed. Returns the lead as the server now holds it, or null
 * when there was nothing to send or the send failed - the error stays on the state so the
 * field can show it, and the text is kept so the next attempt sends it again.
 */
suspend fun LeadNotesState.flush(session: SessionStore, leadId: Int): Lead? {
    if (!dirty) return null
    val token = session.token ?: return null
    val toSave = text
    saving = true
    return try {
        val updated = ApiClient.patchLead(token, leadId, notes = toSave)
        savedText = toSave
        error = null
        updated
    } catch (e: Exception) {
        error = arabicErrorMessage(e, "تعذر حفظ الملاحظات")
        null
    } finally {
        saving = false
    }
}

/**
 * Everything a rep does with one lead around a call, shared by the single-call screen and
 * the auto-dialer so the two can never drift: who the client is (doctor, service, the
 * second contact), the ways to reach them (call either number, WhatsApp either number),
 * the outcome, the notes, and the one "تم" that records outcome and notes together.
 *
 * The outcome buttons *select* rather than submit. The rep picks one, types what they
 * learned, and "تم" sends both in a single write - the old one-tap submit left no moment
 * to write anything down, which is exactly why the notes column on the worksheet was
 * always empty. Notes also save themselves as the rep types, so "تم" is never the only
 * thing standing between a note and the server.
 *
 * Calls are placed by the caller ([onCall]), because the two screens hold the call
 * permission differently; everything else - the server round trips, the evidence sync,
 * the WhatsApp link - happens here.
 */
@Composable
fun LeadWorkPanel(
    session: SessionStore,
    lead: Lead,
    onLeadUpdated: (Lead) -> Unit,
    notes: LeadNotesState,
    hasCallLog: Boolean,
    onRequestCallLog: () -> Unit,
    onCall: (String) -> Unit,
    onBook: () -> Unit,
    lastOutcome: LeadStatus?,
    onOutcomeRecorded: (LeadStatus) -> Unit,
    /** The lead is gone (the rep deleted one they typed in); the screen has nothing left to show. */
    onLeadDeleted: () -> Unit = {},
    modifier: Modifier = Modifier,
    footer: @Composable ColumnScope.() -> Unit = {},
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // Saveable so a phone that reclaims the app mid-call brings the rep back to the same
    // half-finished choice; keyed on the lead so the dialer's next lead starts clean.
    var selected by rememberSaveable(lead.id) { mutableStateOf<String?>(null) }
    var submitting by remember { mutableStateOf(false) }
    var error by remember(lead.id) { mutableStateOf<String?>(null) }
    var info by remember(lead.id) { mutableStateOf<String?>(null) }
    var showEdit by remember { mutableStateOf(false) }
    // The clinic's ready-made messages, fetched when the rep asks for them; non-null shows the picker.
    var doctorMessages by remember(lead.id) { mutableStateOf<List<DoctorMessage>?>(null) }
    // Closing is the one action on this screen with no way back, so it asks first.
    var confirmClose by remember(lead.id) { mutableStateOf(false) }
    // A refused outcome waiting on the rep's word that the client answered in writing.
    var writtenContact by remember(lead.id) { mutableStateOf<WrittenContactRequest?>(null) }
    // True while the rep is recording a written reply of their own accord, rather than being
    // sent here by a refusal. Same dialog, same evidence, different reason for being open.
    var recordingWritten by remember(lead.id) { mutableStateOf(false) }
    // The number a message is waiting on, while the rep says which WhatsApp to open it in.
    // Only ever set on a phone carrying both apps and no remembered choice.
    var pickWhatsappFor by remember(lead.id) { mutableStateOf<String?>(null) }
    // The lead's own story, fetched when the screen opens. Best-effort: a rep with no
    // signal still gets every button on this screen, just without the history.
    var activity by remember(lead.id) { mutableStateOf<LeadActivity?>(null) }

    /**
     * Re-reads the lead from the server, after pushing the phone's call log up first.
     *
     * Everything this screen says about where the lead stands - the attempts, whether it
     * may be closed yet, the words in place of the close button - is the server's verdict
     * carried on the lead. Patching the local copy after an outcome kept the old verdict
     * on screen until the rep left and came back, which read as the count being stuck.
     * The call log goes up first so a redial made from this very screen is already in
     * the count the server answers with.
     */
    suspend fun refreshLead(): Lead? {
        val token = session.token ?: return null
        runCatching { CallLogSync.sync(context, token, session) }
        // The story too: the outcome just recorded belongs on the screen the rep is looking
        // at, not on the next visit. It sat on the previous load, so a rep who had just
        // tapped "تم" read a record that still ended with yesterday and took it for lost.
        activity = runCatching { ApiClient.getLeadActivity(token, lead.id) }.getOrNull() ?: activity
        return runCatching { ApiClient.getLead(token, lead.id) }.getOrNull()?.also(onLeadUpdated)
    }

    // Coming back to the foreground - most often from the dialler after "اتصل مرة كمان" -
    // is when the count has most likely changed underneath the screen.
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner, lead.id) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) scope.launch { refreshLead() }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    var loadingMessages by remember { mutableStateOf(false) }
    val selectedStatus = selected?.let { key -> LeadStatus.entries.firstOrNull { it.key == key } }

    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { }

    // The notes save themselves a moment after the rep stops typing. Restarted on every
    // keystroke, so a sentence in progress goes up once, not once per letter.
    // The story loads once per lead, off the actions: a failure here must cost the rep
    // nothing, so it is caught and the section simply stays empty.
    LaunchedEffect(lead.id) {
        val token = session.token ?: return@LaunchedEffect
        activity = runCatching { ApiClient.getLeadActivity(token, lead.id) }.getOrNull()
    }

    LaunchedEffect(notes.text, lead.id) {
        if (!notes.dirty) return@LaunchedEffect
        delay(NOTES_AUTOSAVE_MS)
        notes.flush(session, lead.id)?.let(onLeadUpdated)
    }

    /** The telephony detail of the most recent call to any of the lead's numbers, best-effort. */
    suspend fun lastCallInfo(): CallLogRepository.LastCallInfo? {
        if (!hasCallLog) return null
        return withContext(Dispatchers.IO) {
            lead.callablePhones.firstNotNullOfOrNull { phone ->
                runCatching { CallLogRepository.lastCallTo(context, phone) }.getOrNull()
            }
        }
    }

    /**
     * "تم": the selected outcome and the notes in one write - or just the notes when
     * nothing is selected.
     *
     * [written] is set only on the second pass, after the rep has said the client replied in
     * writing to a message rather than answering the phone. The dialog is offered once: a
     * refusal *with* the evidence attached is a real error and reads as one.
     */
    // تم الكشف (true) / مجاش (false) on a booked lead, waiting for its confirmation.
    var confirmAttendance by remember { mutableStateOf<Boolean?>(null) }

    fun done(written: WrittenContact? = null) {
        val status = selectedStatus
        error = null
        if (status == LeadStatus.BOOKED) {
            // The booking form records the outcome itself; the notes go up first so they
            // are not lost behind the form.
            scope.launch {
                notes.flush(session, lead.id)?.let(onLeadUpdated)
                onBook()
            }
            return
        }
        submitting = true
        scope.launch {
            try {
                val token = session.token ?: return@launch
                if (status == null) {
                    notes.flush(session, lead.id)?.let(onLeadUpdated)
                    if (notes.error != null) error = notes.error else info = "الملاحظات اتحفظت ✓"
                    return@launch
                }
                val callInfo = lastCallInfo()
                OutcomeSubmitter.withCallEvidence(context, token, session, written) { evidence ->
                    ApiClient.postCallResult(
                        token, lead.id, status.key,
                        direction = callInfo?.direction,
                        durationSeconds = callInfo?.durationSeconds,
                        notes = notes.text,
                        writtenContact = evidence,
                    )
                }
                written?.let { WrittenContactMemo.record(lead.id, it.channel) }
                notes.savedText = notes.text
                selected = null
                // The server's own copy, so the attempts and the close verdict move with the
                // outcome instead of waiting for the next visit to this screen.
                refreshLead() ?: onLeadUpdated(lead.copy(status = status.key, notes = notes.text.trim().ifBlank { null }))
                onOutcomeRecorded(status)
            } catch (e: ApiException) {
                // The call log was synced and the POST retried, and the server still says
                // there is no call. There may genuinely never be one - the client answered
                // in the chat - so offer that path instead of stopping at the refusal.
                val offer = e.writtenContactOffer.takeIf { written == null }
                if (offer != null) {
                    // status is non-null on every path that can be refused for want of a
                    // call; the fallback is only here because the catch cannot see that.
                    writtenContact = WrittenContactRequest(lead.name, status?.label ?: "النتيجة دي", offer) { evidence ->
                        done(evidence)
                    }
                } else {
                    error = arabicErrorMessage(e, "تعذر رفع النتيجة، حاول تاني")
                }
            } catch (e: Exception) {
                error = arabicErrorMessage(e, "تعذر رفع النتيجة، حاول تاني")
            } finally {
                submitting = false
            }
        }
    }

    /**
     * Gives up on the lead: "مقفول - مبيردش", the end of the chase.
     *
     * It lived only on the leads list, and only once the cadence had run out - so a rep
     * who had opened the client to call them had to back out to the list to close them,
     * and a client who said on the phone not to call again could not be closed at all
     * without inventing an outcome that was not true.
     */
    fun closeLead() {
        val token = session.token ?: return
        error = null
        submitting = true
        scope.launch {
            try {
                notes.flush(session, lead.id)
                ApiClient.postCallResult(token, lead.id, LeadStatus.UNREACHABLE.key, kind = "manual", notes = notes.text)
                notes.savedText = notes.text
                selected = null
                onLeadUpdated(lead.copy(status = LeadStatus.UNREACHABLE.key, notes = notes.text.trim().ifBlank { null }))
                onOutcomeRecorded(LeadStatus.UNREACHABLE)
            } catch (e: Exception) {
                // Includes the server's own refusal when the lead was never actually
                // attempted - closing needs at least one real call behind it.
                error = arabicErrorMessage(e, "مقدرناش نقفل الليد، حاول تاني")
            } finally {
                submitting = false
            }
        }
    }

    /**
     * Sends the follow-up outcome for a time the rep already picked.
     *
     * Separate from the picker so a written-contact retry re-sends the *same* time instead
     * of asking the rep to choose it again after a refusal they have just explained.
     */
    fun submitFollowUp(triggerAtMillis: Long, written: WrittenContact? = null) {
        error = null
        submitting = true
        scope.launch {
            try {
                val token = session.token ?: return@launch
                // The outcome and the callback time go up as one request, and the phone's
                // alarm is set only once that has been accepted. Setting it first - and
                // sending the reminder separately - meant a refusal for want of a real
                // call still left a promise on the list and an alarm on the phone.
                val callInfo = lastCallInfo()
                OutcomeSubmitter.withCallEvidence(context, token, session, written) { evidence ->
                    ApiClient.postCallResult(
                        token, lead.id, "follow_up",
                        direction = callInfo?.direction,
                        durationSeconds = callInfo?.durationSeconds,
                        notes = notes.text,
                        remindAtIsoUtc = Instant.ofEpochMilli(triggerAtMillis).toString(),
                        writtenContact = evidence,
                    )
                }
                written?.let { WrittenContactMemo.record(lead.id, it.channel) }
                ReminderScheduler.schedule(context, lead.id, lead.name, lead.phone, triggerAtMillis)
                notes.savedText = notes.text
                selected = null
                onLeadUpdated(lead.copy(status = LeadStatus.FOLLOW_UP.key, notes = notes.text.trim().ifBlank { null }))
                onOutcomeRecorded(LeadStatus.FOLLOW_UP)
            } catch (e: ApiException) {
                // A client who asked in the chat to be rung back on Thursday made a promise
                // as real as one made on the phone; the server takes it with the reason.
                val offer = e.writtenContactOffer.takeIf { written == null }
                if (offer != null) {
                    writtenContact = WrittenContactRequest(lead.name, LeadStatus.FOLLOW_UP.label, offer) { evidence ->
                        submitFollowUp(triggerAtMillis, evidence)
                    }
                } else {
                    error = arabicErrorMessage(e, "متسجلش التذكير - حاول تاني")
                }
            } catch (e: Exception) {
                error = arabicErrorMessage(e, "متسجلش التذكير - حاول تاني")
            } finally {
                submitting = false
            }
        }
    }

    fun scheduleFollowUp() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        pickFollowUpDateTime(context) { triggerAtMillis -> submitFollowUp(triggerAtMillis) }
    }

    /**
     * Opens WhatsApp with the follow-up text. The main link is rendered by the server (it
     * knows the WhatsApp line); the second number gets the same text on a link built here.
     */
    fun sendWhatsapp(phone: String?, whatsappPackage: String? = null) {
        val token = session.token ?: return
        error = null
        // Both WhatsApps installed and no choice made yet: ask, and come back here once the
        // rep has picked. Asked once, not once per message.
        val target = whatsappPackage ?: WhatsappApps.resolve(context, session)
        if (target == null && whatsappPackage == null && WhatsappApps.installed(context).size > 1) {
            pickWhatsappFor = phone ?: lead.messagingPhone
            return
        }
        scope.launch {
            try {
                // The chat only, on whichever number was asked for; the doctor's ready-made
                // messages are the one button that types anything.
                WhatsappApps.open(context, whatsappChatUrl(phone ?: lead.messagingPhone), target)
                val count = ApiClient.markWhatsappSent(token, lead.id)
                onLeadUpdated(runCatching { ApiClient.getLead(token, lead.id) }.getOrNull() ?: lead.copy(whatsappCount = count))
                info = "اتفتح الواتساب"
            } catch (e: Exception) {
                error = arabicErrorMessage(e, "مقدرناش نجهّز رسالة الواتساب، حاول تاني")
            }
        }
    }

    /**
     * Writes down that the client answered in the chat, before any outcome is chosen.
     *
     * The refusal path still exists; this is the same evidence taken up front, so a rep who
     * already knows this client only ever writes does not have to be refused first to be
     * allowed to record what she said.
     */
    fun saveWrittenContact(evidence: WrittenContact) {
        val token = session.token ?: return
        error = null
        scope.launch {
            try {
                val updated = ApiClient.recordWrittenContact(token, lead.id, evidence)
                WrittenContactMemo.record(lead.id, evidence.channel)
                PendingOutcome.clear(lead.id)
                onLeadUpdated(updated)
                info = "اتسجل إن العميل رد مكتوب - سجّل النتيجة عادي دلوقتي"
            } catch (e: Exception) {
                error = arabicErrorMessage(e, "مقدرناش نسجّل التواصل، حاول تاني")
            }
        }
    }

    /** The doctor's messages for this lead - each one opens the client's WhatsApp with the text typed. */
    fun openDoctorMessages() {
        val token = session.token ?: return
        error = null
        loadingMessages = true
        scope.launch {
            try {
                val (_, list) = ApiClient.getDoctorMessages(token, lead.id)
                if (list.isEmpty()) info = "مفيش رسايل جاهزة للدكتور ده لسه - بتتضاف من الداشبورد" else doctorMessages = list
            } catch (e: Exception) {
                error = arabicErrorMessage(e, "مقدرناش نجيب رسايل الدكتور، حاول تاني")
            } finally {
                loadingMessages = false
            }
        }
    }

    doctorMessages?.let { list ->
        AlertDialog(
            onDismissRequest = { doctorMessages = null },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text("رسايل ${lead.doctorName ?: "الدكتور"}") },
            text = {
                // Opens the chat with the text typed, on whichever number was asked for.
                // Recorded like any other message: a rep who opened the client, picked the
                // clinic's own wording and sent it used to leave no trace of having contacted
                // them, while the plain واتساب button outside counted.
                val send: (String) -> Unit = { url ->
                    WhatsappApps.open(context, url, WhatsappApps.resolve(context, session))
                    scope.launch {
                        val token = session.token ?: return@launch
                        runCatching { ApiClient.markWhatsappSent(token, lead.id).also { PendingOutcome.clear(lead.id) } }
                            .getOrNull()
                            ?.let { count ->
                                onLeadUpdated(runCatching { ApiClient.getLead(token, lead.id) }.getOrNull() ?: lead.copy(whatsappCount = count))
                            }
                    }
                    doctorMessages = null
                }
                // The lead's second number, when they gave one: the same text goes to
                // either, as the plain واتساب buttons already offer (owner, 2026-09-15).
                val alt = lead.altPhone?.takeIf { it.isNotBlank() && it.filter(Char::isDigit) != lead.messagingPhone.filter(Char::isDigit) }
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        if (alt != null) "اختار الرسالة والرقم اللي هتتبعت له، وهتتفتح على الواتساب مكتوبة وجاهزة."
                        else "اختار الرسالة وهتتفتح على واتساب العميل مكتوبة وجاهزة.",
                        fontSize = 12.sp,
                    )
                    list.forEach { m ->
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(DashboardPalette.SurfaceAlt)
                                .then(if (alt == null) Modifier.clickable(role = Role.Button) { m.whatsappUrl?.let(send) } else Modifier)
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                        ) {
                            Text(m.title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Foreground)
                            if (alt != null) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                                    TextButton(onClick = { m.whatsappUrl?.let(send) }, modifier = Modifier.weight(1f)) {
                                        Text("الرقم الأساسي", fontSize = 12.sp, color = DashboardPalette.Primary)
                                    }
                                    TextButton(onClick = { send(whatsappUrlFor(alt, m.text)) }, modifier = Modifier.weight(1f)) {
                                        Text("الرقم التاني", fontSize = 12.sp, color = DashboardPalette.Primary)
                                    }
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(onClick = { doctorMessages = null }) { Text("إلغاء", color = DashboardPalette.MutedForeground) }
            },
        )
    }

    writtenContact?.let { request ->
        WrittenContactDialog(
            clientName = request.clientName,
            actionLabel = request.actionLabel,
            offer = request.offer,
            onDismiss = { writtenContact = null },
            onConfirm = { evidence ->
                writtenContact = null
                request.resubmit(evidence)
            },
        )
    }

    var confirmDelete by remember { mutableStateOf(false) }
    if (showEdit) {
        EditLeadDialog(
            lead = lead,
            onDismiss = { showEdit = false },
            onDelete = { showEdit = false; confirmDelete = true },
            onSave = { name, altName, altPhone, phone, whatsapp ->
                val token = session.token ?: return@EditLeadDialog
                scope.launch {
                    try {
                        val updated = ApiClient.patchLead(
                            token, lead.id,
                            name = name.takeIf { it.isNotBlank() && it != lead.name },
                            altName = altName,
                            altPhone = altPhone,
                            phone = phone?.takeIf { it.isNotBlank() && it != lead.phone },
                            whatsappPhone = whatsapp?.takeIf { it != lead.whatsappPhone.orEmpty() },
                        )
                        onLeadUpdated(updated)
                        showEdit = false
                        info = "بيانات العميل اتحدثت ✓"
                    } catch (e: Exception) {
                        error = arabicErrorMessage(e, "تعذر حفظ البيانات")
                        showEdit = false
                    }
                }
            },
        )
    }
    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text("تمسح الليد ده؟") },
            text = { Text("ده ليد إنت ضفته بنفسك. هيتمسح هو ونتايجه، ومفيش رجوع.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmDelete = false
                    val token = session.token ?: return@TextButton
                    scope.launch {
                        try {
                            ApiClient.deleteLead(token, lead.id)
                            onLeadDeleted()
                        } catch (e: Exception) {
                            error = arabicErrorMessage(e, "مقدرناش نمسح الليد")
                        }
                    }
                }) { Text("امسح", color = DashboardPalette.Destructive) }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("إلغاء", color = DashboardPalette.MutedForeground) } },
        )
    }

    Column(modifier = modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        // Who this is: the name (or the invitation to give one), then the clinic and the
        // service, then the second contact when there is one.
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (lead.isUnnamed) "بدون اسم" else lead.name,
                color = if (lead.isUnnamed) DashboardPalette.MutedForeground else DashboardPalette.Foreground,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 22.sp,
            )
            Row(
                modifier = Modifier
                    .padding(start = 10.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(DashboardPalette.SurfaceAlt)
                    .clickable(role = Role.Button) { showEdit = true }
                    .padding(horizontal = 10.dp, vertical = 5.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Default.Edit, contentDescription = null, tint = DashboardPalette.Foreground, modifier = Modifier.size(13.dp))
                Text(
                    if (lead.isUnnamed) " أضف اسم" else " تعديل",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = DashboardPalette.Foreground,
                    modifier = Modifier.padding(start = 4.dp),
                )
            }
        }
        CopyableNumber(lead.phone, fontSize = 15.sp, modifier = Modifier.padding(top = 4.dp)) { info = it }
        Text(
            listOfNotNull(lead.doctorName, lead.serviceName).joinToString(" — ").ifBlank { "مفيش دكتور أو خدمة محددة" },
            color = DashboardPalette.Primary,
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.padding(top = 4.dp),
        )
        if (!lead.altPhone.isNullOrBlank() || !lead.altName.isNullOrBlank()) {
            val alt = lead.altPhone?.takeIf { it.isNotBlank() && it != lead.phone }
            if (alt != null) {
                CopyableNumber(
                    "رقم تاني: ${listOfNotNull(lead.altName, alt).joinToString(" — ")}",
                    copyText = alt,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(top = 2.dp),
                ) { info = it }
            } else {
                Text(
                    "رقم تاني: ${lead.altName.orEmpty()}",
                    color = DashboardPalette.MutedForeground,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(top = 2.dp),
                )
            }
        }
        // Why an outcome may still be refused after a conversation: the last contact was
        // written, and the guard is looking for a call. The lead's own field, or - until the
        // next refresh brings it back - what this phone recorded a moment ago.
        clientContactLine(lead.clientContactVia ?: WrittenContactMemo.channelFor(lead.id))?.let {
            Text(it, color = DashboardPalette.MutedForeground, fontSize = 12.sp, modifier = Modifier.padding(top = 2.dp))
        }

        // Reach them: call either number, message either number.
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 18.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            GradientPill(
                label = if (lead.altPhone.isNullOrBlank()) "اتصال بالعميل" else "اتصال",
                icon = Icons.Default.Phone,
                modifier = Modifier.weight(1f),
            ) { onCall(lead.phone) }
            lead.altPhone?.takeIf { it.isNotBlank() }?.let { alt ->
                GradientPill(label = "اتصال بالرقم التاني", icon = Icons.Default.Phone, modifier = Modifier.weight(1f)) { onCall(alt) }
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            WhatsappPill(
                label = if (lead.whatsappCount > 0) "واتساب ✓${lead.whatsappCount}" else "واتساب",
                modifier = Modifier.weight(1f),
                onLongClick = { pickWhatsappFor = lead.messagingPhone },
            ) { sendWhatsapp(null) }
            lead.altPhone?.takeIf { it.isNotBlank() }?.let { alt ->
                WhatsappPill(
                    label = "واتساب الرقم التاني",
                    modifier = Modifier.weight(1f),
                    onLongClick = { pickWhatsappFor = alt },
                ) { sendWhatsapp(alt) }
            }
        }
        // The clinic's own ready-made messages - confirmation, offer, hours - as the
        // dashboard wrote them for this doctor, with this lead's details filled in.
        Row(modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
            WhatsappPill(
                label = if (loadingMessages) "..." else "رسايل ${lead.doctorName ?: "الدكتور"} الجاهزة",
                modifier = Modifier.weight(1f),
            ) { if (!loadingMessages) openDoctorMessages() }
        }

        // Recording the chat up front. Sits with the reach buttons because it is part of
        // reaching the client, not part of judging them - and because the rep taps it right
        // after the conversation happens, before they have decided on an outcome.
        Row(modifier = Modifier.fillMaxWidth().padding(top = 8.dp)) {
            WhatsappPill(
                label = "تم التواصل واتساب",
                modifier = Modifier.weight(1f),
            ) { recordingWritten = true }
        }

        // Who this client is, before the rep says anything. A client rings back and the rep
        // needs to know she has an appointment on Thursday, that it was moved once, and that
        // nobody has reached her since - none of which this screen could say.
        LeadStory(activity)

        lastOutcome?.let { outcome ->
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 14.dp)) {
                Icon(Icons.Default.CheckCircle, contentDescription = null, tint = statusColor(outcome))
                Text(
                    " اتسجلت الحالة: ${outcome.label}",
                    color = statusColor(outcome),
                    fontSize = 13.sp,
                    modifier = Modifier.padding(start = 4.dp),
                )
            }
        }

        if (!hasCallLog) {
            CallLogPermissionNotice(onRequest = onRequestCallLog, modifier = Modifier.padding(top = 14.dp))
        }

        val liveBooking = lead.activeBookingId
        if (liveBooking != null) {
            // The server refuses every ordinary outcome while a booking is live, so the grid
            // below would only ever answer "الليد ده عنده حجز نشط". What this lead is waiting
            // for is the booking's own answer.
            BookedLeadBox(
                at = lead.activeBookingAt,
                submitting = submitting,
                onAttendance = { attended -> confirmAttendance = attended },
            )
        } else {
            Text(
                "اختار النتيجة، اكتب ملاحظاتك، وبعدين اضغط «تم»:",
                color = DashboardPalette.MutedForeground,
                fontSize = 13.sp,
                modifier = Modifier.padding(top = 20.dp, bottom = 12.dp),
            )

            StatusOutcomeButtons(
                submitting = submitting,
                respondedEnabled = hasCallLog,
                selected = selectedStatus,
            ) { status -> selected = if (selected == status.key) null else status.key }
        }

        confirmAttendance?.let { attended ->
            AlertDialog(
                onDismissRequest = { confirmAttendance = null },
                containerColor = DashboardPalette.Surface,
                titleContentColor = DashboardPalette.Foreground,
                textContentColor = DashboardPalette.MutedForeground,
                title = { Text(if (attended) "تم الكشف؟" else "العميل ماجاش؟") },
                text = {
                    Text(
                        if (attended) "معناها إن ${lead.name} راح العيادة واتكشف عليه. بيتسجل باسمك وبيبان في صفحة العيادة والحسابات."
                        else "معناها إن ${lead.name} ماجاش في ميعاده. بيتسجل باسمك وبيبان في صفحة العيادة.",
                    )
                },
                confirmButton = {
                    TextButton(onClick = {
                        confirmAttendance = null
                        val bookingId = lead.activeBookingId ?: return@TextButton
                        submitting = true
                        error = null
                        scope.launch {
                            try {
                                val token = session.token ?: return@launch
                                ApiClient.postBookingAttendance(token, bookingId, attended)
                                notes.flush(session, lead.id)
                                refreshLead()
                                onOutcomeRecorded(if (attended) LeadStatus.EXAMINED else LeadStatus.NO_SHOW)
                            } catch (e: Exception) {
                                error = arabicErrorMessage(e, "مقدرناش نسجل نتيجة الحجز")
                            } finally {
                                submitting = false
                            }
                        }
                    }) {
                        Text(
                            if (attended) "أيوه، اتكشف عليه" else "أيوه، ماجاش",
                            color = if (attended) DashboardPalette.Success else DashboardPalette.Destructive,
                        )
                    }
                },
                dismissButton = { TextButton(onClick = { confirmAttendance = null }) { Text("رجوع", color = DashboardPalette.MutedForeground) } },
            )
        }

        if (!submitting && liveBooking == null) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 8.dp)
                    .alpha(if (hasCallLog) 1f else 0.4f)
                    .clip(RoundedCornerShape(14.dp))
                    .background(DashboardPalette.Surface)
                    .pressScale()
                    .clickable(enabled = hasCallLog, role = Role.Button) { scheduleFollowUp() }
                    .padding(vertical = 13.dp),
                horizontalArrangement = Arrangement.Center,
            ) {
                Icon(Icons.Default.EventRepeat, contentDescription = null, tint = DashboardPalette.Foreground, modifier = Modifier.size(16.dp))
                Text(" متابعة لاحقة", color = DashboardPalette.Foreground, fontWeight = FontWeight.Medium, fontSize = 13.sp, modifier = Modifier.padding(start = 8.dp))
            }

            // Quieter than the outcomes above it and painted in the destructive colour:
            // it is a real choice, but not one of the ones the rep is here to make. Shown
            // only when the server says the chase has run its course; until then the
            // server's own reason stands in its place, so the rep knows what is still owed
            // rather than tapping a button that would be refused.
            val stillChasing = lead.status == LeadStatus.NEW.key || lead.status == LeadStatus.NO_ANSWER.key
            if (lead.closeReason != null && stillChasing) {
                Text(
                    "اقفل الليد: ${lead.closeReason}",
                    color = DashboardPalette.MutedForeground,
                    fontSize = 12.sp,
                    modifier = Modifier.fillMaxWidth().padding(top = 10.dp, start = 4.dp, end = 4.dp),
                )
            }
            if (lead.status != LeadStatus.UNREACHABLE.key && lead.closeReason == null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 8.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(DashboardPalette.SurfaceAlt)
                        .pressScale()
                        .clickable(role = Role.Button) { confirmClose = true }
                        .padding(vertical = 13.dp),
                    horizontalArrangement = Arrangement.Center,
                ) {
                    Icon(Icons.Default.DoneAll, contentDescription = null, tint = DashboardPalette.Destructive, modifier = Modifier.size(16.dp))
                    Text(
                        " اقفل الليد",
                        color = DashboardPalette.Destructive,
                        fontWeight = FontWeight.Medium,
                        fontSize = 13.sp,
                        modifier = Modifier.padding(start = 8.dp),
                    )
                }
            }
        }

        // Two WhatsApps on the phone, so the rep says which one - once. The answer is kept,
        // and holding either واتساب button brings this back to change it.
        pickWhatsappFor?.let { pending ->
            val choices = WhatsappApps.installed(context)
            AlertDialog(
                onDismissRequest = { pickWhatsappFor = null },
                containerColor = DashboardPalette.Surface,
                titleContentColor = DashboardPalette.Foreground,
                textContentColor = DashboardPalette.MutedForeground,
                title = { Text("تفتح على أنهي واتساب؟") },
                text = { Text("هنفتكر اختيارك. لو حبيت تغيّره بعدين، اضغط مطوّل على زرار الواتساب.", fontSize = 12.sp) },
                confirmButton = {
                    Column {
                        for (choice in choices) {
                            TextButton(onClick = {
                                session.whatsappPackage = choice.packageName
                                pickWhatsappFor = null
                                sendWhatsapp(pending, choice.packageName)
                            }) {
                                Text(choice.label, color = WhatsappGreen, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                },
                dismissButton = {
                    TextButton(onClick = { pickWhatsappFor = null }) {
                        Text("إلغاء", color = DashboardPalette.MutedForeground)
                    }
                },
            )
        }

        if (recordingWritten) {
            WrittenContactDialog(
                clientName = lead.name,
                // No refusal behind this one, so nothing to explain away.
                actionLabel = null,
                offer = WrittenContactOffer.Default,
                onDismiss = { recordingWritten = false },
                onConfirm = { evidence ->
                    recordingWritten = false
                    saveWrittenContact(evidence)
                },
            )
        }

        if (confirmClose) {
            AlertDialog(
                onDismissRequest = { confirmClose = false },
                containerColor = DashboardPalette.Surface,
                titleContentColor = DashboardPalette.Foreground,
                textContentColor = DashboardPalette.MutedForeground,
                title = { Text("اقفل الليد؟") },
                text = { Text("${lead.name} هيتقفل على «مقفول - مبيردش» وهيختفي من قايمة الاتصال. مفيش رجوع من الخطوة دي.") },
                confirmButton = {
                    TextButton(onClick = { confirmClose = false; closeLead() }) {
                        Text("اقفل", color = DashboardPalette.Destructive)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { confirmClose = false }) { Text("إلغاء", color = DashboardPalette.MutedForeground) }
                },
            )
        }

        // The notes. Saved as typed; "تم" below sends them with the outcome as well.
        OutlinedTextField(
            value = notes.text,
            onValueChange = { notes.text = it },
            modifier = Modifier.fillMaxWidth().padding(top = 14.dp),
            label = { Text("ملاحظات على العميل") },
            placeholder = { Text("اتصل بعد 6 — بيسأل عن السعر — الرقم بتاع والدته...") },
            minLines = 2,
            maxLines = 5,
            shape = RoundedCornerShape(14.dp),
            colors = formFieldColors(),
        )
        Text(
            when {
                notes.saving -> "بيتحفظ..."
                notes.error != null -> notes.error!!
                notes.dirty -> "هيتحفظ تلقائي"
                notes.savedText.isNotBlank() -> "الملاحظات محفوظة ✓"
                else -> ""
            },
            color = if (notes.error != null) DashboardPalette.Destructive else DashboardPalette.MutedForeground,
            fontSize = 11.sp,
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp, start = 4.dp),
        )

        if (!submitting) {
            val canFinish = selectedStatus != null || notes.dirty
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 10.dp)
                    .alpha(if (canFinish) 1f else 0.5f)
                    .clip(RoundedCornerShape(14.dp))
                    .background(Brush.linearGradient(listOf(DashboardPalette.Success, DashboardPalette.Success.copy(alpha = 0.85f))))
                    .pressScale()
                    .clickable(enabled = canFinish, role = Role.Button) { done() }
                    .padding(vertical = 14.dp),
                horizontalArrangement = Arrangement.Center,
            ) {
                Icon(Icons.Default.CheckCircle, contentDescription = null, tint = DashboardPalette.PrimaryForeground, modifier = Modifier.size(18.dp))
                Text(
                    when {
                        selectedStatus != null -> " تم — سجّل «${selectedStatus.label}»"
                        notes.dirty -> " تم — احفظ الملاحظات"
                        else -> " تم"
                    },
                    color = DashboardPalette.PrimaryForeground,
                    fontWeight = FontWeight.Bold,
                    fontSize = 14.sp,
                    modifier = Modifier.padding(start = 8.dp),
                )
            }
        }

        error?.let {
            Text(it, color = DashboardPalette.Destructive, fontSize = 12.sp, modifier = Modifier.padding(top = 12.dp))
        }
        info?.let {
            Text(it, color = DashboardPalette.Primary, fontSize = 12.sp, modifier = Modifier.padding(top = 8.dp))
        }

        footer()
    }
}

@Composable
private fun GradientPill(
    label: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(18.dp))
            .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
            .pressScale()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 14.dp, horizontal = 8.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = DashboardPalette.PrimaryForeground, modifier = Modifier.size(18.dp))
        Text(" $label", color = DashboardPalette.PrimaryForeground, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, modifier = Modifier.padding(start = 6.dp))
    }
}

/** WhatsApp's own green, so the two message buttons read as what they are at a glance. */
private val WhatsappGreen = Color(0xFF128C7E)

/**
 * What has already happened to this lead, in order.
 *
 * The lead screen showed a name, a number and a row of buttons. A client ringing back was
 * answered by a rep who could not see whether she had an appointment, when it was, whether
 * it had been moved, or whether anyone had reached her - and who had nothing to look at
 * when the clinic asked "did you call this one?".
 *
 * Newest first, because the question being asked is almost always "what happened last".
 * The phone calls are shown under the outcomes rather than mixed into them: they are two
 * different kinds of fact, and running them together is exactly the confusion that made
 * "اتصلنا به" mean two things on two screens.
 */
@Composable
private fun LeadStory(activity: LeadActivity?) {
    if (activity == null) return
    if (activity.events.isEmpty() && activity.phoneCalls.isEmpty()) return

    Text(
        "سجل الحالة",
        color = DashboardPalette.Foreground,
        fontSize = 13.sp,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.padding(top = 18.dp, bottom = 6.dp),
    )
    for (event in activity.events.asReversed()) {
        Row(modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
            Text(leadEventIcon(event.type), fontSize = 12.sp)
            Column(modifier = Modifier.padding(start = 8.dp)) {
                Text(event.label, color = DashboardPalette.Foreground, fontSize = 12.sp)
                Text(
                    listOfNotNull(event.time?.let { formatUtcStampInCairo(it) }, event.repName).joinToString(" — "),
                    color = DashboardPalette.MutedForeground,
                    fontSize = 11.sp,
                )
            }
        }
    }

    if (activity.phoneCalls.isNotEmpty()) {
        Text(
            "مكالمات التليفون",
            color = DashboardPalette.MutedForeground,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(top = 10.dp, bottom = 4.dp),
        )
        // Enough to answer "when did anyone last actually get through", not the whole log.
        for (call in activity.phoneCalls.take(5)) {
            val who = call.repName?.let { " · $it" }.orEmpty()
            val before = if (call.matched) "" else " · قبل ما الليد يدخل السيستم"
            Text(
                "📱 ${call.directionLabel} · ${formatCallDuration(call.durationSeconds)} · " +
                    formatMillisInCairo(call.occurredAt) + who + before,
                color = DashboardPalette.MutedForeground,
                fontSize = 11.sp,
                modifier = Modifier.padding(vertical = 2.dp),
            )
        }
    }
}

private fun leadEventIcon(type: String): String = when (type) {
    "booking" -> "📅"
    "reminder_call" -> "⏰"
    "whatsapp" -> "💬"
    "written_contact" -> "✍️"
    "follow_up_reminder" -> "🔔"
    "handover" -> "🔁"
    // The client ringing the work line (2026-09-22).
    "inbound_call" -> "📲"
    else -> "📞"
}

private fun formatCallDuration(seconds: Int): String = when {
    seconds <= 0 -> "مردّش"
    seconds < 60 -> "$seconds ثانية"
    else -> "${seconds / 60} دقيقة"
}

/**
 * A number on the lead's card that can be lifted off it.
 *
 * A rep needed the client's number outside the app - to save the contact, to open the chat
 * in the other WhatsApp, to send it to a colleague - and had no way to get it but to read
 * it off the screen and retype it, which is how a digit goes missing. Holding it copies it.
 *
 * [copyText] is what lands on the clipboard when the line shown carries more than the
 * number, so "رقم تاني: الأم — 01012345678" copies the number alone.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun CopyableNumber(
    text: String,
    modifier: Modifier = Modifier,
    copyText: String = text,
    fontSize: androidx.compose.ui.unit.TextUnit,
    onCopied: (String) -> Unit,
) {
    val clipboard = LocalClipboardManager.current
    Text(
        text,
        color = DashboardPalette.MutedForeground,
        fontSize = fontSize,
        modifier = modifier.combinedClickable(
            // Nothing on tap: the buttons under it are how you call or message. The hold is
            // the whole gesture, so a mis-tap on a number must not do anything at all.
            onClick = {},
            onLongClick = {
                clipboard.setText(AnnotatedString(copyText))
                onCopied("اتنسخ $copyText")
            },
        ),
    )
}

@Composable
@OptIn(ExperimentalFoundationApi::class)
private fun WhatsappPill(
    label: String,
    modifier: Modifier = Modifier,
    // Holding the button is how a rep on two WhatsApps changes which one opens, without a
    // settings screen and without a question in front of every message.
    onLongClick: (() -> Unit)? = null,
    onClick: () -> Unit,
) {
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(18.dp))
            .background(WhatsappGreen.copy(alpha = 0.12f))
            .border(1.dp, WhatsappGreen.copy(alpha = 0.35f), RoundedCornerShape(18.dp))
            .pressScale()
            .combinedClickable(role = Role.Button, onLongClick = onLongClick, onClick = onClick)
            .padding(vertical = 12.dp, horizontal = 8.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.AutoMirrored.Filled.Chat, contentDescription = null, tint = WhatsappGreen, modifier = Modifier.size(16.dp))
        Text(" $label", color = WhatsappGreen, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, modifier = Modifier.padding(start = 6.dp))
    }
}

/**
 * The rep's edits to who the lead is: a name (the sheet may have had none), and a second
 * person and number to reach them through. The contact number itself is not editable
 * here - it is what the duplicate check and the call-log matching key on.
 */
@Composable
private fun EditLeadDialog(
    lead: Lead,
    onDismiss: () -> Unit,
    onDelete: () -> Unit,
    /** phone / whatsapp are null unless the lead is the rep's own (source 'rep'). */
    onSave: (name: String, altName: String, altPhone: String, phone: String?, whatsapp: String?) -> Unit,
) {
    var name by remember { mutableStateOf(if (lead.isUnnamed) "" else lead.name) }
    var altName by remember { mutableStateOf(lead.altName.orEmpty()) }
    var altPhone by remember { mutableStateOf(lead.altPhone.orEmpty()) }
    // The rep's own entry: the numbers themselves can be corrected, and the lead removed.
    val ownEntry = lead.source == "rep"
    var phone by remember { mutableStateOf(lead.phone) }
    var whatsapp by remember { mutableStateOf(lead.whatsappPhone.orEmpty()) }
    val fieldColors = formFieldColors()
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = DashboardPalette.Surface,
        titleContentColor = DashboardPalette.Foreground,
        textContentColor = DashboardPalette.MutedForeground,
        title = { Text("بيانات العميل") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    label = { Text("الاسم") },
                    placeholder = { Text(if (lead.isUnnamed) "الليد جه من غير اسم — اكتبه هنا" else "") },
                    singleLine = true,
                    colors = fieldColors,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = altName,
                    onValueChange = { altName = it },
                    label = { Text("اسم تاني (اختياري)") },
                    placeholder = { Text("الأم، الزوج، اللي بيرد على التليفون...") },
                    singleLine = true,
                    colors = fieldColors,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = altPhone,
                    onValueChange = { altPhone = it },
                    label = { Text("رقم تاني للتواصل (اختياري)") },
                    placeholder = { Text("مصري 01xxxxxxxxx — أو أي دولة عربية بكود الدولة +966…") },
                    singleLine = true,
                    colors = fieldColors,
                    modifier = Modifier.fillMaxWidth(),
                )
                if (ownEntry) {
                    OutlinedTextField(
                        value = phone,
                        onValueChange = { phone = it },
                        label = { Text("رقم التليفون") },
                        singleLine = true,
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = whatsapp,
                        onValueChange = { whatsapp = it },
                        label = { Text("رقم الواتساب (لو مختلف)") },
                        singleLine = true,
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Text(
                        "ده ليد إنت ضفته بنفسك، فتقدر تصلح رقمه أو تمسحه.",
                        fontSize = 11.sp,
                        color = DashboardPalette.MutedForeground,
                    )
                } else {
                    Text(
                        "الرقم الأساسي بيتعدّل من الداشبورد بس.",
                        fontSize = 11.sp,
                        color = DashboardPalette.MutedForeground,
                    )
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                onSave(name.trim(), altName.trim(), altPhone.trim(), if (ownEntry) phone.trim() else null, if (ownEntry) whatsapp.trim() else null)
            }) { Text("حفظ", color = DashboardPalette.Primary) }
        },
        dismissButton = {
            Row {
                if (ownEntry) TextButton(onClick = onDelete) { Text("امسح الليد", color = DashboardPalette.Destructive) }
                TextButton(onClick = onDismiss) { Text("إلغاء", color = DashboardPalette.MutedForeground) }
            }
        },
    )
}

/**
 * A lead that is a booking now: when it is, and the two answers it is waiting for. Confirming,
 * moving or cancelling the appointment stays on the booking card, where the reminder call is.
 */
@Composable
private fun BookedLeadBox(at: String?, submitting: Boolean, onAttendance: (Boolean) -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 20.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(DashboardPalette.SurfaceAlt)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            "العميل ده عنده حجز" + (at?.let { " — ${formatWallClockStamp(it)}" } ?: ""),
            color = DashboardPalette.Foreground,
            fontWeight = FontWeight.SemiBold,
            fontSize = 14.sp,
        )
        Text(
            "النتايج العادية مبتتسجلش على ليد محجوز. لو الميعاد عدّى سجّل راح ولا لأ من هنا؛ التأكيد والتأجيل والإلغاء من كارت الحجز في الحجوزات. تقدر تطلع من الصفحة عادي.",
            color = DashboardPalette.MutedForeground,
            fontSize = 12.sp,
        )
        if (!submitting) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(12.dp))
                        .background(DashboardPalette.Surface)
                        .pressScale()
                        .clickable(role = Role.Button) { onAttendance(true) }
                        .padding(vertical = 12.dp),
                    contentAlignment = Alignment.Center,
                ) { Text("تم الكشف", color = DashboardPalette.Success, fontWeight = FontWeight.SemiBold, fontSize = 13.sp) }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(12.dp))
                        .background(DashboardPalette.Surface)
                        .pressScale()
                        .clickable(role = Role.Button) { onAttendance(false) }
                        .padding(vertical = 12.dp),
                    contentAlignment = Alignment.Center,
                ) { Text("مجاش", color = DashboardPalette.Warning, fontWeight = FontWeight.SemiBold, fontSize = 13.sp) }
            }
        }
    }
}
