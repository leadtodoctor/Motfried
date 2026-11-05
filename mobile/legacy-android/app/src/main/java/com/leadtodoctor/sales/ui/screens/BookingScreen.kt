package com.leadtodoctor.sales.ui.screens

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.writtenChannelLabel
import com.leadtodoctor.sales.data.WrittenContactOffer
import com.leadtodoctor.sales.data.WrittenContact
import com.leadtodoctor.sales.data.Lead
import com.leadtodoctor.sales.data.MessageText
import com.leadtodoctor.sales.data.OutcomeSubmitter
import com.leadtodoctor.sales.data.Service
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.ui.theme.formFieldColors
import com.leadtodoctor.sales.reminders.pickFollowUpDateTime
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.launch

/** The wall-clock shape the server stores appointments in. */
private val BOOKING_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")
private val DISPLAY_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("EEEE d MMMM - h:mm a")

/**
 * Copies text and confirms it, returning false when there was nothing to copy.
 *
 * Android 13 and up shows its own "copied" popup; every version below it shows nothing
 * at all, so on those the tap has no visible effect and the button reads as broken. The
 * toast is therefore only raised where the system does not already do it, rather than
 * doubling up on newer phones.
 */
fun copyToClipboard(context: Context, label: String, text: String): Boolean {
    if (text.isBlank()) return false

    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    clipboard.setPrimaryClip(ClipData.newPlainText(label, text))

    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
        Toast.makeText(context, "اتنسخ ✓", Toast.LENGTH_SHORT).show()
    }
    return true
}

