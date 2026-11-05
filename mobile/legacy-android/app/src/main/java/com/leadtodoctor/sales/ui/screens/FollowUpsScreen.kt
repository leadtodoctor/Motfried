package com.leadtodoctor.sales.ui.screens

import android.Manifest
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material.icons.filled.Edit
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.leadtodoctor.sales.data.ApiClient
import com.leadtodoctor.sales.data.ApiException
import com.leadtodoctor.sales.data.CAIRO_ZONE
import com.leadtodoctor.sales.data.FollowUpItem
import com.leadtodoctor.sales.data.FollowUpKind
import com.leadtodoctor.sales.data.WrittenContact
import com.leadtodoctor.sales.data.WrittenContactMemo
import com.leadtodoctor.sales.data.callCountLabel
import com.leadtodoctor.sales.data.clientContactLine
import com.leadtodoctor.sales.data.WhatsappApps
import com.leadtodoctor.sales.data.whatsappChatUrl
import com.leadtodoctor.sales.data.OutcomeSubmitter
import com.leadtodoctor.sales.data.ReminderBooking
import com.leadtodoctor.sales.data.SessionStore
import com.leadtodoctor.sales.data.formatUtcStampInCairo
import com.leadtodoctor.sales.data.formatWallClockStamp
import com.leadtodoctor.sales.reminders.ReminderScheduler
import com.leadtodoctor.sales.reminders.pickFollowUpDateTime
import com.leadtodoctor.sales.ui.theme.DashboardPalette
import com.leadtodoctor.sales.ui.theme.formFieldColors
import com.leadtodoctor.sales.ui.theme.pressScale
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters
import java.util.Calendar
import com.leadtodoctor.sales.data.arabicClock
import com.leadtodoctor.sales.data.parseUtcStampMillis

private val RESCHEDULE_FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")

/**
 * What the card says after each outcome lands. Attendance is in the same map as the four
 * reminder outcomes on purpose: it settles the card the same way the others do - a line
 * naming what was recorded, then the list reloads and the row is gone, because the booking
 * is no longer 'scheduled'.
 */
private val OUTCOME_CONFIRMATIONS = mapOf(
    "reminder_confirmed" to "اتسجل: أكّد الحضور ✓",
    "reminder_no_answer" to "اتسجل: مردّش ✓ - هتلاقيه في «اللي مردّش»",
    "reminder_cancelled" to "اتسجل: ألغى الحجز ✓",
    "reminder_rescheduled" to "اتسجل: الميعاد اتأجّل ✓",
    "examined" to "اتسجل: العميل راح وكشف ✓ — العيادة هتشوفه",
    "no_show" to "اتسجل: العميل ماجاش ✓",
)

/**
 * The same outcomes named as the *action the rep took*, for the sentence in the
 * written-contact dialog: "«ألغى الحجز» اترفضت" reads like the button they pressed, which
 * "reminder_cancelled" never would.
 */
private val OUTCOME_ACTION_LABELS = mapOf(
    "reminder_confirmed" to "أكّد الحضور",
    "reminder_cancelled" to "ألغى الحجز",
    "reminder_rescheduled" to "تأجيل الميعاد",
)

/**
 * The four follow-up tabs, in the order a rep works them.
 *
 * [emptyAr] is per tab on purpose: "مفيش حاجة" tells a rep nothing about *why* a list they
 * expected rows in came back blank, and a blank screen with no sentence at all is what made
 * the previous version look broken when the server had rows all along.
 *
 * [dated] is the other half of that lesson. The first two tabs are appointments, and a rep
 * genuinely wants to look at a particular day. The last two are not: they answer "who is
 * waiting right now". "محدش كلمها" is defined server-side as claimed on a day *before*
 * today and never called, so adding "النهاردة" to it was a contradiction that always came
 * back empty, and "الأسبوع ده" quietly hid the oldest neglected leads - exactly the ones
 * that matter most. Those two carry no date filter at all now, on the server and here.
 */
enum class FollowUpTab(
    val kind: FollowUpKind,
    val label: String,
    val emptyAr: String,
    val dated: Boolean,
    /** Draws its own panel from its own request; the shared follow-ups load skips it. */
    val ownPanel: Boolean = false,
) {
    SCHEDULED(FollowUpKind.SCHEDULED, "متابعة لاحقة", "مفيش متابعات في المدة دي", dated = true),
    BOOKINGS(FollowUpKind.BOOKINGS, "الحجوزات", "مفيش حجوزات في المدة دي", dated = true),
    // No "في المدة دي" here: there is no period to speak of, and saying there is sent reps
    // hunting through the chips for a list that was simply empty.
    UNTOUCHED(FollowUpKind.UNTOUCHED, "محدش كلمها", "تمام — مفيش ليدز مسحوبة مستنية أول مكالمة", dated = false),
    // Took the place of "مردّش امبارح" (owner, 2026-09-15): the midnight pool return
    // emptied that list every night. Since 2026-09-21 it is the clients who were examined,
    // split by whether they started the plan - PlanFollowUpsPanel draws it from the
    // accounts' cases, so it has no date chips: what is due is on each card.
    EXAMINED(FollowUpKind.EXAMINED, "تم الكشف", "مفيش حد كشف لسه", dated = false, ownPanel = true),
    // A search box and one switch (owner, 2026-09-24): look the examined client up, say the
    // plan started - or did not after all. No reminders, no dates, no filters.
    PLAN(FollowUpKind.EXAMINED, "الخطة العلاجية", "", dated = false, ownPanel = true),
}

/**
 * The date presets. [ALL] is the default and stays first-class rather than being an escape
 * hatch: every tab holds past *and* future rows, and the whole reason this screen was
 * rebuilt is that a narrower default hid work the server was already tracking.
 */
private enum class DateFilter(val label: String) {
    ALL("الكل"),
    TODAY("النهاردة"),
    TOMORROW("بكرة"),
    WEEK("الأسبوع ده"),
    DAY("يوم معيّن"),
}

/**
 * When the appointment was *taken*, which the rep looking one up remembers far better than
 * the day they gave the client. Bookings only - nothing else on this screen has two dates.
 */
private enum class BookedFilter(val label: String) {
    ANY("كل الحجوزات"),
    TODAY("اتحجز النهاردة"),
    YESTERDAY("اتحجز امبارح"),
    WEEK("اتحجز الأسبوع ده"),
}

/** Inclusive Cairo-day bounds, both null meaning "no filter". */
private data class DayRange(val from: String?, val to: String?)

private fun bookedRangeFor(filter: BookedFilter): DayRange {
    val today = LocalDate.now(CAIRO_ZONE)
    return when (filter) {
        BookedFilter.ANY -> DayRange(null, null)
        BookedFilter.TODAY -> today.toString().let { DayRange(it, it) }
        BookedFilter.YESTERDAY -> today.minusDays(1).toString().let { DayRange(it, it) }
        BookedFilter.WEEK -> DayRange(
            today.with(TemporalAdjusters.previousOrSame(DayOfWeek.SATURDAY)).toString(),
            today.toString(),
        )
    }
}

/** The Cairo day of a UTC "YYYY-MM-DD HH:MM:SS" stamp - what the booked-day chips compare against. */
private fun cairoDayOf(utcStamp: String): String? = runCatching {
    Instant.parse(utcStamp.trim().replace(" ", "T").let { if (it.endsWith("Z")) it else "${it}Z" }).atZone(CAIRO_ZONE).toLocalDate().toString()
}.getOrNull()

private fun rangeFor(filter: DateFilter, explicitDay: Long): DayRange {
    val today = LocalDate.now(CAIRO_ZONE)
    return when (filter) {
        DateFilter.ALL -> DayRange(null, null)
        DateFilter.TODAY -> today.toString().let { DayRange(it, it) }
        DateFilter.TOMORROW -> today.plusDays(1).toString().let { DayRange(it, it) }
        // The Egyptian working week, Saturday to Friday - and the *calendar* week, not the
        // next seven days, so a lead that went quiet on Sunday is still in "الأسبوع ده"
        // on Wednesday instead of falling off the back of a rolling window.
        DateFilter.WEEK -> DayRange(
            today.with(TemporalAdjusters.previousOrSame(DayOfWeek.SATURDAY)).toString(),
            today.with(TemporalAdjusters.previousOrSame(DayOfWeek.SATURDAY)).plusDays(6).toString(),
        )
        DateFilter.DAY -> if (explicitDay < 0) DayRange(null, null)
        else LocalDate.ofEpochDay(explicitDay).toString().let { DayRange(it, it) }
    }
}

/**
 * Everything this rep still owes somebody, in four server-backed lists.
 *
 * Nothing here is derived on the phone. The follow-up cadence (two calls day one, two day
 * two, then WhatsApp, then close) lives in the backend's lifecycle rules and arrives per
 * row as `nextAction`, so an old build can never show a rep a different plan than the
 * dashboard shows their team lead.
 */
@Composable
fun FollowUpsScreen(
    session: SessionStore,
    initialTab: FollowUpTab,
    onBack: () -> Unit,
    onOpenLead: (Int) -> Unit,
    /**
     * Opened from "عندك شغل مستني": show only what is due right now - a reminder whose
     * time has passed, a booking for today or earlier still owed its reminder call - so
     * the rep is not looking at 37 bookings for the one they were told about.
     */
    dueOnly: Boolean = false,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var dueOnlyOn by rememberSaveable { mutableStateOf(dueOnly) }

    // Saveable: a rotation or a process death while the rep is in the dialer must not
    // silently drop them back onto tab one with the filter reset.
    var tabIndex by rememberSaveable { mutableIntStateOf(initialTab.ordinal) }
    var filterName by rememberSaveable { mutableStateOf(DateFilter.ALL.name) }
    var explicitDay by rememberSaveable { mutableLongStateOf(-1L) }
    var reloadKey by rememberSaveable { mutableIntStateOf(0) }

    val tab = FollowUpTab.values()[tabIndex]
    val filter = DateFilter.valueOf(filterName)
    val range = remember(filterName, explicitDay) { rangeFor(filter, explicitDay) }
    var bookedName by rememberSaveable { mutableStateOf(BookedFilter.ANY.name) }
    // Inside the bookings tab: the ordinary list, or "اللي مردّش" - the reminder calls
    // nobody answered, each waiting for one more ring and a WhatsApp (owner, 2026-09-21).
    var unreachedOn by rememberSaveable { mutableStateOf(false) }
    // Bookings the rep recorded a reminder outcome on while on this screen. They stay in the
    // list she is looking at until she leaves it: "مردّش" used to move the card into "اللي
    // مردّش" the moment it was tapped, and the rep, who was about to ring it again or open
    // WhatsApp, had to go and find the name all over again (2026-09-22).
    var stickyBookings by remember { mutableStateOf(setOf<Int>()) }
    // The third list inside the bookings tab (owner, 2026-09-22): visits gone past with no
    // تم الكشف / مجاش. Chosen by itself the first time it has anything in it, since it is
    // what holds "مفيش شغل".
    var passedOn by rememberSaveable { mutableStateOf(false) }
    var passedPicked by rememberSaveable { mutableStateOf(false) }
    var passedQuery by rememberSaveable { mutableStateOf("") }
    var attendanceState by remember { mutableStateOf<LoadState<List<FollowUpItem>>>(LoadState.Loading) }
    val bookedFilter = BookedFilter.valueOf(bookedName)
    val bookedRange = remember(bookedName) { bookedRangeFor(bookedFilter) }
    // The passed-visits list is loaded whole (it is what is owed), and narrowed here by the
    // same chips as the rest of the tab - the visit's day and the day it was booked. They
    // used to do nothing on it, and since it opens first whenever it has anything in it,
    // the chips read as broken (owner, 2026-09-24: "الفلتر مش بيحدد صح أو معطل").
    val passedInRange = remember(attendanceState, range, bookedRange) {
        val s = attendanceState
        if (s !is LoadState.Data) s else {
            val kept = s.value.filter { item ->
                val visitDay = item.at.take(10)
                val bookedDay = item.bookedAt?.let { cairoDayOf(it) }
                (range.from == null || visitDay >= range.from) && (range.to == null || visitDay <= range.to) &&
                    (bookedRange.from == null || (bookedDay != null && bookedDay >= bookedRange.from)) &&
                    (bookedRange.to == null || (bookedDay != null && bookedDay <= bookedRange.to))
            }
            if (kept.isEmpty() && (range.from != null || bookedRange.from != null)) LoadState.Data(emptyList()) else LoadState.Data(kept)
        }
    }

    /**
     * The picked range, but only for the tabs that have dates.
     *
     * Derived per tab rather than left to the strip being hidden, so a filter can never
     * survive out of sight: pick النهاردة on الحجوزات, hop to محدش كلمها and back, and the
     * two state tabs were still never asked for a day - there is no path that leaves one
     * of them narrowed by a chip the rep cannot see.
     */
    fun rangeOn(t: FollowUpTab): DayRange = if (t.dated) range else DayRange(null, null)

    /** Only the bookings tab has a second date, so only it is ever narrowed by one. */
    fun bookedRangeOn(t: FollowUpTab): DayRange =
        if (t == FollowUpTab.BOOKINGS) bookedRange else DayRange(null, null)

    var states by remember {
        mutableStateOf(FollowUpTab.values().associateWith { LoadState.Loading as LoadState<List<FollowUpItem>> })
    }
    // Script text and the "someone else's booking" flag are not part of the follow-ups
    // payload, so today's bookings are merged in for them. Best-effort: without it the
    // booking rows simply lose the chip, they do not fail.
    var bookingExtras by remember { mutableStateOf<Map<Int, ReminderBooking>>(emptyMap()) }
    // The "تم الكشف" tab's number: examined and not started yet. Its list is the panel's own.
    var planPending by remember { mutableStateOf<Int?>(null) }

    var actionError by remember { mutableStateOf<String?>(null) }
    var statusMessage by remember { mutableStateOf<String?>(null) }
    var busyLeadId by remember { mutableStateOf<Int?>(null) }
    var confirmCancelReminder by remember { mutableStateOf<FollowUpItem?>(null) }
    var confirmCancelBooking by remember { mutableStateOf<FollowUpItem?>(null) }
    // Attendance is the one thing on this card that says a visit happened, so it asks first
    // - true means تم الكشف, false means مجاش.
    var confirmAttendance by remember { mutableStateOf<Pair<FollowUpItem, Boolean>?>(null) }
    var writtenContact by remember { mutableStateOf<WrittenContactRequest?>(null) }

    var pendingCallPhone by remember { mutableStateOf<String?>(null) }
    val callPermission = rememberCallPermission { pendingCallPhone?.let { placeCall(context, it) } }

    fun call(phone: String) {
        pendingCallPhone = phone
        callPermission.request()
    }

    // Every reminder-call outcome on this screen goes through OutcomeSubmitter, and its
    // sync reads the device call log - so without READ_CALL_LOG the server refuses them
    // all and the rep is asked to swear the client answered in writing instead, with
    // nothing anywhere saying a permission is missing. Same notice as the call screen.
    var hasCallLog by remember { mutableStateOf(hasCallLogPermission(context)) }
    val callLogPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted -> hasCallLog = granted }

    // All four lists load together rather than one per tab visit: the tab headers carry
    // counts, and a count that only appears once you have already opened the tab is not a
    // count, it is a surprise. ApiClient does every request on Dispatchers.IO.
    suspend fun loadAll() {
        val token = session.token
        if (token == null) {
            states = FollowUpTab.values().associateWith { LoadState.Empty }
            return
        }
        val loaded = coroutineScope {
            FollowUpTab.values().map { t ->
                async {
                    val r = rangeOn(t)
                    val b = bookedRangeOn(t)
                    t to if (t.ownPanel) {
                        LoadState.Empty
                    } else {
                        try {
                            ApiClient.getFollowUps(token, t.kind, r.from, r.to, b.from, b.to).toLoadState()
                        } catch (e: Exception) {
                            LoadState.Error(arabicErrorMessage(e, "مقدرناش نجيب المتابعات"))
                        }
                    }
                }
            }.awaitAll().toMap()
        }
        states = loaded
        bookingExtras = runCatching { ApiClient.getTodayReminders(token).associateBy { it.id } }
            .getOrDefault(emptyMap())
        runCatching { ApiClient.getPlanFollowUps(token, "pending").counts.pending }.getOrNull()?.let { planPending = it }
        attendanceState = try {
            ApiClient.getFollowUps(token, FollowUpKind.ATTENDANCE, null, null, null, null).toLoadState()
        } catch (e: Exception) {
            LoadState.Error(arabicErrorMessage(e, "مقدرناش نجيب الحجوزات اللي عدّى ميعادها"))
        }
        if (!passedPicked && initialTab == FollowUpTab.BOOKINGS && attendanceState is LoadState.Data) {
            passedOn = true
            passedPicked = true
        }
    }

    // bookedRange belongs in the key as much as range does: without it the chip lit up,
    // the list stayed exactly as it was, and the filter looked broken because it was.
    LaunchedEffect(range, bookedRange, reloadKey) {
        // A list already on screen stays on screen while it refreshes. Swapping it for a
        // spinner threw the list away, and with it where the rep was: she scrolled to her
        // tenth booking, opened WhatsApp, and came back to the first (owner, 2026-09-17).
        states = FollowUpTab.values().associateWith { t -> states[t].takeIf { it is LoadState.Data } ?: LoadState.Loading }
        loadAll()
    }

    // One scroll position per tab, held out here so neither a refresh nor a tab switch
    // loses it.
    val listStates = FollowUpTab.values().map { rememberLazyListState() }
    val unreachedListState = rememberLazyListState()

    fun refresh() {
        actionError = null
        reloadKey += 1
    }

    /**
     * Records a booking's reminder-call outcome.
     *
     * [written] is set only on the second pass, after the rep has said the client answered
     * in writing. A refusal on that pass is a real error (an unusable reason, a channel the
     * server does not take) and is shown as one - the dialog is offered once, never in a loop.
     */
    // The booking whose case name is being corrected, and the dialog for it.
    var renameCase by remember { mutableStateOf<FollowUpItem?>(null) }
    renameCase?.let { item ->
        var caseName by remember(item.bookingId) { mutableStateOf(item.caseName?.takeIf { it != item.leadName } ?: item.leadName) }
        AlertDialog(
            onDismissRequest = { renameCase = null },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text("اسم الحالة") },
            text = {
                OutlinedTextField(
                    value = caseName,
                    onValueChange = { caseName = it },
                    label = { Text("اسم المريض") },
                    singleLine = true,
                    colors = formFieldColors(),
                    modifier = Modifier.fillMaxWidth(),
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    val token = session.token ?: return@TextButton
                    val bookingId = item.bookingId ?: return@TextButton
                    renameCase = null
                    scope.launch {
                        try {
                            ApiClient.renameBookingCase(token, bookingId, caseName.trim())
                            statusMessage = "اسم الحالة اتعدل ✓"
                            refresh()
                        } catch (e: Exception) {
                            actionError = arabicErrorMessage(e, "مقدرناش نعدل اسم الحالة")
                        }
                    }
                }) { Text("حفظ", color = DashboardPalette.Primary) }
            },
            dismissButton = { TextButton(onClick = { renameCase = null }) { Text("إلغاء", color = DashboardPalette.MutedForeground) } },
        )
    }

    fun submitBookingOutcome(
        item: FollowUpItem,
        outcome: String,
        rescheduledTo: String? = null,
        written: WrittenContact? = null,
        /**
         * Open the lead once it is recorded. A visit moved from "عدّى ميعادها" leaves that
         * list the moment it has a new day, and the rep, who now has to send the client the
         * confirmation message, had to go and search for the name (a rep, 2026-09-24).
         */
        openLeadAfter: Boolean = false,
    ) {
        val token = session.token ?: return
        val bookingId = item.bookingId ?: return
        busyLeadId = item.leadId
        actionError = null
        scope.launch {
            try {
                // Through OutcomeSubmitter like every other outcome in the app: it syncs
                // the device call log up first, so the server's call-evidence rule is
                // satisfied by the call the rep just made rather than by luck of timing.
                OutcomeSubmitter.withCallEvidence(context, token, session, written) { evidence ->
                    ApiClient.postReminderCall(token, bookingId, outcome, rescheduledTo, evidence)
                }
                written?.let { WrittenContactMemo.record(item.leadId, it.channel) }
                // The card vanishing on its own is ambiguous - it looks identical to a
                // button that did nothing. Naming what was recorded is the feedback.
                statusMessage = OUTCOME_CONFIRMATIONS[outcome]
                stickyBookings = stickyBookings + bookingId
                reloadKey += 1
                if (openLeadAfter) onOpenLead(item.leadId)
            } catch (e: ApiException) {
                // The refusal survived the call-log sync and the retry, so there really is
                // no call - offer the written path instead of leaving the rep on a red line.
                val offer = e.writtenContactOffer.takeIf { written == null }
                if (offer != null) {
                    writtenContact = WrittenContactRequest(
                        clientName = item.leadName,
                        actionLabel = OUTCOME_ACTION_LABELS[outcome] ?: "النتيجة دي",
                        offer = offer,
                    ) { evidence -> submitBookingOutcome(item, outcome, rescheduledTo, evidence, openLeadAfter) }
                } else {
                    actionError = arabicErrorMessage(e, "مقدرناش نسجل المكالمة")
                }
            } catch (e: Exception) {
                actionError = arabicErrorMessage(e, "مقدرناش نسجل المكالمة")
            } finally {
                busyLeadId = null
            }
        }
    }

    /**
     * "تم الكشف" / "مجاش": whether the client actually turned up.
     *
     * Needs no call evidence - it reports what happened at the clinic, not a conversation -
     * so it goes straight up. The booking leaves 'scheduled' when it lands, which is why
     * the row is gone after the reload, exactly like a cancellation.
     */
    fun submitAttendance(item: FollowUpItem, attended: Boolean) {
        val token = session.token ?: return
        val bookingId = item.bookingId ?: return
        busyLeadId = item.leadId
        actionError = null
        scope.launch {
            try {
                val outcome = ApiClient.postBookingAttendance(token, bookingId, attended)
                statusMessage = OUTCOME_CONFIRMATIONS[outcome]
                    ?: if (attended) "اتسجل الكشف ✓" else "اتسجل إن العميل ماجاش ✓"
                reloadKey += 1
            } catch (e: Exception) {
                actionError = arabicErrorMessage(e, "مقدرناش نسجل نتيجة الحجز")
            } finally {
                busyLeadId = null
            }
        }
    }

    fun cancelReminder(item: FollowUpItem) {
        val token = session.token ?: return
        val reminderId = item.reminderId ?: return
        busyLeadId = item.leadId
        actionError = null
        scope.launch {
            try {
                // Server first: it is the record. Killing only the alarm would leave the
                // row alive and the next login would re-arm what the rep just dismissed.
                ApiClient.deleteReminder(token, reminderId)
                ReminderScheduler.cancel(context, item.leadId)
                statusMessage = "التذكير اتلغى ✓"
                reloadKey += 1
            } catch (e: Exception) {
                actionError = arabicErrorMessage(e, "مقدرناش نلغي التذكير")
            } finally {
                busyLeadId = null
            }
        }
    }

    /**
     * WhatsApp from a scheduled follow-up - for the client who does not pick up when their
     * time comes. Same message and same "sent" record as the leads list uses.
     */
    fun sendWhatsapp(item: FollowUpItem) {
        val token = session.token ?: return
        actionError = null
        scope.launch {
            try {
                // The chat only; the rep writes. Ready-made text lives on the lead screen.
                WhatsappApps.open(context, whatsappChatUrl(item.whatsappPhone ?: item.leadPhone), WhatsappApps.resolve(context, session))
                ApiClient.markWhatsappSent(token, item.leadId)
                statusMessage = "اتفتح واتساب ${item.leadName} ✓"
            } catch (e: Exception) {
                actionError = arabicErrorMessage(e, "مقدرناش نجهّز رسالة الواتساب، حاول تاني")
            }
        }
    }

    /**
     * WhatsApp from a booking card: the clinic's own "تذكير بالمعاد", already written out
     * with the day and the time of this appointment.
     *
     * A booking card has one message worth sending and the rep is sending it a dozen times
     * a morning, so it opens the message rather than an empty chat. Which of the clinic's
     * messages that is, is decided on the title - each clinic names its own - and a clinic
     * that has none, or none that reads as a reminder, falls back to the empty chat the
     * button opened before, with a line saying why.
     */
    fun sendBookingReminder(item: FollowUpItem) {
        val token = session.token ?: return
        actionError = null
        scope.launch {
            val messages = runCatching { ApiClient.getDoctorMessages(token, item.leadId).second }.getOrDefault(emptyList())
            val reminder = messages.firstOrNull { it.title.contains("تذكير") } ?: messages.firstOrNull { it.text.contains("بنذكّر") }
            val url = reminder?.whatsappUrl
            if (url == null) {
                WhatsappApps.open(context, whatsappChatUrl(item.whatsappPhone ?: item.leadPhone), WhatsappApps.resolve(context, session))
                statusMessage = if (messages.isEmpty()) {
                    "الدكتور ده مالوش رسايل جاهزة - اتفتح شات ${item.leadName} فاضي"
                } else {
                    "مفيش رسالة تذكير للدكتور ده - اتفتح شات ${item.leadName} فاضي"
                }
            } else {
                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                statusMessage = "اتفتح واتساب ${item.leadName} برسالة التذكير ✓"
            }
            runCatching { ApiClient.markWhatsappSent(token, item.leadId) }
            // The reminder message went out (or the chat opened for it): the booking says so,
            // and the appointment day's claim gate reads exactly that.
            item.bookingId?.let { id ->
                runCatching { ApiClient.markReminderMessage(token, id) }
                refresh()
            }
        }
    }

    /** "بعت الرسالة" by hand - a reminder sent from outside the app still counts. */
    fun markReminderMessage(item: FollowUpItem) {
        val token = session.token ?: return
        val id = item.bookingId ?: return
        scope.launch {
            try {
                ApiClient.markReminderMessage(token, id)
                statusMessage = "اتسجل إن رسالة التذكير اتبعتت لـ ${item.leadName} ✓"
                refresh()
            } catch (e: Exception) {
                actionError = arabicErrorMessage(e, "مقدرناش نسجل الرسالة")
            }
        }
    }

    /** The booking summary - the same template the dashboard's نسخ renders - onto the clipboard. */
    fun copyBookingSummary(item: FollowUpItem) {
        val token = session.token ?: return
        scope.launch {
            val text = runCatching { ApiClient.getMessage(token, item.leadId, "booking_summary")?.text }.getOrNull()
            statusMessage = if (!text.isNullOrBlank() && copyToClipboard(context, "booking", text)) {
                "تفاصيل حجز ${item.leadName} اتنسخت ✓"
            } else {
                "مفيش تفاصيل حجز للعميل ده"
            }
        }
    }

    fun copyBookingScript(item: FollowUpItem) {
        val token = session.token ?: return
        scope.launch {
            val text = bookingExtras[item.bookingId]?.scriptText?.takeIf { it.isNotBlank() }
                // Older bookings are not in /bookings/today, so the same admin-editable
                // template is fetched for the lead instead of leaving the button dead.
                ?: runCatching { ApiClient.getMessage(token, item.leadId, "reminder_call_script")?.text }.getOrNull()
            statusMessage = if (!text.isNullOrBlank() && copyToClipboard(context, "reminder", text)) {
                "نص التذكير اتنسخ ✓ — الصقه في واتساب أو ابعته لزميلك"
            } else {
                "مفيش نص للتذكير — راجع قالب «نص مكالمة التذكير» في الداشبورد"
            }
        }
    }

    CallPermissionDeniedDialog(visible = callPermission.denied, onDismiss = callPermission.dismissDenied)

    confirmCancelReminder?.let { item ->
        AlertDialog(
            onDismissRequest = { confirmCancelReminder = null },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text("تلغي التذكير؟") },
            text = { Text("تذكير ${item.leadName} هيتشال من السيستم ومش هيرن على الموبايل. تقدر تعمل تذكير جديد في أي وقت.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmCancelReminder = null
                    cancelReminder(item)
                }) { Text("إلغاء التذكير", color = DashboardPalette.Destructive) }
            },
            dismissButton = {
                TextButton(onClick = { confirmCancelReminder = null }) { Text("رجوع", color = DashboardPalette.MutedForeground) }
            },
        )
    }

    confirmCancelBooking?.let { item ->
        AlertDialog(
            onDismissRequest = { confirmCancelBooking = null },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text("ألغى الحجز؟") },
            text = { Text("حجز ${item.leadName} هيتلغي من السيستم وهيختفي من الحجوزات. مفيش رجوع من الخطوة دي.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmCancelBooking = null
                    submitBookingOutcome(item, "reminder_cancelled")
                }) { Text("ألغى الحجز", color = DashboardPalette.Destructive) }
            },
            dismissButton = {
                TextButton(onClick = { confirmCancelBooking = null }) { Text("رجوع", color = DashboardPalette.MutedForeground) }
            },
        )
    }

    confirmAttendance?.let { (item, attended) ->
        AlertDialog(
            onDismissRequest = { confirmAttendance = null },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text(if (attended) "تم الكشف؟" else "العميل ماجاش؟") },
            text = {
                Text(
                    if (attended) {
                        "معناها إن ${item.leadName} راح العيادة فعلاً واتكشف عليه. " +
                            "ده بيتسجل باسمك وبيبان في صفحة العيادة وفي الداشبورد، ومفيش رجوع منه من الموبايل."
                    } else {
                        "معناها إن ${item.leadName} ماجاش في ميعاده. " +
                            "ده بيتسجل باسمك وبيبان في صفحة العيادة وفي الداشبورد، ومفيش رجوع منه من الموبايل."
                    },
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmAttendance = null
                    submitAttendance(item, attended)
                }) {
                    Text(
                        if (attended) "أيوه، اتكشف عليه" else "أيوه، ماجاش",
                        color = if (attended) DashboardPalette.Success else DashboardPalette.Destructive,
                    )
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmAttendance = null }) { Text("رجوع", color = DashboardPalette.MutedForeground) }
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

    Column(modifier = Modifier.fillMaxSize().background(DashboardPalette.Background).padding(horizontal = 20.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 20.dp, bottom = 16.dp)) {
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(CircleShape)
                    .background(DashboardPalette.SurfaceAlt)
                    .clickable(role = Role.Button, onClick = onBack),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    Icons.AutoMirrored.Filled.ArrowForward,
                    contentDescription = "رجوع",
                    tint = DashboardPalette.Foreground,
                    modifier = Modifier.size(18.dp),
                )
            }
            Column(modifier = Modifier.padding(start = 12.dp)) {
                Text("المتابعات", color = DashboardPalette.Foreground, fontWeight = FontWeight.ExtraBold, fontSize = 22.sp)
                // The subtitle names the filter in force. On an undated tab there is none,
                // so it says what the list actually is instead of naming a day it ignores.
                Text(
                    when {
                        tab.dated -> filterSubtitle(filter, explicitDay)
                        tab == FollowUpTab.PLAN -> "دوّر على الحالة وقول بدأت ولا لأ"
                        else -> "اللي مستني دلوقتي"
                    },
                    color = DashboardPalette.MutedForeground,
                    fontSize = 12.sp,
                )
            }
        }

        TabStrip(
            selected = tab,
            countOf = {
                when (it) {
                    FollowUpTab.EXAMINED -> planPending
                    FollowUpTab.PLAN -> null
                    else -> states[it]?.dataOrNull?.size
                }
            },
            onSelect = { tabIndex = it.ordinal },
        )

        // Only the dated tabs get the chips. Offering them on the state tabs was worse than
        // clutter: they were live controls over a question that has no date in it.
        if (tab.dated) {
            FilterStrip(
                selected = filter,
                onSelect = { picked ->
                    if (picked == DateFilter.DAY) {
                        pickDay(context, explicitDay) { epochDay ->
                            explicitDay = epochDay
                            filterName = DateFilter.DAY.name
                        }
                    } else {
                        filterName = picked.name
                    }
                },
            )
        }
        // The bookings tab alone carries a second date, so it alone gets a second strip.
        if (tab == FollowUpTab.BOOKINGS) {
            BookedStrip(selected = bookedFilter, onSelect = { bookedName = it.name })
            val bookingRows = states[FollowUpTab.BOOKINGS]?.dataOrNull.orEmpty()
            UnreachedStrip(
                unreachedOn = unreachedOn && !passedOn,
                passedOn = passedOn,
                ordinaryCount = bookingRows.count { !it.unreachedPending && !it.visitPassed },
                unreachedCount = bookingRows.count { it.unreachedPending && !it.visitPassed },
                passedCount = (passedInRange as? LoadState.Data)?.value?.size ?: 0,
                onSelect = { unreachedOn = it; passedOn = false; passedPicked = true; stickyBookings = emptySet() },
                onSelectPassed = { passedOn = true; passedPicked = true; stickyBookings = emptySet() },
            )
        }

        if (dueOnlyOn) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 8.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(DashboardPalette.SurfaceAlt)
                    .clickable(role = Role.Button) { dueOnlyOn = false }
                    .padding(horizontal = 12.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("بيعرض اللي جه وقته بس", color = DashboardPalette.Foreground, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                Text("اعرض الكل", color = DashboardPalette.Primary, fontSize = 12.sp)
            }
        }

        if (!hasCallLog) {
            CallLogPermissionNotice(
                onRequest = { callLogPermissionLauncher.launch(Manifest.permission.READ_CALL_LOG) },
                modifier = Modifier.padding(top = 12.dp),
            )
        }

        InlineError(actionError)
        statusMessage?.let {
            Text(it, color = DashboardPalette.Primary, fontSize = 12.sp, modifier = Modifier.padding(vertical = 4.dp))
        }

        if (tab == FollowUpTab.EXAMINED) {
            PlanFollowUpsPanel(
                session = session,
                onOpenLead = onOpenLead,
                onCall = { call(it) },
                onCounts = { planPending = it.pending },
            )
        } else if (tab == FollowUpTab.PLAN) {
            PlanStartPanel(
                session = session,
                onOpenLead = onOpenLead,
                onCounts = { planPending = it.pending },
            )
        } else if (tab == FollowUpTab.BOOKINGS && passedOn) {
            PassedVisitsPanel(
                state = passedInRange,
                query = passedQuery,
                onQuery = { passedQuery = it },
                busyLeadId = busyLeadId,
                onRetry = { refresh() },
                onOpen = { onOpenLead(it.leadId) },
                onCall = { call(it.leadPhone) },
                onWhatsapp = { item ->
                    // The chat only: the rep opens it to read what the client wrote - came,
                    // cancelled, moved - not to send anything.
                    runCatching {
                        WhatsappApps.open(context, whatsappChatUrl(item.whatsappPhone ?: item.leadPhone), WhatsappApps.resolve(context, session))
                    }.onFailure { actionError = arabicErrorMessage(it, "مقدرناش نفتح واتساب") }
                },
                onAttendance = { item, attended -> confirmAttendance = item to attended },
                onCancel = { confirmCancelBooking = it },
                onReschedule = { item ->
                    pickFollowUpDateTime(context) { millis ->
                        val local = Instant.ofEpochMilli(millis).atZone(ZoneId.systemDefault()).toLocalDateTime()
                        submitBookingOutcome(item, "reminder_rescheduled", local.format(RESCHEDULE_FORMAT), openLeadAfter = true)
                    }
                },
            )
        } else Box(modifier = Modifier.fillMaxSize().padding(top = 8.dp)) {
            when (val s = states[tab] ?: LoadState.Loading) {
                LoadState.Loading -> CircularProgressIndicator(
                    modifier = Modifier.align(Alignment.Center),
                    color = DashboardPalette.Primary,
                )
                is LoadState.Error -> ErrorView(message = s.messageAr, onRetry = { refresh() })
                LoadState.Empty -> EmptyView(tab.emptyAr)
                is LoadState.Data -> {
                  // The bookings tab is two lists over one load: the ordinary bookings, and
                  // the ones whose reminder call nobody answered.
                  val inUnreached = tab == FollowUpTab.BOOKINGS && unreachedOn
                  // A visit gone past with no result is in the third list, not in either of these.
                  val rows = if (tab == FollowUpTab.BOOKINGS) {
                      s.value.filter { (!it.visitPassed && it.unreachedPending == inUnreached) || it.bookingId in stickyBookings && !inUnreached }
                  } else {
                      s.value
                  }
                  if (rows.isEmpty()) EmptyView(if (inUnreached) "مفيش حجوزات مردّتش - كله اتكلم" else tab.emptyAr)
                  else if (dueOnlyOn && rows.none { dueNow(tab, it) || it.bookingId in stickyBookings }) EmptyView("مفيش حاجة جه وقتها في التبويب ده") else LazyColumn(
                    state = if (inUnreached) unreachedListState else listStates[tab.ordinal],
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(bottom = 24.dp),
                ) {
                    val visible = if (dueOnlyOn) rows.filter { dueNow(tab, it) || it.bookingId in stickyBookings } else rows
                    items(visible, key = { it.leadId.toString() + "/" + (it.reminderId ?: it.bookingId ?: 0) }) { item ->
                        val busy = busyLeadId == item.leadId
                        when (tab) {
                            FollowUpTab.SCHEDULED -> ScheduledRow(
                                item = item,
                                busy = busy,
                                onCall = { call(item.leadPhone) },
                                onCallAlt = { item.altPhone?.let { call(it) } },
                                onWhatsapp = { sendWhatsapp(item) },
                                onOpen = { onOpenLead(item.leadId) },
                                onCancel = { confirmCancelReminder = item },
                            )
                            FollowUpTab.BOOKINGS -> BookingRow(
                                item = item,
                                extra = item.bookingId?.let { bookingExtras[it] },
                                onOpen = { onOpenLead(item.leadId) },
                                onCopySummary = { copyBookingSummary(item) },
                                busy = busy,
                                onCall = { call(item.leadPhone) },
                                onCallAlt = { item.altPhone?.let { call(it) } },
                                onWhatsapp = { sendBookingReminder(item) },
                                onCopy = { copyBookingScript(item) },
                                onOutcome = { outcome ->
                                    if (outcome == "reminder_cancelled") confirmCancelBooking = item
                                    else submitBookingOutcome(item, outcome)
                                },
                                onAttendance = { attended -> confirmAttendance = item to attended },
                                onRenameCase = { renameCase = item },
                                onMessageSent = { markReminderMessage(item) },
                                onReschedule = {
                                    pickFollowUpDateTime(context) { millis ->
                                        // The server stores scheduled_for as Cairo wall
                                        // time, so the picked local moment is written as
                                        // wall-clock digits, not converted to UTC.
                                        val local = Instant.ofEpochMilli(millis)
                                            .atZone(ZoneId.systemDefault())
                                            .toLocalDateTime()
                                        submitBookingOutcome(item, "reminder_rescheduled", local.format(RESCHEDULE_FORMAT))
                                    }
                                },
                            )
                            FollowUpTab.EXAMINED -> ExaminedRow(
                                item = item,
                                onOpen = { onOpenLead(item.leadId) },
                                onCopySummary = { copyBookingSummary(item) },
                            )
                            // Draws its own panel above; this list never holds its rows.
                            FollowUpTab.PLAN -> Unit
                            FollowUpTab.UNTOUCHED -> LeadFollowUpRow(
                                item = item,
                                onCall = { call(item.leadPhone) },
                                onCallAlt = { item.altPhone?.let { call(it) } },
                                onWhatsapp = { sendWhatsapp(item) },
                                onOpen = { onOpenLead(item.leadId) },
                            )
                        }
                    }
                  }
                }
            }
        }
    }
}