/**
 * The booking form, shown when a call ends in "تم الحجز".
 *
 * Reaching this screen is the only way to record that outcome: the server writes the
 * booking, the call result, and the lead's new status together, so a lead can never show
 * as booked with no appointment behind it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BookingScreen(session: SessionStore, lead: Lead, onSaved: () -> Unit, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var services by remember { mutableStateOf<List<Service>>(emptyList()) }
    var selectedService by remember { mutableStateOf<Service?>(null) }
    var scheduledMillis by remember { mutableStateOf<Long?>(null) }
    var notes by remember { mutableStateOf("") }
    // Starts as the lead's own name - the usual case - so the rep only types when the
    // patient is someone else: the child, the husband, the mother.
    var caseName by remember { mutableStateOf(lead.name) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var summary by remember { mutableStateOf<MessageText?>(null) }
    // A visit booked on a day already gone (owner, 2026-10-07: a client examined last week
    // is entered now, on her real day). Once saved, the rep is asked straight away whether
    // she came, so the case reaches the accounts and the clinic's page on that day.
    var savedBookingId by remember { mutableStateOf<Int?>(null) }
    var askAttendance by remember { mutableStateOf(false) }
    var recordingAttendance by remember { mutableStateOf(false) }
    var attendanceRecorded by remember { mutableStateOf<String?>(null) }
    // The chat this booking was agreed in, when there was no call. Held on the form rather
    // than sent on its own: the rep records it here and it rides with the booking, so a
    // booking that was never saved leaves no evidence behind claiming it was.
    var written by remember { mutableStateOf<WrittenContact?>(null) }
    var recordingWritten by remember { mutableStateOf(false) }
    // A booking is call-gated on the server exactly like «مهتم» is, and the sync that
    // supplies the evidence cannot read anything without this permission. Without the
    // notice the rep only ever saw "لازم تتصل بالعميل فعليًا" for a call they did make.
    var hasCallLog by remember { mutableStateOf(hasCallLogPermission(context)) }
    val callLogPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted -> hasCallLog = granted }

    LaunchedEffect(Unit) {
        val token = session.token ?: return@LaunchedEffect
        try {
            services = ApiClient.getServices(token)
            // With a single service on the list there is nothing to choose, so it is
            // preselected rather than made into a step the rep has to complete.
            if (services.size == 1) selectedService = services.first()
        } catch (e: Exception) {
            error = arabicErrorMessage(e, "مقدرناش نجيب قايمة الخدمات")
        }
    }

    fun save() {
        val millis = scheduledMillis ?: return
        val token = session.token ?: return
        error = null
        saving = true
        scope.launch {
            try {
                val local = Instant.ofEpochMilli(millis).atZone(ZoneId.systemDefault()).toLocalDateTime()
                // The server wants a connected call to this number in its own call log
                // before it records a booking - the sync inside supplies that.
                val created = OutcomeSubmitter.withCallEvidence(context, token, session) {
                    ApiClient.createBooking(
                        token = token,
                        leadId = lead.id,
                        serviceId = selectedService?.id,
                        scheduledFor = local.format(BOOKING_FORMAT),
                        notes = notes,
                        // Sent only when it differs from the lead, so the row means "someone else".
                        caseName = caseName.trim().takeIf { it.isNotEmpty() && it != lead.name },
                        writtenContact = written,
                    )
                }
                summary = created.summary
                savedBookingId = created.id
                if (millis <= System.currentTimeMillis()) askAttendance = true
            } catch (e: Exception) {
                error = arabicErrorMessage(e, "مقدرناش نسجل الحجز")
            } finally {
                saving = false
            }
        }
    }

    fun recordAttendance(attended: Boolean) {
        val id = savedBookingId ?: return
        val token = session.token ?: return
        error = null
        recordingAttendance = true
        scope.launch {
            try {
                ApiClient.postBookingAttendance(token, id, attended)
                attendanceRecorded = if (attended) "اتسجل: حضر وكشف ✓" else "اتسجل: مجاش"
                askAttendance = false
            } catch (e: Exception) {
                error = arabicErrorMessage(e, "مقدرناش نسجل الحضور - سجّله من تبويب الحجوزات")
            } finally {
                recordingAttendance = false
            }
        }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(if (savedBookingId == null) "تسجيل حجز" else "الحجز اتسجل") },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "رجوع")
                    }
                },
            )
        },
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(16.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(lead.name, style = MaterialTheme.typography.titleLarge)
            Text(
                listOfNotNull(lead.phone, lead.altPhone?.let { "رقم تاني: $it" }).joinToString(" · "),
                style = MaterialTheme.typography.bodyMedium,
            )
            if (lead.doctorName != null || lead.serviceName != null) {
                Text(listOfNotNull(lead.doctorName, lead.serviceName).joinToString(" — "), style = MaterialTheme.typography.bodySmall)
            }
            lead.notes?.let { Text("📝 $it", style = MaterialTheme.typography.bodySmall) }

            val saved = summary
            // Keyed on the booking rather than its summary: a booking saved without one is
            // still saved, and a past visit still has its attendance to record.
            if (savedBookingId != null) {
                // The summary is what the rep passes on to the clinic, so it is shown as
                // the whole point of the screen once saved rather than as a footnote.
                if (saved != null) Card(modifier = Modifier.fillMaxWidth()) {
                    Column(
                        modifier = Modifier.padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(saved.label, style = MaterialTheme.typography.titleMedium)
                        Text(saved.text, style = MaterialTheme.typography.bodyMedium)
                        Button(
                            onClick = { copyToClipboard(context, "booking", saved.text) },
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text("نسخ البيانات") }
                    }
                }
                val pastVisit = (scheduledMillis ?: Long.MAX_VALUE) <= System.currentTimeMillis()
                attendanceRecorded?.let { Text(it, style = MaterialTheme.typography.titleMedium) }
                if (pastVisit && attendanceRecorded == null) {
                    OutlinedButton(onClick = { askAttendance = true }, modifier = Modifier.fillMaxWidth()) {
                        Text("سجّل: حضر وكشف ولا مجاش")
                    }
                }
                error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                OutlinedButton(onClick = onSaved, modifier = Modifier.fillMaxWidth()) {
                    Text("تمام، خلصت")
                }
                if (askAttendance) {
                    AlertDialog(
                        onDismissRequest = { if (!recordingAttendance) askAttendance = false },
                        title = { Text("ميعاد الزيارة عدّى") },
                        text = { Text("${caseName.trim().ifEmpty { lead.name }} حضر واتكشف عليه؟") },
                        confirmButton = {
                            TextButton(onClick = { recordAttendance(true) }, enabled = !recordingAttendance) { Text("حضر وكشف") }
                        },
                        dismissButton = {
                            Row {
                                TextButton(onClick = { recordAttendance(false) }, enabled = !recordingAttendance) { Text("مجاش") }
                                TextButton(onClick = { askAttendance = false }, enabled = !recordingAttendance) { Text("بعدين") }
                            }
                        },
                    )
                }
                return@Column
            }

            if (!hasCallLog) {
                CallLogPermissionNotice(
                    onRequest = { callLogPermissionLauncher.launch(Manifest.permission.READ_CALL_LOG) },
                )
            }

            if (services.size > 1) {
                Text("نوع الخدمة", style = MaterialTheme.typography.titleMedium)
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    services.chunked(2).forEach { row ->
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            row.forEach { service ->
                                FilterChip(
                                    selected = selectedService?.id == service.id,
                                    onClick = { selectedService = service },
                                    label = { Text(service.name) },
                                    modifier = Modifier.weight(1f),
                                )
                            }
                        }
                    }
                }
            } else if (selectedService != null) {
                Text("الخدمة: ${selectedService!!.name}", style = MaterialTheme.typography.bodyMedium)
            }

            Text("ميعاد الزيارة", style = MaterialTheme.typography.titleMedium)
            OutlinedButton(
                onClick = { pickFollowUpDateTime(context, allowPast = true) { scheduledMillis = it } },
                modifier = Modifier.fillMaxWidth(),
            ) {
                val millis = scheduledMillis
                Text(
                    if (millis == null) {
                        "اختار اليوم والساعة"
                    } else {
                        Instant.ofEpochMilli(millis).atZone(ZoneId.systemDefault()).format(DISPLAY_FORMAT)
                    },
                )
            }
            if ((scheduledMillis ?: Long.MAX_VALUE) <= System.currentTimeMillis()) {
                Text(
                    "الميعاد ده عدّى - بعد الحفظ هتسجّل حضر وكشف ولا مجاش",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.primary,
                )
            }

            OutlinedTextField(
                value = caseName,
                onValueChange = { caseName = it },
                label = { Text("اسم الحالة") },
                supportingText = { Text("اللي هيتكشف عليه - غيّره لو مش نفس العميل") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                colors = formFieldColors(),
            )

            OutlinedTextField(
                value = notes,
                onValueChange = { notes = it },
                label = { Text("ملاحظات (اختياري)") },
                modifier = Modifier.fillMaxWidth(),
                colors = formFieldColors(),
            )

            // Booking used to be the one guarded action with no written way out: a client
            // who agreed to a time in the chat could not be booked at all. Recording the
            // chat here rides with the booking rather than being saved on its own, so a
            // form the rep abandons leaves nothing behind.
            OutlinedButton(
                onClick = { recordingWritten = true },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    written?.let { "اتواصلنا مكتوب ✓ (${writtenChannelLabel(it.channel)})" }
                        ?: "تم التواصل واتساب (من غير مكالمة)",
                )
            }

            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }

            if (saving) {
                CircularProgressIndicator()
            } else {
                Button(
                    onClick = { save() },
                    enabled = scheduledMillis != null,
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("سجّل الحجز") }
            }

            if (recordingWritten) {
                WrittenContactDialog(
                    clientName = lead.name,
                    // Opened on purpose, not after a refusal - so there is nothing to explain away.
                    actionLabel = null,
                    offer = WrittenContactOffer.Default,
                    onDismiss = { recordingWritten = false },
                    onConfirm = { evidence ->
                        written = evidence
                        recordingWritten = false
                    },
                )
            }
        }
    }
}