/**
 * Whether an item is due right now. A reminder: its time has passed. A booking: today or
 * earlier, and no reminder call logged yet. The two state tabs list only what is owed, so
 * everything on them is due.
 */
private fun dueNow(tab: FollowUpTab, item: FollowUpItem): Boolean = when (tab) {
    FollowUpTab.SCHEDULED -> runCatching { Instant.parse(item.at.replace(' ', 'T') + "Z") <= Instant.now() }.getOrDefault(true)
    // Due: the reminder call's time has come (a day before the visit) and no call yet; or
    // today's confirmed client still owed the message.
    // مردّش is not a reminder made: the booking stays due until someone answers.
    FollowUpTab.BOOKINGS -> ((item.reminderCallAt == null || item.reminderOutcome == "reminder_no_answer") && (item.reminderLate || (item.reminderDueAt ?: "9999") <= cairoWallNow())) ||
        (item.reminderMessageAt == null && item.reminderOutcome == "reminder_confirmed" && item.at.take(10) == LocalDate.now(ZoneId.of("Africa/Cairo")).toString())
    // A visit that happened asks for nothing.
    FollowUpTab.EXAMINED -> false
    else -> true
}

/** Cairo wall time now as 'YYYY-MM-DD HH:MM', the shape scheduled_for and reminderDueAt use. */
private fun cairoWallNow(): String =
    java.time.ZonedDateTime.now(ZoneId.of("Africa/Cairo")).format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"))

private fun filterSubtitle(filter: DateFilter, explicitDay: Long): String = when (filter) {
    DateFilter.DAY -> if (explicitDay < 0) DateFilter.ALL.label else LocalDate.ofEpochDay(explicitDay).let {
        "%02d/%02d".format(it.dayOfMonth, it.monthValue)
    }
    else -> filter.label
}

/** Native date picker, seeded with whatever day is already chosen. */
private fun pickDay(
    context: android.content.Context,
    current: Long,
    onPicked: (Long) -> Unit,
) {
    val start = if (current >= 0) LocalDate.ofEpochDay(current) else LocalDate.now(CAIRO_ZONE)
    android.app.DatePickerDialog(
        context,
        { _, year, month, day -> onPicked(LocalDate.of(year, month + 1, day).toEpochDay()) },
        start.year,
        start.monthValue - 1,
        start.dayOfMonth,
    ).also {
        // Deliberately no minDate: these lists are past *and* future, and the commonest
        // question a rep has is about a day that already happened.
        it.datePicker.maxDate = Calendar.getInstance().apply { add(Calendar.YEAR, 1) }.timeInMillis
    }.show()
}

@Composable
private fun TabStrip(
    selected: FollowUpTab,
    countOf: (FollowUpTab) -> Int?,
    onSelect: (FollowUpTab) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for (t in FollowUpTab.values()) {
            val isSelected = t == selected
            val count = countOf(t)
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(if (isSelected) DashboardPalette.Primary else DashboardPalette.SurfaceAlt)
                    .pressScale()
                    .clickable(role = Role.Tab) { onSelect(t) }
                    .padding(horizontal = 14.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    t.label,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (isSelected) DashboardPalette.PrimaryForeground else DashboardPalette.MutedForeground,
                )
                // Absent while the list is still loading rather than a placeholder zero -
                // "0" and "not known yet" are different answers.
                if (count != null) {
                    Box(
                        modifier = Modifier
                            .padding(start = 6.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .background(
                                if (isSelected) Color.White.copy(alpha = 0.22f)
                                else DashboardPalette.Surface,
                            )
                            .padding(horizontal = 7.dp, vertical = 1.dp),
                    ) {
                        Text(
                            count.toString(),
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            color = if (isSelected) DashboardPalette.PrimaryForeground else DashboardPalette.Primary,
                        )
                    }
                }
            }
        }
    }
}

/** The three lists inside the bookings tab, each with how many it holds. */
@Composable
private fun UnreachedStrip(
    unreachedOn: Boolean,
    passedOn: Boolean,
    ordinaryCount: Int,
    unreachedCount: Int,
    passedCount: Int,
    onSelect: (Boolean) -> Unit,
    onSelectPassed: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(bottom = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        for ((isUnreached, label) in listOf(false to "الحجوزات ($ordinaryCount)", true to "اللي مردّش ($unreachedCount)")) {
            val isSelected = !passedOn && isUnreached == unreachedOn
            Box(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(12.dp))
                    .background(if (isSelected) DashboardPalette.Surface else DashboardPalette.SurfaceAlt)
                    .clickable(role = Role.Button) { onSelect(isUnreached) }
                    .padding(vertical = 9.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    fontSize = 13.sp,
                    fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal,
                    color = when {
                        isSelected -> DashboardPalette.Primary
                        isUnreached && unreachedCount > 0 -> DashboardPalette.Warning
                        else -> DashboardPalette.MutedForeground
                    },
                )
            }
        }
        Box(
            modifier = Modifier
                .weight(1f)
                .clip(RoundedCornerShape(12.dp))
                .background(if (passedOn) DashboardPalette.Surface else DashboardPalette.SurfaceAlt)
                .clickable(role = Role.Button) { onSelectPassed() }
                .padding(vertical = 9.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                "عدّى ميعادها ($passedCount)",
                fontSize = 13.sp,
                fontWeight = if (passedOn) FontWeight.Bold else FontWeight.Normal,
                color = when {
                    passedOn -> DashboardPalette.Primary
                    passedCount > 0 -> DashboardPalette.Destructive
                    else -> DashboardPalette.MutedForeground
                },
            )
        }
    }
}

/**
 * "عدّى ميعادها": visits whose time is two hours gone with nothing saying whether the client
 * came (owner, 2026-09-22). Only the four things that can be true of such a visit - it
 * happened, it did not, it moved, it was called off - and a search over the list, since the
 * clinic reads out names and numbers, not the order they were booked in. These hold "مفيش
 * شغل" until each has its answer.
 */
@Composable
private fun PassedVisitsPanel(
    state: LoadState<List<FollowUpItem>>,
    query: String,
    onQuery: (String) -> Unit,
    busyLeadId: Int?,
    onRetry: () -> Unit,
    onOpen: (FollowUpItem) -> Unit,
    onCall: (FollowUpItem) -> Unit,
    onWhatsapp: (FollowUpItem) -> Unit,
    onAttendance: (FollowUpItem, Boolean) -> Unit,
    onCancel: (FollowUpItem) -> Unit,
    onReschedule: (FollowUpItem) -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize()) {
        OutlinedTextField(
            value = query,
            onValueChange = { onQuery(it.take(60)) },
            label = { Text("دوّر بالاسم أو الرقم أو اسم الحالة أو الدكتور") },
            singleLine = true,
            trailingIcon = if (query.isNotBlank()) {
                { TextButton(onClick = { onQuery("") }) { Text("✕", color = DashboardPalette.MutedForeground) } }
            } else {
                null
            },
            colors = formFieldColors(),
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 4.dp),
        )
        Text(
            "الحجوزات دي عدّى ميعادها ومحدش قال العميل راح ولا لأ. حجوزات امبارح وقبلها بتمنع «مفيش شغل» لحد ما تتسجل؛ حجوزات النهارده سجّلها لما تعرف من العيادة.",
            fontSize = 11.sp,
            color = DashboardPalette.MutedForeground,
            modifier = Modifier.padding(bottom = 6.dp),
        )
        Box(modifier = Modifier.fillMaxSize()) {
            when (state) {
                LoadState.Loading -> CircularProgressIndicator(modifier = Modifier.align(Alignment.Center), color = DashboardPalette.Primary)
                is LoadState.Error -> ErrorView(message = state.messageAr, onRetry = onRetry)
                LoadState.Empty -> EmptyView("مفيش حجوزات عدّى ميعادها من غير تسجيل ✓")
                is LoadState.Data -> {
                    val q = query.trim()
                    val digits = q.filter { it.isDigit() }.trimStart('0')
                    val rows = if (q.isEmpty()) state.value else state.value.filter { item ->
                        listOfNotNull(item.leadName, item.caseName, item.doctorName, item.altName, item.notes, item.bookingNotes)
                            .any { it.contains(q, ignoreCase = true) } ||
                            (digits.length >= 4 && listOfNotNull(item.leadPhone, item.whatsappPhone, item.altPhone).any { it.contains(digits) })
                    }
                    if (rows.isEmpty()) {
                        EmptyView("مفيش حجز بالاسم أو الرقم ده")
                    } else {
                        LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(bottom = 24.dp)) {
                            items(rows, key = { "passed/" + (it.bookingId ?: it.leadId) }) { item ->
                                PassedVisitRow(
                                    item = item,
                                    busy = busyLeadId == item.leadId,
                                    onOpen = { onOpen(item) },
                                    onCall = { onCall(item) },
                                    onWhatsapp = { onWhatsapp(item) },
                                    onAttendance = { attended -> onAttendance(item, attended) },
                                    onCancel = { onCancel(item) },
                                    onReschedule = { onReschedule(item) },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PassedVisitRow(
    item: FollowUpItem,
    busy: Boolean,
    onOpen: () -> Unit,
    onCall: () -> Unit,
    onWhatsapp: () -> Unit,
    onAttendance: (Boolean) -> Unit,
    onCancel: () -> Unit,
    onReschedule: () -> Unit,
) {
    FollowUpCard(onClick = onOpen, outcomeTint = if (item.resultOverdue) DashboardPalette.Destructive else DashboardPalette.Warning) {
        CardHeader(item.leadName, item.leadPhone, "كان " + formatWallClockStamp(item.at))
        if (!item.resultOverdue) {
            Text("النهارده — سجّله لما تعرف من العيادة", fontSize = 11.sp, color = DashboardPalette.Warning)
        }
        Text(
            listOfNotNull(item.doctorName, item.serviceName).joinToString(" — ").ifBlank { "حجز" },
            fontSize = 12.sp,
            color = DashboardPalette.MutedForeground,
        )
        item.caseName?.takeIf { it.isNotBlank() && it != item.leadName }?.let {
            Text("اسم الحالة: $it", fontSize = 12.sp, color = DashboardPalette.Foreground)
        }
        item.reminderOutcome?.let { outcome ->
            val label = when (outcome) {
                "reminder_confirmed" -> "مكالمة التذكير: أكّد"
                "reminder_no_answer" -> "مكالمة التذكير: مردّش"
                else -> null
            }
            label?.let { Text(it, fontSize = 11.sp, color = DashboardPalette.MutedForeground) }
        }
        if (busy) {
            CircularProgressIndicator(color = DashboardPalette.Primary, modifier = Modifier.size(22.dp))
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                QuietPill("تم الكشف", modifier = Modifier.weight(1f), tint = DashboardPalette.Success) { onAttendance(true) }
                QuietPill("مجاش", modifier = Modifier.weight(1f), tint = DashboardPalette.Warning) { onAttendance(false) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                QuietPill("اتصل", modifier = Modifier.weight(1f), tint = DashboardPalette.Primary, onClick = onCall)
                QuietPill("واتساب", modifier = Modifier.weight(1f), tint = DashboardPalette.Success, onClick = onWhatsapp)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                QuietPill("اتأجل", modifier = Modifier.weight(1f), onClick = onReschedule)
                QuietPill("اتلغى", modifier = Modifier.weight(1f), tint = DashboardPalette.Destructive, onClick = onCancel)
            }
        }
    }
}

@Composable
private fun BookedStrip(selected: BookedFilter, onSelect: (BookedFilter) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(bottom = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for (f in BookedFilter.values()) {
            val isSelected = f == selected
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(if (isSelected) DashboardPalette.Surface else Color.Transparent)
                    .clickable(role = Role.Button) { onSelect(f) }
                    .padding(horizontal = 12.dp, vertical = 7.dp),
            ) {
                Text(
                    f.label,
                    fontSize = 12.sp,
                    fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (isSelected) DashboardPalette.Primary else DashboardPalette.MutedForeground,
                )
            }
        }
    }
}

@Composable
private fun FilterStrip(selected: DateFilter, onSelect: (DateFilter) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(bottom = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for (f in DateFilter.values()) {
            val isSelected = f == selected
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(if (isSelected) DashboardPalette.Surface else Color.Transparent)
                    .clickable(role = Role.Button) { onSelect(f) }
                    .padding(horizontal = 12.dp, vertical = 7.dp),
            ) {
                Text(
                    f.label,
                    fontSize = 12.sp,
                    fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (isSelected) DashboardPalette.Primary else DashboardPalette.MutedForeground,
                )
            }
        }
    }
}

/**
 * How a booking whose reminder call is done reads afterwards.
 *
 * The call used to leave nothing behind but the absence of buttons, so a rep going back
 * over the day could not tell who confirmed from who did not answer - "أنا مش عارفة فلانة
 * أجلت ولا أكدت ولا لغت". The server has stored the outcome all along.
 *
 * أجّل is missing on purpose: rescheduling clears the reminder call, because the new date
 * needs its own, so that card is genuinely waiting again rather than settled.
 */
private data class SettledOutcome(val label: String, val tint: Color)

@Composable
private fun settledOutcomeOf(outcome: String?): SettledOutcome? = when (outcome) {
    "reminder_confirmed" -> SettledOutcome("أكّد الميعاد", DashboardPalette.Success)
    "reminder_no_answer" -> SettledOutcome("مردّش - كلّمه تاني", DashboardPalette.Warning)
    "reminder_cancelled" -> SettledOutcome("ألغى الميعاد", DashboardPalette.Destructive)
    "reminder_rescheduled" -> SettledOutcome("أجّل الميعاد", DashboardPalette.Primary)
    // The call is logged with no outcome stored: older rows, and any outcome added later.
    else -> null
}

@Composable
@OptIn(ExperimentalFoundationApi::class)
private fun FollowUpCard(
    onClick: (() -> Unit)? = null,
    onLongClick: (() -> Unit)? = null,
    // What the card was settled as, painted as an edge rather than a fill: a rep scrolling
    // back over a day they already worked needs to tell a client who confirmed from one who
    // did not answer without reading every line. A fill would have swallowed the pills,
    // which are painted in SurfaceAlt.
    outcomeTint: Color? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(DashboardPalette.Surface)
            .then(
                if (outcomeTint != null) {
                    Modifier.border(1.5.dp, outcomeTint.copy(alpha = 0.55f), RoundedCornerShape(16.dp))
                } else {
                    Modifier
                },
            )
            // A tap on the card, where one is offered, opens what the card is about; a long
            // press, where one is offered, copies it. The pills on the card take their own taps.
            .then(
                if (onClick != null || onLongClick != null) {
                    Modifier.combinedClickable(onClick = onClick ?: {}, onLongClick = onLongClick)
                } else {
                    Modifier
                },
            )
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        content = content,
    )
}

private val ARABIC_WEEKDAYS = mapOf(
    DayOfWeek.SATURDAY to "السبت",
    DayOfWeek.SUNDAY to "الأحد",
    DayOfWeek.MONDAY to "الاتنين",
    DayOfWeek.TUESDAY to "التلات",
    DayOfWeek.WEDNESDAY to "الأربع",
    DayOfWeek.THURSDAY to "الخميس",
    DayOfWeek.FRIDAY to "الجمعة",
)

/** "الأحد 07/09 · 3:00 م" - a UTC stamp as the Cairo moment it names, weekday first. */
private fun followUpMoment(stamp: String): String {
    val millis = parseUtcStampMillis(stamp) ?: return stamp
    val z = Instant.ofEpochMilli(millis).atZone(CAIRO_ZONE)
    val day = ARABIC_WEEKDAYS[z.dayOfWeek] ?: ""
    val date = "%02d/%02d".format(z.dayOfMonth, z.monthValue)
    return "$day $date · ${arabicClock(z.hour, z.minute)}"
}

@Composable
private fun CardHeader(name: String, phone: String, trailing: String) {
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(modifier = Modifier.weight(1f)) {
            Text(name, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Foreground)
            Text(phone, fontSize = 12.sp, color = DashboardPalette.MutedForeground)
        }
        Text(trailing, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Primary)
    }
}

@Composable
private fun PrimaryPill(label: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(999.dp))
            .background(Brush.linearGradient(listOf(DashboardPalette.Primary, DashboardPalette.PrimaryGradientEnd)))
            .pressScale()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.PrimaryForeground)
    }
}

@Composable
private fun QuietPill(label: String, modifier: Modifier = Modifier, tint: Color = DashboardPalette.Foreground, onClick: () -> Unit) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(999.dp))
            .background(DashboardPalette.SurfaceAlt)
            .pressScale()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = tint)
    }
}

@Composable
private fun ScheduledRow(
    item: FollowUpItem,
    busy: Boolean,
    onCall: () -> Unit,
    onCallAlt: () -> Unit,
    onWhatsapp: () -> Unit,
    onOpen: () -> Unit,
    onCancel: () -> Unit,
) {
    FollowUpCard {
        // remind_at is UTC - rendered in Cairo, unlike the booking row below.
        CardHeader(item.leadName, item.leadPhone, formatUtcStampInCairo(item.at))
        // The moment the rep promised, spelled out: the day of the week, the date and the
        // time. The header's corner stamp is a glance; this is what they read when they
        // are deciding whether to call now.
        Text(
            "معاد المتابعة: ${followUpMoment(item.at)}",
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            color = DashboardPalette.Primary,
        )
        // The system's own next-day call says why it is here (owner, 2026-09-29).
        item.reminderReasonLabel?.let {
            Text(it, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Warning)
        }
        // Whose name the booking was under (owner, 2026-10-06), so the call can say it.
        item.caseName?.takeIf { it.isNotBlank() }?.let {
            Text("الحجز كان باسم: $it", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Foreground)
        }
        if (item.doctorName != null || item.serviceName != null) {
            Text(
                listOfNotNull(item.doctorName, item.serviceName).joinToString(" — "),
                fontSize = 12.sp,
                color = DashboardPalette.MutedForeground,
            )
        }
        LeadExtras(item)
        if (busy) {
            CircularProgressIndicator(color = DashboardPalette.Primary, modifier = Modifier.size(22.dp))
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                PrimaryPill("اتصل", modifier = Modifier.weight(1f), onClick = onCall)
                // The way to reach a client who does not answer when their time comes.
                QuietPill("واتساب", modifier = Modifier.weight(1f), tint = DashboardPalette.Success, onClick = onWhatsapp)
            }
            if (!item.altPhone.isNullOrBlank()) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    QuietPill("اتصل بالرقم التاني", modifier = Modifier.weight(1f), tint = DashboardPalette.Primary, onClick = onCallAlt)
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                QuietPill("افتح الليد", modifier = Modifier.weight(1f), onClick = onOpen)
                QuietPill(
                    "إلغاء التذكير",
                    modifier = Modifier.weight(1f),
                    tint = DashboardPalette.Destructive,
                    onClick = onCancel,
                )
            }
        }
    }
}

@Composable
private fun BookingRow(
    item: FollowUpItem,
    extra: ReminderBooking?,
    busy: Boolean,
    onCall: () -> Unit,
    onCallAlt: () -> Unit,
    onWhatsapp: () -> Unit,
    onCopy: () -> Unit,
    onCopySummary: () -> Unit,
    onOpen: () -> Unit,
    onOutcome: (String) -> Unit,
    /** true: تم الكشف. false: مجاش. */
    onAttendance: (Boolean) -> Unit,
    onReschedule: () -> Unit,
    onRenameCase: () -> Unit,
    onMessageSent: () -> Unit,
) {
    // The reminder call is logged, so this row reads as settled - but it is not closed.
    //
    // It used to drop أكّد / مردّش / أجّل once a call was recorded, on the reasoning that a
    // second أكّد would write a second record for one call. That reasoning was wrong, and
    // its own exception proved it: ألغى was kept because "a client cancelling after the
    // confirmation call is a new fact". So is a client who did not answer and then rang
    // back to confirm - which is an ordinary morning - and the rep had no way to record it.
    // Two calls happened; two records is right. The server never refused this: it takes any
    // outcome while the booking is still scheduled, and the evidence guard already stops an
    // outcome nobody made a call for.
    //
    // So every button is offered in every state now. What changes with [done] is emphasis,
    // not what is possible: the gradient means "the thing to do next", and a card whose
    // call is made is no longer asking for one.
    val done = item.reminderCallAt != null
    val settled = if (done) settledOutcomeOf(item.reminderOutcome) else null
    // The card itself is the way to the lead: a tap anywhere off the pills opens the lead
    // screen, with the whole history and every action the lead screen offers.
    FollowUpCard(onClick = onOpen, onLongClick = onCopySummary, outcomeTint = settled?.tint) {
        // scheduled_for is ALREADY Cairo wall time. Converting it here would move every
        // appointment in the list by three hours.
        CardHeader(item.leadName, item.leadPhone, formatWallClockStamp(item.at))
        Text(
            listOfNotNull(item.doctorName, item.serviceName).joinToString(" — ").ifBlank { "حجز" },
            fontSize = 12.sp,
            color = DashboardPalette.MutedForeground,
        )
        // A rep covering for an absent colleague needs to know this is not their own
        // booking before they open the call.
        if (extra?.isReassigned == true) {
            Text(
                "محوّل من ${extra.bookedByName}",
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = DashboardPalette.Warning,
            )
        }
        // The case's name, and the way to fix it wherever it shows (owner, 2026-09-13): a
        // name misheard on the call is corrected here, not by ringing the dashboard.
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.clickable(role = Role.Button) { onRenameCase() },
        ) {
            Text(
                "الحالة: ${item.caseName?.takeIf { it != item.leadName } ?: item.leadName}",
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = DashboardPalette.Foreground,
            )
            Icon(Icons.Default.Edit, contentDescription = "عدّل اسم الحالة", tint = DashboardPalette.MutedForeground, modifier = Modifier.padding(start = 6.dp).size(12.dp))
        }
        item.bookingNotes?.let {
            Text(it, fontSize = 11.sp, color = DashboardPalette.MutedForeground)
        }
        LeadExtras(item)
        // When the reminder call is due - a day before, at the visit's time - and whether it
        // is late; then whether the message went out. Both are the owner's rules (2026-09-15).
        if ((item.reminderCallAt == null || item.reminderOutcome == "reminder_no_answer") && item.reminderDueAt != null) {
            Text(
                if (item.reminderLate) "⚠ مكالمة التذكير اتأخرت - كانت ${formatWallClockStamp(item.reminderDueAt)}"
                else "مكالمة التذكير: ${formatWallClockStamp(item.reminderDueAt)}",
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (item.reminderLate) DashboardPalette.Destructive else DashboardPalette.MutedForeground,
            )
        }
        // "اللي مردّش": what is left of the second try, or that it is done.
        if (item.unreachedPending) {
            val rung = item.noAnswerCount >= 2
            Text(
                "مردّش - المحاولة التانية: " +
                    (if (rung) "الرنّة ✓" else "رنّ عليه مرة كمان ودوس مردّش لو مردّش") + " · " +
                    (if (item.unreachedMessageSent) "الواتس ✓" else "ابعتله واتس"),
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = DashboardPalette.Warning,
            )
        } else if (item.reminderOutcome == "reminder_no_answer" && item.noAnswerCount >= 2) {
            Text(
                "مردّش: اترن عليه مرتين واتبعتله واتس ✓",
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = DashboardPalette.MutedForeground,
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (item.reminderMessageAt != null) {
                Text("📨 رسالة التذكير اتبعتت ✓", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Success)
            } else {
                Text(
                    "📨 بعت رسالة التذكير؟ علّم هنا",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = DashboardPalette.Primary,
                    modifier = Modifier.clickable(role = Role.Button) { onMessageSent() },
                )
            }
        }
        // Naming when it was called is the point: "اتصلت به ولا لأ" is the one thing the
        // rep is checking when they scroll a day they already worked. reminder_call_at is
        // UTC, like remind_at - unlike the appointment time above it.
        item.reminderCallAt?.let { at ->
            Text(
                // Naming the outcome, not just the fact of the call: "اتعملت ✓" answered
                // "did I call her?" and left "and what did she say?" unanswered, which is
                // the question a second pass over the day is actually asking.
                "${settled?.label ?: "مكالمة التذكير اتعملت"} ✓ · ${formatUtcStampInCairo(at)}",
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = settled?.tint ?: DashboardPalette.Success,
            )
        }
        if (busy) {
            CircularProgressIndicator(color = DashboardPalette.Primary, modifier = Modifier.size(22.dp))
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                // The one thing [done] changes: a card whose call is made stops asking for
                // one. Ringing again is still there, just no longer shouting.
                if (done) {
                    QuietPill("اتصل", modifier = Modifier.weight(1f), tint = DashboardPalette.Primary, onClick = onCall)
                } else {
                    PrimaryPill("اتصل", modifier = Modifier.weight(1f), onClick = onCall)
                }
                QuietPill("نسخ النص", modifier = Modifier.weight(1f), onClick = onCopy)
            }
            ReachRow(item, onCallAlt = onCallAlt, onWhatsapp = onWhatsapp)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                QuietPill("أكّد", modifier = Modifier.weight(1f), tint = DashboardPalette.Success) { onOutcome("reminder_confirmed") }
                QuietPill("مردّش", modifier = Modifier.weight(1f)) { onOutcome("reminder_no_answer") }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                QuietPill("أجّل", modifier = Modifier.weight(1f), onClick = onReschedule)
                QuietPill("ألغى", modifier = Modifier.weight(1f), tint = DashboardPalette.Destructive) { onOutcome("reminder_cancelled") }
            }
            AttendanceRow(onAttendance)
        }
    }
}

/**
 * What happened at the clinic, as opposed to what happened on the phone.
 *
 * On both halves of the card, and on purpose: the ordinary day is a reminder call in the
 * morning and the visit in the afternoon, so a booking whose call is already logged is
 * exactly the one whose attendance is about to be. Both open a confirmation - this is the
 * one pair of buttons here that says a visit did or did not happen, and the clinic's own
 * page shows what the rep taps.
 */
@Composable
private fun AttendanceRow(onAttendance: (Boolean) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        QuietPill("تم الكشف", modifier = Modifier.weight(1f), tint = DashboardPalette.Success) { onAttendance(true) }
        QuietPill("مجاش", modifier = Modifier.weight(1f), tint = DashboardPalette.Warning) { onAttendance(false) }
    }
}

/**
 * The lead's own notes and its second contact, on every card that leads to a call - the
 * "call after six, it is his mother's number" a rep wrote on the last call is exactly what
 * they need in front of them before the next one.
 */
/**
 * A visit that happened: who, when, at which clinic, and the case name the clinic knows
 * them by. Nothing to do on it - a tap opens the lead, a long press copies the summary.
 */
@Composable
@OptIn(ExperimentalFoundationApi::class)
private fun ExaminedRow(item: FollowUpItem, onOpen: () -> Unit, onCopySummary: () -> Unit) {
    FollowUpCard(onClick = onOpen, onLongClick = onCopySummary, outcomeTint = DashboardPalette.Success) {
        CardHeader(item.leadName, item.leadPhone, formatWallClockStamp(item.at))
        Text(
            listOfNotNull(item.doctorName, item.serviceName).joinToString(" — ").ifBlank { "حجز" },
            fontSize = 12.sp,
            color = DashboardPalette.MutedForeground,
        )
        item.caseName?.takeIf { it.isNotBlank() }?.let {
            Text("اسم الحالة: $it", fontSize = 12.sp, color = DashboardPalette.Foreground)
        }
        Text("تم الكشف ✓", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Success)
        LeadExtras(item)
    }
}

@Composable
private fun LeadExtras(item: FollowUpItem) {
    if (!item.altPhone.isNullOrBlank() || !item.altName.isNullOrBlank()) {
        Text(
            "رقم تاني: ${listOfNotNull(item.altName, item.altPhone).joinToString(" — ")}",
            fontSize = 11.sp,
            color = DashboardPalette.MutedForeground,
        )
    }
    item.notes?.let {
        Text("📝 $it", fontSize = 11.sp, color = DashboardPalette.Foreground)
    }
    Text(
        callCountLabel(item.callCount, item.outcomeCount),
        fontSize = 11.sp,
        color = if (item.callCount > 0) DashboardPalette.Primary else DashboardPalette.MutedForeground,
    )
    // The other half of that count. "اتصلنا به مرتين" next to a refusal saying nobody ever
    // called is what made this card look broken: the count is outcomes logged, the guard
    // wants a call the phone answered, and a client who only writes produces neither. The
    // row's own field first; what this phone recorded itself while the server has yet to
    // send that field on follow-up rows.
    clientContactLine(item.clientContactVia ?: WrittenContactMemo.channelFor(item.leadId))?.let {
        Text(it, fontSize = 11.sp, color = DashboardPalette.MutedForeground)
    }
}

/** The other ways to reach the client: the second number, when there is one, and WhatsApp. */
@Composable
private fun ReachRow(item: FollowUpItem, onCallAlt: () -> Unit, onWhatsapp: () -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        if (!item.altPhone.isNullOrBlank()) {
            QuietPill("اتصل بالرقم التاني", modifier = Modifier.weight(1f), tint = DashboardPalette.Primary, onClick = onCallAlt)
        }
        QuietPill("واتساب", modifier = Modifier.weight(1f), tint = DashboardPalette.Success, onClick = onWhatsapp)
    }
}

/** The two lead tabs. Same shape, because the rep does the same thing with both. */
@Composable
private fun LeadFollowUpRow(
    item: FollowUpItem,
    onCall: () -> Unit,
    onCallAlt: () -> Unit,
    onWhatsapp: () -> Unit,
    onOpen: () -> Unit,
) {
    FollowUpCard {
        // claimed_at is UTC.
        CardHeader(item.leadName, item.leadPhone, formatUtcStampInCairo(item.at))
        if (item.doctorName != null || item.serviceName != null) {
            Text(
                listOfNotNull(item.doctorName, item.serviceName).joinToString(" — "),
                fontSize = 12.sp,
                color = DashboardPalette.MutedForeground,
            )
        }
        LeadExtras(item)
        // The plan comes from the server's lifecycle rules, never from a copy of them here.
        item.nextAction?.let { next ->
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(next.label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = DashboardPalette.Foreground)
                Text(
                    if (next.callsLeftToday > 0) "فاضل ${next.callsLeftToday} مكالمة النهاردة" else "خلصت مكالمات النهاردة",
                    fontSize = 12.sp,
                    color = if (next.callsLeftToday > 0) DashboardPalette.Warning else DashboardPalette.MutedForeground,
                )
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            PrimaryPill("اتصل", modifier = Modifier.weight(1f), onClick = onCall)
            QuietPill("افتح الليد", modifier = Modifier.weight(1f), onClick = onOpen)
        }
        ReachRow(item, onCallAlt = onCallAlt, onWhatsapp = onWhatsapp)
    }
}

/* ---------------------------------------------------------------- After the visit */

private val PLAN_TABS = listOf("pending" to "لسه مبدأش", "started" to "بدأ الخطة ✓", "closed" to "اتقفلت")

private val PLAN_CLOSE_REASONS = listOf(
    "price" to "السعر",
    "other_clinic" to "راح عيادة تانية",
    "not_needed" to "مش محتاج دلوقتي",
    "other" to "سبب تاني (اكتبه)",
)

private val PLAN_CONFIRMATIONS = mapOf(
    "will_start" to "اتسجل: هيبدأ — هتفتكره في ميعاده ✓",
    "undecided" to "اتسجل: لسه مقررش — هيرجعلك في المتابعة ✓",
    "no_answer" to "اتسجل: مردّش — هيرجعلك بعد يومين ✓",
    "started" to "اتسجل: بدأ الخطة ✓ — اتحسبت في الحسابات",
    "not_continuing" to "اتسجل: مش هيكمل — الحالة اتقفلت ✓",
)

private val PLAN_ACTION_LABELS = mapOf(
    "will_start" to "هيبدأ",
    "undecided" to "متابعة لاحقاً",
    "started" to "بدأ الخطة",
    "not_continuing" to "مش هيكمل",
)

/** "الأحد 21/09" from a 'YYYY-MM-DD'; the text itself when it is not one. */
private fun planDayLabel(day: String?): String {
    if (day.isNullOrBlank()) return "—"
    val d = runCatching { LocalDate.parse(day) }.getOrNull() ?: return day
    return "${ARABIC_WEEKDAYS[d.dayOfWeek] ?: ""} %02d/%02d".format(d.dayOfMonth, d.monthValue)
}

/**
 * "تم الكشف", as work rather than as a log: the clients who were examined, split by whether
 * they started the treatment plan (owner, 2026-09-21).
 *
 * The rows are cases from the accounts, so "بدأ الخطة" pressed here is the same fact the
 * dashboard's accounts page shows, and a case the team lead handed over from the old sheet
 * is here too - with no lead behind it, which is why the card rings the case's own number.
 * Every rule (first ring after three days, a week between, four tries) is the server's;
 * this only draws what it sent.
 */
@Composable
private fun PlanFollowUpsPanel(
    session: SessionStore,
    onOpenLead: (Int) -> Unit,
    onCall: (String) -> Unit,
    onCounts: (com.leadtodoctor.sales.data.PlanFollowUpCounts) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tabKey by rememberSaveable { mutableStateOf("pending") }
    // A search looks through all three tabs at once (owner, 2026-09-22).
    var query by rememberSaveable { mutableStateOf("") }
    var reloadKey by rememberSaveable { mutableIntStateOf(0) }
    var state by remember { mutableStateOf<LoadState<List<com.leadtodoctor.sales.data.PlanFollowUpCase>>>(LoadState.Loading) }
    var counts by remember { mutableStateOf<com.leadtodoctor.sales.data.PlanFollowUpCounts?>(null) }
    var busyCaseId by remember { mutableStateOf<Int?>(null) }
    var actionError by remember { mutableStateOf<String?>(null) }
    var statusMessage by remember { mutableStateOf<String?>(null) }

    // What the rep is writing on each card, by case (owner, 2026-09-24). Optional: the
    // outcome goes through whether or not anything is typed, and the box empties once the
    // note is saved with it.
    val planNotes = remember { mutableStateMapOf<Int, String>() }

    var askWillStart by remember { mutableStateOf<com.leadtodoctor.sales.data.PlanFollowUpCase?>(null) }
    // The same "when do I ring again" dialog serves "هيبدأ" and "متابعة لاحقاً".
    var datedOutcome by remember { mutableStateOf("will_start") }
    var askStarted by remember { mutableStateOf<com.leadtodoctor.sales.data.PlanFollowUpCase?>(null) }
    var askNotContinuing by remember { mutableStateOf<com.leadtodoctor.sales.data.PlanFollowUpCase?>(null) }
    var writtenContact by remember { mutableStateOf<WrittenContactRequest?>(null) }
    val listState = rememberLazyListState()

    LaunchedEffect(tabKey, reloadKey, query) {
        val token = session.token
        if (token == null) {
            state = LoadState.Empty
            return@LaunchedEffect
        }
        // Typing restarts this effect, so the wait is the debounce: one request once the rep
        // stops, not one per letter.
        if (query.isNotBlank()) delay(350)
        // The list on screen stays while it refreshes - see the same note on the screen above.
        if (state !is LoadState.Data) state = LoadState.Loading
        state = try {
            val page = ApiClient.getPlanFollowUps(token, tabKey, query.trim().ifBlank { null })
            counts = page.counts
            onCounts(page.counts)
            page.cases.toLoadState()
        } catch (e: Exception) {
            LoadState.Error(arabicErrorMessage(e, "مقدرناش نجيب حالات الكشف"))
        }
    }

    fun submit(
        case: com.leadtodoctor.sales.data.PlanFollowUpCase,
        outcome: String,
        nextOn: String? = null,
        note: String? = null,
        reason: String? = null,
        written: WrittenContact? = null,
    ) {
        val token = session.token ?: return
        busyCaseId = case.caseId
        actionError = null
        scope.launch {
            try {
                // Through OutcomeSubmitter like every outcome in the app: the call log goes
                // up first, so the ring the rep just made is what the server weighs.
                val after = OutcomeSubmitter.withCallEvidence(context, token, session, written) { evidence ->
                    ApiClient.postPlanFollowUp(token, case.caseId, outcome, nextOn, note, reason, evidence)
                }
                counts = after.counts
                onCounts(after.counts)
                planNotes.remove(case.caseId)
                statusMessage = PLAN_CONFIRMATIONS[outcome]
                // The card changes where it stands. Reloading re-sorted the list by the next
                // ring's day - "مردّش" pushed the card two days on - and the list, anchored to
                // the card at its top, scrolled after it: the rep was carried off to another
                // part of the list and had to hunt for where she was (2026-09-22). The new
                // order waits for the next time the list is opened or its tab changed.
                val updated = after.case
                val current = state
                if (updated != null && current is LoadState.Data) {
                    state = LoadState.Data(current.value.map { if (it.caseId == updated.caseId) updated else it })
                } else {
                    reloadKey += 1
                }
            } catch (e: ApiException) {
                val offer = e.writtenContactOffer.takeIf { written == null }
                if (offer != null) {
                    writtenContact = WrittenContactRequest(
                        clientName = case.caseName ?: case.phone ?: "العميل",
                        actionLabel = PLAN_ACTION_LABELS[outcome] ?: "النتيجة دي",
                        offer = offer,
                    ) { evidence -> submit(case, outcome, nextOn, note, reason, evidence) }
                } else {
                    actionError = arabicErrorMessage(e, "مقدرناش نسجل المتابعة")
                }
            } catch (e: Exception) {
                actionError = arabicErrorMessage(e, "مقدرناش نسجل المتابعة")
            } finally {
                busyCaseId = null
            }
        }
    }

    fun whatsapp(case: com.leadtodoctor.sales.data.PlanFollowUpCase) {
        val phone = case.phones.firstOrNull() ?: case.phone ?: return
        val token = session.token
        actionError = null
        scope.launch {
            try {
                WhatsappApps.open(context, whatsappChatUrl(phone), WhatsappApps.resolve(context, session))
                // Only a case with a lead behind it has anywhere to record the send.
                if (token != null && case.leadId != null) runCatching { ApiClient.markWhatsappSent(token, case.leadId) }
            } catch (e: Exception) {
                actionError = arabicErrorMessage(e, "مقدرناش نفتح واتساب، حاول تاني")
            }
        }
    }

    askWillStart?.let { case ->
        var nextOn by remember(case.caseId) { mutableStateOf<String?>(null) }
        var note by remember(case.caseId) { mutableStateOf(planNotes[case.caseId].orEmpty()) }
        AlertDialog(
            onDismissRequest = { askWillStart = null },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = {
                Text(if (datedOutcome == "undecided") "لسه مقررش — تكلمه تاني إمتى؟" else "هيبدأ — تكلمه تاني إمتى؟")
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        if (nextOn == null) "المتابعة الجاية: بعد أسبوع" else "المتابعة الجاية: ${planDayLabel(nextOn)}",
                        color = DashboardPalette.Foreground,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text("ده تذكير بس — تقدر تكلمه قبله في أي وقت.", fontSize = 12.sp)
                    QuietPill("اختار يوم تاني", modifier = Modifier.fillMaxWidth(), tint = DashboardPalette.Primary) {
                        val start = LocalDate.now(CAIRO_ZONE).plusDays(7)
                        android.app.DatePickerDialog(
                            context,
                            { _, year, month, day -> nextOn = LocalDate.of(year, month + 1, day).toString() },
                            start.year,
                            start.monthValue - 1,
                            start.dayOfMonth,
                        ).also {
                            // The server takes tomorrow to ninety days on; the picker offers no more.
                            it.datePicker.minDate = Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, 1) }.timeInMillis
                            it.datePicker.maxDate = Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, 90) }.timeInMillis
                        }.show()
                    }
                    OutlinedTextField(
                        value = note,
                        onValueChange = { note = it.take(300) },
                        label = { Text("قال إيه؟ (اختياري)") },
                        colors = formFieldColors(),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    askWillStart = null
                    submit(case, datedOutcome, nextOn = nextOn, note = note.trim().ifBlank { null })
                }) { Text("سجّل", color = DashboardPalette.Primary) }
            },
            dismissButton = { TextButton(onClick = { askWillStart = null }) { Text("رجوع", color = DashboardPalette.MutedForeground) } },
        )
    }

    askStarted?.let { case ->
        val note = planNotes[case.caseId].orEmpty()
        AlertDialog(
            onDismissRequest = { askStarted = null },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text("${case.caseName ?: "الحالة"} بدأ الخطة؟") },
            text = {
                Text(
                    "ده بيتسجل باسمك، وبيتحسب في حساب العيادة وفي بونصك. " +
                        "لو اتسجل غلط، الرجوع فيه من الداشبورد بس.",
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    askStarted = null
                    submit(case, "started", note = note.trim().ifBlank { null })
                }) { Text("أيوه، بدأ الخطة", color = DashboardPalette.Success) }
            },
            dismissButton = { TextButton(onClick = { askStarted = null }) { Text("رجوع", color = DashboardPalette.MutedForeground) } },
        )
    }

    askNotContinuing?.let { case ->
        var reason by remember(case.caseId) { mutableStateOf<String?>(null) }
        var note by remember(case.caseId) { mutableStateOf(planNotes[case.caseId].orEmpty()) }
        val ready = reason != null && (reason != "other" || note.isNotBlank())
        AlertDialog(
            onDismissRequest = { askNotContinuing = null },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text("مش هيكمل — إيه السبب؟") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for ((key, label) in PLAN_CLOSE_REASONS) {
                        QuietPill(
                            (if (reason == key) "● " else "○ ") + label,
                            modifier = Modifier.fillMaxWidth(),
                            tint = if (reason == key) DashboardPalette.Primary else DashboardPalette.Foreground,
                        ) { reason = key }
                    }
                    OutlinedTextField(
                        value = note,
                        onValueChange = { note = it.take(300) },
                        label = { Text(if (reason == "other") "اكتب السبب" else "ملاحظة (اختياري)") },
                        colors = formFieldColors(),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Text("الحالة هتتقفل ومش هتظهرلك تاني في المتابعة.", fontSize = 12.sp)
                }
            },
            confirmButton = {
                TextButton(enabled = ready, onClick = {
                    askNotContinuing = null
                    submit(case, "not_continuing", note = note.trim().ifBlank { null }, reason = reason)
                }) { Text("اقفل الحالة", color = if (ready) DashboardPalette.Destructive else DashboardPalette.MutedForeground) }
            },
            dismissButton = { TextButton(onClick = { askNotContinuing = null }) { Text("رجوع", color = DashboardPalette.MutedForeground) } },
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

    val searching = query.isNotBlank()
    Column(modifier = Modifier.fillMaxSize()) {
        OutlinedTextField(
            value = query,
            onValueChange = { query = it.take(60) },
            label = { Text("دوّر بالاسم أو الرقم أو العيادة — في كل الحالات") },
            singleLine = true,
            trailingIcon = if (searching) {
                { TextButton(onClick = { query = "" }) { Text("✕", color = DashboardPalette.MutedForeground) } }
            } else {
                null
            },
            colors = formFieldColors(),
            modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
        )
        Row(
            modifier = Modifier.fillMaxWidth().padding(bottom = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for ((key, label) in PLAN_TABS) {
                // While searching no tab is "the" tab: the results come from all three.
                val isSelected = key == tabKey && !searching
                val n = counts?.let { if (key == "pending") it.pending else if (key == "started") it.started else it.closed }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(12.dp))
                        .background(if (isSelected) DashboardPalette.Surface else DashboardPalette.SurfaceAlt)
                        .clickable(role = Role.Button) {
                            if (tabKey != key || searching) {
                                state = LoadState.Loading
                                tabKey = key
                                query = ""
                            }
                        }
                        .padding(vertical = 9.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        if (n == null) label else "$label ($n)",
                        fontSize = 12.sp,
                        fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal,
                        color = if (isSelected) DashboardPalette.Primary else DashboardPalette.MutedForeground,
                    )
                }
            }
        }
        if (searching) {
            (state as? LoadState.Data)?.let {
                Text(
                    "${it.value.size} نتيجة من كل الحالات — لسه مبدأش وبدأ واتقفلت",
                    color = DashboardPalette.MutedForeground,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(vertical = 4.dp),
                )
            }
        }
        counts?.takeIf { tabKey == "pending" && !searching && it.due > 0 }?.let {
            Text(
                "${it.due} منهم ميعاد متابعتهم جه — كلّمهم واعرف هيبدأوا إمتى",
                color = DashboardPalette.Warning,
                fontSize = 12.sp,
                modifier = Modifier.padding(vertical = 4.dp),
            )
        }
        InlineError(actionError)
        statusMessage?.let {
            Text(it, color = DashboardPalette.Primary, fontSize = 12.sp, modifier = Modifier.padding(vertical = 4.dp))
        }

        Box(modifier = Modifier.fillMaxSize().padding(top = 8.dp)) {
            when (val s = state) {
                LoadState.Loading -> CircularProgressIndicator(modifier = Modifier.align(Alignment.Center), color = DashboardPalette.Primary)
                is LoadState.Error -> ErrorView(message = s.messageAr, onRetry = { reloadKey += 1 })
                LoadState.Empty -> EmptyView(
                    if (searching) "مفيش حالة بالاسم أو الرقم ده" else when (tabKey) {
                        "pending" -> "مفيش حد كشف ولسه مبدأش — تمام"
                        "started" -> "لسه مفيش حالات بدأت الخطة"
                        else -> "مفيش حالات اتقفلت"
                    },
                )
                is LoadState.Data -> LazyColumn(
                    state = listState,
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(bottom = 24.dp),
                ) {
                    items(s.value, key = { it.caseId }) { case ->
                        PlanCaseCard(
                            case = case,
                            busy = busyCaseId == case.caseId,
                            onOpen = case.leadId?.let { id -> { onOpenLead(id) } },
                            onCall = { (case.phones.firstOrNull() ?: case.phone)?.let(onCall) },
                            onCallAlt = case.phones.getOrNull(1)?.let { alt -> { onCall(alt) } },
                            onWhatsapp = { whatsapp(case) },
                            onWillStart = {
                                datedOutcome = "will_start"
                                askWillStart = case
                            },
                            onFollowLater = {
                                datedOutcome = "undecided"
                                askWillStart = case
                            },
                            onNoAnswer = { submit(case, "no_answer", note = planNotes[case.caseId]?.trim()?.ifBlank { null }) },
                            onStarted = { askStarted = case },
                            onNotContinuing = { askNotContinuing = case },
                            note = planNotes[case.caseId].orEmpty(),
                            onNote = { planNotes[case.caseId] = it },
                        )
                    }
                }
            }
        }
    }
}

/**
 * "الخطة العلاجية" (owner, 2026-09-24): a search box over every examined client of this
 * rep's, and on each result one switch - بدأت الخطة, or back to مركّبش. Nothing else: no
 * ring, no reminder, no date. The tab beside it ("تم الكشف") is where the chasing happens.
 */
@Composable
private fun PlanStartPanel(
    session: SessionStore,
    onOpenLead: (Int) -> Unit,
    onCounts: (com.leadtodoctor.sales.data.PlanFollowUpCounts) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var query by rememberSaveable { mutableStateOf("") }
    var reloadKey by rememberSaveable { mutableIntStateOf(0) }
    var state by remember { mutableStateOf<LoadState<List<com.leadtodoctor.sales.data.PlanFollowUpCase>>>(LoadState.Empty) }
    var busyCaseId by remember { mutableStateOf<Int?>(null) }
    var actionError by remember { mutableStateOf<String?>(null) }
    var statusMessage by remember { mutableStateOf<String?>(null) }
    var confirm by remember { mutableStateOf<Pair<com.leadtodoctor.sales.data.PlanFollowUpCase, Boolean>?>(null) }
    val listState = rememberLazyListState()

    LaunchedEffect(query, reloadKey) {
        val token = session.token
        val q = query.trim()
        if (token == null || q.length < 2) {
            state = LoadState.Empty
            return@LaunchedEffect
        }
        delay(350)
        if (state !is LoadState.Data) state = LoadState.Loading
        state = try {
            ApiClient.getPlanFollowUps(token, "pending", q).cases.toLoadState()
        } catch (e: Exception) {
            LoadState.Error(arabicErrorMessage(e, "مقدرناش ندوّر على الحالات"))
        }
    }

    fun flip(case: com.leadtodoctor.sales.data.PlanFollowUpCase, started: Boolean) {
        val token = session.token ?: return
        busyCaseId = case.caseId
        actionError = null
        scope.launch {
            try {
                val after = ApiClient.postPlanStarted(token, case.caseId, started)
                onCounts(after.counts)
                statusMessage = if (started) "اتسجل إن ${case.caseName ?: "الحالة"} بدأت الخطة ✓" else "اترجعت ${case.caseName ?: "الحالة"} لـ «مركّبش»"
                // The card changes where it stands; the search is not run again under her.
                val updated = after.case
                val current = state
                if (updated != null && current is LoadState.Data) {
                    state = LoadState.Data(current.value.map { if (it.caseId == updated.caseId) updated else it })
                } else {
                    reloadKey += 1
                }
            } catch (e: Exception) {
                actionError = arabicErrorMessage(e, "مقدرناش نسجل الخطة")
            } finally {
                busyCaseId = null
            }
        }
    }

    confirm?.let { (case, started) ->
        AlertDialog(
            onDismissRequest = { confirm = null },
            containerColor = DashboardPalette.Surface,
            titleContentColor = DashboardPalette.Foreground,
            textContentColor = DashboardPalette.MutedForeground,
            title = { Text(if (started) "بدأت الخطة العلاجية؟" else "ترجع مركّبش؟") },
            text = {
                Text(
                    if (started) {
                        "${case.caseName ?: "الحالة"} — ${case.clinicName ?: ""}\nهتتحسب حالة بدأت الخطة من النهارده، والبونص بتاعها بيتحسب عليها."
                    } else {
                        "${case.caseName ?: "الحالة"} هترجع «مركّبش» وبونصها بيتشال، وهترجع تتتابع من تاب تم الكشف."
                    },
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    confirm = null
                    flip(case, started)
                }) { Text(if (started) "أيوه بدأت" else "أيوه رجّعها", color = if (started) DashboardPalette.Success else DashboardPalette.Destructive) }
            },
            dismissButton = { TextButton(onClick = { confirm = null }) { Text("إلغاء", color = DashboardPalette.MutedForeground) } },
        )
    }

    Column(modifier = Modifier.fillMaxSize()) {
        OutlinedTextField(
            value = query,
            onValueChange = { query = it.take(60) },
            label = { Text("اسم الحالة أو اسم الليد أو الرقم") },
            singleLine = true,
            trailingIcon = if (query.isNotBlank()) {
                { TextButton(onClick = { query = "" }) { Text("✕", color = DashboardPalette.MutedForeground) } }
            } else {
                null
            },
            colors = formFieldColors(),
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 4.dp),
        )
        Text(
            "كل حالة كشفت بتفضل «مركّبش» لحد ما تقول هنا إنها بدأت. مفيش مكالمة ولا ميعاد - بس دوّر وقول.",
            fontSize = 11.sp,
            color = DashboardPalette.MutedForeground,
            modifier = Modifier.padding(bottom = 6.dp),
        )
        InlineError(actionError)
        statusMessage?.let {
            Text(it, color = DashboardPalette.Primary, fontSize = 12.sp, modifier = Modifier.padding(vertical = 4.dp))
        }
        Box(modifier = Modifier.fillMaxSize().padding(top = 8.dp)) {
            when (val s = state) {
                LoadState.Loading -> CircularProgressIndicator(modifier = Modifier.align(Alignment.Center), color = DashboardPalette.Primary)
                is LoadState.Error -> ErrorView(message = s.messageAr, onRetry = { reloadKey += 1 })
                LoadState.Empty -> EmptyView(if (query.trim().length < 2) "اكتب حرفين على الأقل من الاسم، أو الرقم" else "مفيش حالة بالاسم أو الرقم ده")
                is LoadState.Data -> LazyColumn(
                    state = listState,
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(bottom = 24.dp),
                ) {
                    items(s.value, key = { it.caseId }) { case ->
                        PlanStartCard(
                            case = case,
                            busy = busyCaseId == case.caseId,
                            onOpen = case.leadId?.let { id -> { onOpenLead(id) } },
                            onFlip = { started -> confirm = case to started },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun PlanStartCard(
    case: com.leadtodoctor.sales.data.PlanFollowUpCase,
    busy: Boolean,
    onOpen: (() -> Unit)?,
    onFlip: (Boolean) -> Unit,
) {
    val started = case.state == "started"
    FollowUpCard(onClick = onOpen, outcomeTint = if (started) DashboardPalette.Success else DashboardPalette.Warning) {
        CardHeader(
            case.caseName ?: "حالة من غير اسم",
            case.phones.ifEmpty { listOfNotNull(case.phone) }.joinToString(" / ").ifBlank { "—" },
            if (started) "بدأت ${planDayLabel(case.planStartedOn)}" else "مركّبش",
        )
        Text(
            listOfNotNull(case.clinicName, "كشف ${planDayLabel(case.visitDay)}").joinToString(" — "),
            fontSize = 12.sp,
            color = DashboardPalette.MutedForeground,
        )
        if (case.state == "closed") {
            Text("المتابعة اتقفلت: ${case.closedReasonLabel ?: "—"}", fontSize = 11.sp, color = DashboardPalette.MutedForeground)
        }
        if (busy) {
            CircularProgressIndicator(modifier = Modifier.size(20.dp), color = DashboardPalette.Primary, strokeWidth = 2.dp)
        } else if (started) {
            QuietPill("رجّعها مركّبش", modifier = Modifier.fillMaxWidth(), tint = DashboardPalette.Destructive) { onFlip(false) }
        } else {
            PrimaryPill("بدأت الخطة ✓", modifier = Modifier.fillMaxWidth()) { onFlip(true) }
        }
    }
}

@Composable
private fun PlanCaseCard(
    case: com.leadtodoctor.sales.data.PlanFollowUpCase,
    busy: Boolean,
    onOpen: (() -> Unit)?,
    onCall: () -> Unit,
    /** The second number the case carries, when it carries one. */
    onCallAlt: (() -> Unit)?,
    onWhatsapp: () -> Unit,
    onWillStart: () -> Unit,
    onFollowLater: () -> Unit,
    onNoAnswer: () -> Unit,
    onStarted: () -> Unit,
    onNotContinuing: () -> Unit,
    /** What the rep is writing about this call - optional, and sent with any outcome. */
    note: String,
    onNote: (String) -> Unit,
) {
    val tint = when {
        case.state == "started" -> DashboardPalette.Success
        case.state == "closed" -> null
        case.due -> DashboardPalette.Warning
        else -> null
    }
    FollowUpCard(onClick = onOpen, outcomeTint = tint) {
        CardHeader(
            case.caseName ?: "حالة من غير اسم",
            case.phones.ifEmpty { listOfNotNull(case.phone) }.joinToString(" / ").ifBlank { "—" },
            when (case.state) {
                "started" -> "بدأ ${planDayLabel(case.planStartedOn)}"
                "closed" -> case.closedReasonLabel ?: "اتقفلت"
                // The day is a suggestion, never a gate (owner, 2026-09-21: "تحصل أي وقت").
                else -> if (case.due) "كلّمه" else "مقترح ${planDayLabel(case.nextOn)}"
            },
        )
        Text(
            listOfNotNull(
                case.clinicName,
                "كشف ${planDayLabel(case.visitDay)}" + (case.daysSinceVisit?.let { " (من $it يوم)" } ?: ""),
            ).joinToString(" — "),
            fontSize = 12.sp,
            color = DashboardPalette.MutedForeground,
        )
        if (case.state == "pending") {
            Text(
                "المحاولة ${case.tries + 1} من ${case.maxTries} · تقدر تكلمه في أي وقت",
                fontSize = 11.sp,
                color = if (case.tries + 1 >= case.maxTries) DashboardPalette.Warning else DashboardPalette.MutedForeground,
            )
        }
        case.lastOutcomeLabel?.let { last ->
            Text(
                "آخر متابعة: $last" +
                    (case.lastAt?.let { " · ${followUpMoment(it)}" } ?: "") +
                    (case.lastNote?.let { "\n📝 $it" } ?: ""),
                fontSize = 11.sp,
                color = DashboardPalette.Foreground,
            )
        }
        if (case.state == "pending" && busy) {
            CircularProgressIndicator(modifier = Modifier.size(20.dp), color = DashboardPalette.Primary, strokeWidth = 2.dp)
        } else if (case.state == "pending") {
            // Optional, and above the outcomes on purpose: the rep writes what the client
            // said while it is fresh, then presses. It is saved with whatever she presses.
            OutlinedTextField(
                value = note,
                onValueChange = { onNote(it.take(300)) },
                label = { Text("قال إيه؟ (اختياري)") },
                colors = formFieldColors(),
                modifier = Modifier.fillMaxWidth(),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                PrimaryPill("اتصل", modifier = Modifier.weight(1f), onClick = onCall)
                QuietPill("واتساب", modifier = Modifier.weight(1f), tint = DashboardPalette.Success, onClick = onWhatsapp)
            }
            if (onCallAlt != null) {
                QuietPill("اتصل بالرقم التاني", modifier = Modifier.fillMaxWidth(), tint = DashboardPalette.Primary, onClick = onCallAlt)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                QuietPill("هيبدأ", modifier = Modifier.weight(1f), tint = DashboardPalette.Primary, onClick = onWillStart)
                // Answered, and has not decided whether to go on (owner, 2026-09-21).
                QuietPill("متابعة لاحقاً", modifier = Modifier.weight(1f), tint = DashboardPalette.Primary, onClick = onFollowLater)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                QuietPill("مردّش", modifier = Modifier.weight(1f), onClick = onNoAnswer)
                QuietPill("بدأ الخطة ✓", modifier = Modifier.weight(1f), tint = DashboardPalette.Success, onClick = onStarted)
            }
            QuietPill("مش هيكمل", modifier = Modifier.fillMaxWidth(), tint = DashboardPalette.Destructive, onClick = onNotContinuing)
        }
    }
}
