package com.leadtodoctor.sales.data

import com.leadtodoctor.sales.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * What the rep should do with this lead right now.
 *
 * Decided by the server rather than here, so the follow-up cadence (two calls a day for
 * two days, then WhatsApp) lives in one place instead of being written again in Kotlin
 * and in the dashboard, where the two would drift.
 */
data class NextAction(val action: String, val label: String, val callsLeftToday: Int, val dayIndex: Int)

/**
 * A booking just saved: its id, so a visit booked for a day already gone can be marked
 * تم الكشف / مجاش on the spot, and the summary the rep passes on to the clinic.
 */
data class CreatedBooking(val id: Int, val summary: MessageText?)

/** One of the rep's doctors and how many of its leads are still waiting in their store. */
data class ClaimTier(val tier: Int, val doctorName: String, val available: Int)

/** Everything the claim button needs to decide what to show, all decided server-side. */
/** What is still owed on the rep's own tabs, when there is nothing to pull. */
data class TodoCounts(
    val scheduled: Int,
    val untouched: Int,
    val secondDay: Int,
    val bookings: Int,
    val total: Int,
    val messages: Int = 0,
    /** Visits gone past with no تم الكشف / مجاش - "عدّى ميعادها". */
    val attendance: Int = 0,
)

/** The "مفيش شغل" button: whether it may show, how many presses today, and when the next is allowed. */
data class NoWorkStatus(
    val available: Boolean,
    val pressesToday: Int,
    val required: Int,
    val gapMinutes: Int,
    /** ISO instant, null when a press is allowed now. */
    val nextAllowedAt: String?,
    val done: Boolean,
)

data class ClaimStatus(
    val canClaim: Boolean,
    val windowOpen: Boolean,
    val windowFrom: String,
    val windowTo: String,
    /** Leads already pulled and still not called - the reason claiming gets blocked. */
    val uncalledHeld: Int,
    /** Today's confirmed clients still owed their reminder message - no leads until it went out. */
    val messagesOwed: Int = 0,
    /**
     * Today's confirmed clients still owed their WhatsApp reminder. A nudge on the leads
     * screen, never a reason to hold leads back (owner, 2026-09-17).
     */
    val messagesPending: Int = 0,
    val holdLimit: Int,
    val totalAvailable: Int,
    val batchSizes: List<Int>,
    val tiers: List<ClaimTier>,
    val todo: TodoCounts = TodoCounts(0, 0, 0, 0, 0),
    val noWork: NoWorkStatus = NoWorkStatus(false, 0, 5, 45, null, false),
    /** The rows behind [uncalledHeld] - null from a server that predates the field. */
    val uncalledIds: List<Int>? = null,
    /**
     * The leads the last "هات X" pulled, as the server recorded the pull. Empty when the
     * rep has never pulled; null when the server does not say, so the phone falls back to
     * guessing off claimed_at.
     */
    val lastBatchIds: List<Int>? = null,
)

data class Lead(
    val id: Int,
    val name: String,
    /** The line the rep calls. */
    val phone: String,
    /** The line the client messages from, when it differs. Null means use [phone]. */
    val whatsappPhone: String? = null,
    val status: String,
    val nextAction: NextAction? = null,
    val attemptsToday: Int = 0,
    val attemptsTotal: Int = 0,
    /** How many WhatsApp follow-ups have gone out. Reps chase more than once. */
    val whatsappCount: Int = 0,
    /** Which clinic this lead came from. Null for a lead entered before this existed. */
    val doctorName: String? = null,
    /** The service chosen when this batch was uploaded - not necessarily what gets booked. */
    val serviceName: String? = null,
    /** The rep's own free-text notes on this lead, for any status - not only a booking's. */
    val notes: String? = null,
    /** A second person and number to reach the client through, typed by the rep on the call. */
    val altName: String? = null,
    val altPhone: String? = null,
    /** 'rep' when the rep typed this lead in themselves - the only kind they may renumber or delete. */
    val source: String? = null,
    /** The name the clinic knows the client by, from the latest booking. Searchable like the name. */
    val caseName: String? = null,
    /**
     * The booking still live on this lead, and when it is (Cairo wall time). While there is
     * one the server refuses every ordinary outcome - the lead is the booking's now - so
     * the lead screen offers تم الكشف / مجاش instead and never holds the rep for an outcome.
     */
    val activeBookingId: Int? = null,
    val activeBookingAt: String? = null,
    /** Every real call ever logged on this lead, by anyone - the number of times the client's phone rang. */
    val callCount: Int = 0,
    /**
     * The outcomes actually written down, before the phone's own dials are folded in.
     *
     * [callCount] is the larger of the two - dials the rep never wrote up are still real
     * calls - and the dashboard only ever counts outcomes. One word for both is why a card
     * read "اتصلنا به مرتين" beside a dashboard saying 1, always in that direction and
     * never the reverse. Carried so a screen can name which number it is showing.
     */
    val outcomeCount: Int = 0,
    /** On history rows: whether this rep holds the lead today, and who does when not. */
    val mine: Boolean = true,
    val ownerName: String? = null,
    /** When this rep pulled the lead, as a stored UTC stamp. Null only for an unclaimed one. */
    val claimedAt: String? = null,
    /**
     * Why the lead may not be closed as "تعذّر الوصول" yet, in the server's own words - or
     * null when it may. Decided on the server, never here, so the button and the refusal
     * can never disagree.
     */
    val closeReason: String? = null,
    /**
     * When the client last reached the rep by something other than this rep ringing them -
     * a callback, a WhatsApp reply, a second number - as a stored UTC stamp, and which of
     * those it was. The server keeps both; the app only reads them, to explain a call-based
     * refusal instead of leaving it looking arbitrary.
     */
    val clientContactAt: String? = null,
    val clientContactVia: String? = null,
) {
    /** The number a WhatsApp message should go to. */
    val messagingPhone: String get() = whatsappPhone?.takeIf { it.isNotBlank() } ?: phone

    /** Every line this client can be rung on, main number first. */
    val callablePhones: List<String> get() = listOfNotNull(phone, altPhone?.takeIf { it.isNotBlank() })

    /** The upload gave this lead no name; the rep is expected to fill one in. */
    val isUnnamed: Boolean get() = name.isBlank() || name == UNNAMED_LEAD
}

/** What the server calls a lead whose sheet had no name column or an empty cell. */
const val UNNAMED_LEAD = "بدون اسم"

data class Service(val id: Int, val name: String)

/** What the server says the newest build is, and the absolute URL to download it. */
data class AppUpdateInfo(val versionCode: Int, val versionName: String, val url: String, val notes: String?)

/** Copy-ready text plus a one-tap WhatsApp link, both rendered server-side. */
data class MessageText(val label: String, val text: String, val whatsappUrl: String)

/**
 * The rep's daily target as the admin set it, and the server's verdict on today so far.
 * Either condition may be absent; both absent means no target has been set yet.
 */
data class DailyTarget(val callsTarget: Int?, val minutesTarget: Int?, val status: String, val reason: String?)

/** A doctor this rep is linked to and can add a lead under. */
data class LinkedDoctor(val id: Int, val name: String)

/** One of a clinic's ready-made WhatsApp messages, already filled in for a lead. */
/**
 * One thing that happened to a lead: an outcome logged, a booking made, a reminder call, a
 * WhatsApp, a written reply. [repName] is who did it - a lead that changed hands keeps the
 * whole story, and whose story each line is matters when the clinic asks.
 */
data class LeadEvent(val type: String, val time: String?, val label: String, val repName: String?, val status: String?)

/** One phone call on the lead's number, as the server recorded it. */
data class LeadPhoneCall(
    val direction: String,
    val directionLabel: String,
    val durationSeconds: Int,
    val occurredAt: Long,
    val repName: String?,
    /** False when the call reached one of the lead's numbers but is filed against no lead. */
    val matched: Boolean,
)

/** Everything known about a lead, for the screen the rep opens when the client rings back. */
data class LeadActivity(val events: List<LeadEvent>, val phoneCalls: List<LeadPhoneCall>)

data class DoctorMessage(val id: Int, val title: String, val text: String, val whatsappUrl: String?)

/**
 * The rep's own word that the client answered *in writing* instead of on the phone, sent
 * with an outcome the server would otherwise refuse for want of a connected call.
 *
 * Both halves are required together: a channel with no reason is an assertion nobody can
 * check later, which is exactly what the call guard exists to prevent.
 */
data class WrittenContact(val channel: String, val note: String)

/**
 * The way out the server attaches to a `NEEDS_REAL_CALL` refusal.
 *
 * Read off the refusal rather than written down here: which channels count is the
 * server's list (`WRITTEN_CONTACT_CHANNELS`), so adding SMS one day is a value there and
 * not a new build of this app. The defaults are only for a server too old to send any of
 * it - they match what that server accepts today.
 */
data class WrittenContactOffer(
    val channels: List<String>,
    val noteRequired: Boolean,
    val noteMaxLength: Int,
) {
    companion object {
        /**
         * What to offer when no refusal came with a list - the rep opening the dialog
         * themselves rather than being sent to it. The same defaults the refusal path falls
         * back to, so the two doors never disagree about what counts.
         */
        val Default = WrittenContactOffer(listOf("whatsapp"), noteRequired = true, noteMaxLength = 300)
    }
}

/** The channel as a rep reads it. An unknown one shows as the server named it, not as a blank. */
fun writtenChannelLabel(channel: String): String = when (channel.lowercase()) {
    "whatsapp" -> "واتساب"
    "sms" -> "رسالة SMS"
    "messenger" -> "ماسنجر"
    else -> channel
}

/**
 * One muted line saying the last contact with this client was not a phone call - or null
 * when it was one, or when nothing is recorded.
 *
 * This is the other half of [callCountLabel]. "اتصلنا به مرتين" sitting next to a refusal
 * that says nobody ever called is what made the app look broken: the count is outcomes the
 * rep logged, the guard wants a call the phone actually answered, and a client who only
 * ever writes produces neither. Saying which kind the last contact was lets the rep see
 * why a call-based rule can still refuse.
 */
fun clientContactLine(via: String?): String? = when (via?.lowercase()?.takeIf { it.isNotBlank() }) {
    null -> null
    "callback" -> "آخر تواصل: العميل هو اللي رجع اتصل"
    "second_number" -> "آخر تواصل: اتسجل رقم تاني للعميل"
    else -> "آخر تواصل كان مكتوب على ${writtenChannelLabel(via)} — مش مكالمة"
}

/**
 * "اتصلنا به ٣ مرات" - the count as a phrase, with the Arabic dual and plural handled.
 *
 * [outcomes] is the number the dashboard shows: the results the rep actually wrote down.
 * When it is lower than the dials, both are named. They used to share one word, so a rep
 * reading "اتصلنا به مرتين" and an owner reading "1" on the same client each thought the
 * other screen was broken - and because the card takes the larger of the two, the gap only
 * ever went one way, which is exactly what made it look like lost data rather than two
 * different questions.
 */
fun callCountLabel(count: Int, outcomes: Int = count): String {
    val dialled = when {
        count <= 0 -> "محدش اتصل به لسه"
        count == 1 -> "اتصلنا به مرة واحدة"
        count == 2 -> "اتصلنا به مرتين"
        count <= 10 -> "اتصلنا به $count مرات"
        else -> "اتصلنا به $count مرة"
    }
    if (count <= 0 || outcomes >= count) return dialled
    // The rep rang more times than they wrote up. Both numbers, so neither screen surprises
    // anyone: the bigger one is the ringing, the smaller one is what the dashboard counts.
    val written = if (outcomes == 0) "من غير ما نسجّل نتيجة" else "ونتيجة مسجلة $outcomes"
    return "$dialled ($written)"
}

/** A booking whose reminder call is due today and falls to the logged-in rep. */
data class ReminderBooking(
    val id: Int,
    val leadId: Int,
    val leadName: String,
    val leadPhone: String,
    val doctorName: String,
    val serviceName: String,
    val scheduledFor: String,
    val bookedByName: String,
    val isReassigned: Boolean,
    val scriptText: String,
)

/**
 * One row of `GET /my/followups`, whatever the kind. A single shape for all four lists,
 * because the server returns one - which is what stops the four tabs from drifting into
 * four half-different parsers.
 *
 * [at] is the row's own date column **exactly as the server stores it**, and the two are
 * not the same clock: `remind_at` and `claimed_at` are UTC, `scheduled_for` is already
 * Cairo wall time. Never convert a booking's time - see [FollowUpKind.atIsUtc].
 */
data class FollowUpItem(
    val leadId: Int,
    val leadName: String,
    val leadPhone: String,
    val whatsappPhone: String?,
    val at: String,
    val status: String,
    val doctorName: String?,
    val serviceName: String?,
    val notes: String?,
    val altName: String?,
    val altPhone: String?,
    val attemptsToday: Int,
    val attemptsTotal: Int,
    /** Null whenever the lead is outside the lifecycle - a booked lead has an appointment, not a next call. */
    val nextAction: NextAction?,
    /** Set only for [FollowUpKind.SCHEDULED]; what `DELETE /reminders/:id` needs. */
    val reminderId: Int?,
    /**
     * Why the system set this reminder, when it did: "no_show" (the client did not turn up -
     * ring the next day and rebook) or "unconfirmed" (booked, reminder unanswered - ring the
     * next day). Null for the rep's own promise. [reminderReasonLabel] is the sentence to show.
     */
    val reminderReason: String? = null,
    val reminderReasonLabel: String? = null,
    /** Set only for [FollowUpKind.BOOKINGS]. */
    val bookingId: Int?,
    val bookingNotes: String?,
    /** Who the appointment is for, when the booking named someone other than the lead. */
    val caseName: String? = null,
    /** When the appointment was taken, as opposed to [at], which is when the visit is. UTC. */
    val bookedAt: String?,
    /**
     * When the reminder call for this booking was logged, or null while it is still owed.
     * UTC, like `remind_at`. Set only for [FollowUpKind.BOOKINGS]: the tab keeps showing
     * the row afterwards because it is the day's log, so this is what tells the row apart
     * from one still waiting - and stops a second أكّد writing a duplicate call record.
     */
    val reminderCallAt: String?,
    /**
     * What the reminder call ended in - `reminder_confirmed`, `reminder_no_answer`,
     * `reminder_rescheduled`, `reminder_cancelled` - or null while the call is still owed.
     *
     * The server has always stored it and only the dashboard ever read it. On the phone a
     * called booking simply stopped offering its buttons, so a rep going back over the day
     * could not tell a client who confirmed from one who did not answer: "أنا مش عارفة
     * فلانة أجلت ولا أكدت ولا لغت".
     */
    val reminderOutcome: String?,
    /**
     * When the reminder call is due: a day before the visit at the visit's own time, in
     * Cairo wall time like `at`. Late once that has passed with no call (owner, 2026-09-15).
     */
    val reminderDueAt: String? = null,
    val reminderLate: Boolean = false,
    /** When the reminder MESSAGE went out, or null - the thing the next day's claiming waits for. */
    val reminderMessageAt: String? = null,
    /**
     * "اللي مردّش" (owner, 2026-09-21): the reminder call went unanswered, and the booking
     * waits for one more ring and a WhatsApp before it is an ordinary booking again. The
     * server decides; [noAnswerCount] and [unreachedMessageSent] say which half is left.
     */
    val unreachedPending: Boolean = false,
    /** The visit's time is two hours gone and nothing says whether the client came. */
    val visitPassed: Boolean = false,
    /** Past and from before today: owed, and holding "مفيش شغل". Today's are recordable but not late. */
    val resultOverdue: Boolean = false,
    val noAnswerCount: Int = 0,
    val unreachedMessageSent: Boolean = false,
    /** Every real call ever logged on the lead, by anyone. */
    val callCount: Int = 0,
    /**
     * The outcomes actually written down, before the phone's own dials are folded in.
     *
     * [callCount] is the larger of the two - dials the rep never wrote up are still real
     * calls - and the dashboard only ever counts outcomes. One word for both is why a card
     * read "اتصلنا به مرتين" beside a dashboard saying 1, always in that direction and
     * never the reverse. Carried so a screen can name which number it is showing.
     */
    val outcomeCount: Int = 0,
    /**
     * The lead's `clientContactVia` / `clientContactAt`, when the row carries them.
     *
     * Null on every row today: only the lead payloads (`GET /leads`, `GET /leads/:id`)
     * select these columns, the follow-up rows do not yet. Parsed anyway so the booking
     * card starts explaining itself the moment the server adds them, without a new build -
     * until then [WrittenContactMemo] covers what this phone itself recorded.
     */
    val clientContactVia: String? = null,
    val clientContactAt: String? = null,
)

/**
 * The four follow-up lists. The wire value is the server's `kind`; [atIsUtc] records which
 * clock that kind's `at` column is in, so the renderer never has to guess.
 */
enum class FollowUpKind(val wire: String, val atIsUtc: Boolean) {
    /** `reminders` rows this rep set by hand. `remind_at`, UTC. */
    SCHEDULED("scheduled", true),

    /** Bookings whose reminder call is this rep's. `scheduled_for`, Cairo wall time already. */
    BOOKINGS("bookings", false),

    /** Claimed before today and never once called. `claimed_at`, UTC. */
    UNTOUCHED("untouched", true),

    /** Called on day one, silent, and still owed calls today. `claimed_at`, UTC. */
    SECOND_DAY("second_day", true),

    /** Bookings the clinic marked examined, for the rep who booked or held them. `scheduled_for`, Cairo wall time. */
    EXAMINED("examined", false),

    /** Visits gone past with no result, oldest first - "عدّى ميعادها". `scheduled_for`, Cairo wall time. */
    ATTENDANCE("attendance", false),
}

/** Per-tab totals for one Cairo day, as `GET /my/followups/counts` reports them. */
data class FollowUpCounts(
    val scheduled: Int,
    val bookings: Int,
    val untouched: Int,
    val secondDay: Int,
    val total: Int,
    /** Listed, not owed: the visits that happened. Stays out of `total`. */
    val examined: Int = 0,
    /** Reminder calls for today's and tomorrow's visits with no answer yet - the call is made the day before. */
    val reminderCallsDue: Int = 0,
    /** WhatsApp reminders owed to clients who confirmed and visit today. */
    val messagesPending: Int = 0,
    /** Examined clients who have not started the plan, with a ring due by today. A reminder; it holds nothing. */
    val planFollowupsDue: Int = 0,
    /** Visits gone past with no تم الكشف / مجاش. These DO hold "مفيش شغل". */
    val attendanceOwed: Int = 0,
    /** Every examined client who has not started - the number on the "تم الكشف" tab. */
    val planFollowupsPending: Int = 0,
)

/**
 * A client who was examined, as the accounts know them: a case, not a lead. One brought in
 * from the old sheet has no lead behind it, so [leadId] may be null and the card rings
 * [phone] directly.
 */
data class PlanFollowUpCase(
    val caseId: Int,
    val caseName: String?,
    val phone: String?,
    /** Every number the case carries, clean - the old sheet sometimes put two in one cell. */
    val phones: List<String> = emptyList(),
    val clinicName: String?,
    val visitDay: String,
    val daysSinceVisit: Int?,
    /** "pending", "started" or "closed". */
    val state: String,
    /** The day the next ring is due, 'YYYY-MM-DD'. */
    val nextOn: String?,
    val due: Boolean,
    val tries: Int,
    val maxTries: Int,
    val lastOutcomeLabel: String?,
    val lastNote: String?,
    val lastAt: String?,
    val leadId: Int?,
    val planStartedOn: String?,
    val closedReasonLabel: String?,
)

data class PlanFollowUpCounts(val pending: Int, val due: Int, val started: Int, val closed: Int)

data class PlanFollowUpPage(val cases: List<PlanFollowUpCase>, val counts: PlanFollowUpCounts)

/** What one ring left behind: the case as it stands now, and the rep's new totals. */
data class PlanFollowUpResult(val case: PlanFollowUpCase?, val counts: PlanFollowUpCounts)

class ApiException(val statusCode: Int, message: String, val body: JSONObject? = null) : Exception(message) {
    /**
     * The server refused an outcome/booking because its own copy of the call log has no
     * connected call to this number yet. The app answers this by syncing the device log
     * and trying once more - see OutcomeSubmitter.
     */
    val needsRealCall: Boolean
        get() = statusCode == 400 && (
            body?.optString("code") == NEEDS_REAL_CALL_CODE ||
                // An older server sends the sentence and no code. Kept as the fallback so
                // this build keeps working against one, and so a *new* refusal that only
                // happens to quote the sentence is still recognised.
                (message ?: "").contains("لازم تتصل بالعميل فعليًا")
            )

    /**
     * What the server says the rep may do instead, when the refusal was the call guard.
     *
     * Built from the refusal, never hard-coded: the channel list is the server's. An older
     * server that sends no fields at all still gets an offer, on the defaults it accepts.
     */
    val writtenContactOffer: WrittenContactOffer?
        get() {
            if (!needsRealCall) return null
            val options = body?.optJSONArray("contactedViaOptions")
            val channels = if (options == null) emptyList() else (0 until options.length()).mapNotNull {
                options.optString(it).takeIf { s -> s.isNotBlank() }
            }
            return WrittenContactOffer(
                channels = channels.ifEmpty { listOf("whatsapp") },
                noteRequired = body?.optBoolean("contactNoteRequired", true) ?: true,
                noteMaxLength = body?.optInt("contactNoteMaxLength", DEFAULT_CONTACT_NOTE_MAX)
                    ?.takeIf { it > 0 } ?: DEFAULT_CONTACT_NOTE_MAX,
            )
        }

    companion object {
        /** The server's own `code` on the call-evidence refusal - the thing to match on. */
        const val NEEDS_REAL_CALL_CODE = "NEEDS_REAL_CALL"

        /** What the server allowed before it started saying so on the refusal. */
        const val DEFAULT_CONTACT_NOTE_MAX = 300
    }
}

/**
 * Thrown by every authenticated request that comes back 401: the token was revoked
 * (admin reset the rep's password) or expired. Screens never handle this themselves -
 * [SessionEvents] carries it to MainActivity, which clears the session and returns the
 * rep to the login screen with an explanation.
 */
class SessionExpiredException : Exception("الجلسة انتهت، سجّل دخول تاني")

/**
 * Process-wide "the session is dead" signal. A StateFlow rather than a callback so any
 * caller - a screen, a background receiver - can raise it without holding a reference
 * to the activity, and the activity can handle it once, in one place.
 */
object SessionEvents {
    private val _expired = kotlinx.coroutines.flow.MutableStateFlow(false)
    val expired: kotlinx.coroutines.flow.StateFlow<Boolean> = _expired

    fun signalExpired() { _expired.value = true }
    fun reset() { _expired.value = false }
}

/**
 * The last lead list the server sent, kept in memory so a screen reached by navigation
 * argument (call_result/{leadId}, auto_dialer/{ids}) can resolve its leads without a
 * second round trip. Empty after process death - callers refetch in that case.
 */
object LeadCache {
    /** Whatever was fetched last, so a screen can draw at once and refresh behind it. */
    val all: List<Lead> get() = leads

    @Volatile var leads: List<Lead> = emptyList()
        private set

    fun update(list: List<Lead>) { leads = list }
    fun find(id: Int): Lead? = leads.firstOrNull { it.id == id }
    fun remove(id: Int) { leads = leads.filter { it.id != id } }
    fun clear() { leads = emptyList() }

    /** Swaps one lead for its fresher copy, so a screen reached by id after an edit sees the edit. */
    fun replace(lead: Lead) {
        leads = if (leads.any { it.id == lead.id }) leads.map { if (it.id == lead.id) lead else it } else leads + lead
    }
}

/**
 * Leads this phone has just recorded a written reply on, and on what.
 *
 * A stand-in for a field, not a second source of truth. The follow-up rows do not carry
 * `clientContactVia` yet, so without this a booking card would go on saying "اتصلنا به
 * مرتين" with nothing beside it the moment after the rep attested, on that very card, to a
 * WhatsApp reply - the exact contradiction this whole change exists to remove. It holds
 * only what this app itself sent and was accepted, and only for the server's own evidence
 * window; the payload wins whenever it carries the field.
 */
object WrittenContactMemo {
    /** The server's REAL_CALL_EVIDENCE_WINDOW_MS. After it, the stamp is stale there too. */
    private const val WINDOW_MS = 24L * 60 * 60 * 1000

    private val byLead = java.util.concurrent.ConcurrentHashMap<Int, Pair<String, Long>>()

    fun record(leadId: Int, channel: String) { byLead[leadId] = channel to System.currentTimeMillis() }

    fun channelFor(leadId: Int): String? =
        byLead[leadId]?.takeIf { System.currentTimeMillis() - it.second < WINDOW_MS }?.first

    fun clear() { byLead.clear() }
}

/**
 * A one-tap WhatsApp link to any Egyptian number with the given text - for the second
 * number the rep added, which the server-rendered link never knows about. The server
 * builds the main link the same way (templates.js toInternational): drop the leading
 * zero, prefix the country code.
 */
/** The client's chat, nothing typed: every WhatsApp button but the doctor's ready-made messages opens this. */
fun whatsappChatUrl(phone: String): String = whatsappUrlFor(phone, "").substringBefore("?text=")

fun whatsappUrlFor(phone: String, text: String): String {
    val digits = phone.filter { it.isDigit() }
    val intl = when {
        // A stored number that carries its own country code - a Sudanese +249… - is
        // already international; the server stores those with the plus for this reason.
        phone.trim().startsWith("+") -> digits
        digits.startsWith("20") -> digits
        digits.startsWith("0") -> "20" + digits.drop(1)
        else -> "20$digits"
    }
    return "https://wa.me/$intl?text=" + URLEncoder.encode(text, "UTF-8")
}

object ApiClient {

    private val baseUrl = BuildConfig.API_BASE_URL

    private suspend fun request(
        path: String,
        method: String,
        token: String? = null,
        body: JSONObject? = null,
    ): JSONObject = withContext(Dispatchers.IO) {
        val connection = URL("$baseUrl$path").openConnection() as HttpURLConnection
        connection.requestMethod = method
        connection.setRequestProperty("Content-Type", "application/json")
        // Names the build on every request, so the dashboard can show which version each rep
        // is on and find one that has fallen behind.
        connection.setRequestProperty("X-App-Version", BuildConfig.VERSION_CODE.toString())
        token?.let { connection.setRequestProperty("Authorization", "Bearer $it") }
        connection.connectTimeout = 10_000
        connection.readTimeout = 10_000

        if (body != null) {
            connection.doOutput = true
            connection.outputStream.use { it.write(body.toString().toByteArray()) }
        }

        val status = connection.responseCode
        val stream = if (status in 200..299) connection.inputStream else connection.errorStream
        val text = stream?.bufferedReader()?.use { it.readText() } ?: "{}"
        val json = if (text.isBlank()) JSONObject() else JSONObject(text)

        if (status == 401 && token != null) {
            // Only an authenticated call can mean "your session is gone" - a 401 on
            // /login is simply a wrong password and stays an ApiException.
            SessionEvents.signalExpired()
            throw SessionExpiredException()
        }
        if (status !in 200..299) {
            throw ApiException(status, json.optString("error", "Request failed ($status)"), json)
        }
        json
    }

    /**
     * A nullable string field, done right: `JSONObject.optString` on a JSON `null` value
     * returns the literal four-character string "null", not blank - a well-known org.json
     * trap that silently prints "— null" onto a UI expecting this to behave like Kotlin
     * null. `isNull` is what actually distinguishes "absent/null" from "present and non-empty".
     */
    private fun optNullableString(obj: JSONObject, name: String): String? =
        if (obj.isNull(name)) null else obj.optString(name).takeIf { it.isNotBlank() }

    private fun parseNextAction(obj: JSONObject): NextAction? {
        val next = obj.optJSONObject("nextAction") ?: return null
        return NextAction(
            next.optString("action"),
            next.optString("label"),
            next.optInt("callsLeftToday"),
            next.optInt("dayIndex"),
        )
    }

    private fun parseMessage(obj: JSONObject?): MessageText? {
        if (obj == null) return null
        return MessageText(
            obj.optString("label"),
            obj.optString("text"),
            obj.optString("whatsappUrl"),
        )
    }

    suspend fun login(phone: String, password: String): Pair<String, String> {
        val json = request(
            "/login", "POST",
            body = JSONObject().put("phone", phone).put("password", password),
        )
        val token = json.getString("token")
        val name = json.getJSONObject("user").getString("name")
        return token to name
    }

    /**
     * Ends the session on the server, so the token stops working there and not only on
     * this phone. Forgetting it locally used to be the whole of signing out, which left a
     * copied token good for the rest of its seven days.
     */
    suspend fun logout(token: String) {
        request("/logout", "POST", token = token, body = JSONObject())
    }

    private fun parseLead(obj: JSONObject): Lead = Lead(
        id = obj.getInt("id"),
        name = obj.optString("name", ""),
        phone = obj.getString("phone"),
        whatsappPhone = optNullableString(obj, "whatsappPhone"),
        status = obj.optString("status", "new"),
        activeBookingId = if (obj.isNull("activeBookingId")) null else obj.optInt("activeBookingId").takeIf { it > 0 },
        activeBookingAt = optNullableString(obj, "activeBookingAt"),
        nextAction = parseNextAction(obj),
        attemptsToday = obj.optInt("attemptsToday"),
        attemptsTotal = obj.optInt("attemptsTotal"),
        whatsappCount = obj.optInt("whatsappCount"),
        doctorName = optNullableString(obj, "doctorName"),
        serviceName = optNullableString(obj, "serviceName"),
        notes = optNullableString(obj, "notes"),
        altName = optNullableString(obj, "altName"),
        altPhone = optNullableString(obj, "altPhone"),
        source = optNullableString(obj, "source"),
        caseName = optNullableString(obj, "caseName"),
        callCount = obj.optInt("callCount"),
        outcomeCount = obj.optInt("outcomeCount", obj.optInt("callCount")),
        mine = obj.optBoolean("mine", true),
        ownerName = optNullableString(obj, "ownerName"),
        claimedAt = optNullableString(obj, "claimed_at"),
        closeReason = optNullableString(obj, "closeReason"),
        clientContactAt = optNullableString(obj, "clientContactAt"),
        clientContactVia = optNullableString(obj, "clientContactVia"),
    )

    /** The number is already a lead. Carries whose, so the dialog can open it or point at the history. */
    class DuplicateLeadException(message: String, val leadId: Int, val mine: Boolean, val ownerName: String?) : Exception(message)

    /** The doctors this rep can add a lead under, primary first. */
    suspend fun getMyDoctors(token: String): List<LinkedDoctor> {
        val json = request("/my/doctors", "GET", token = token)
        val array = json.getJSONArray("doctors")
        return (0 until array.length()).map { i -> array.getJSONObject(i).let { LinkedDoctor(it.getInt("id"), it.getString("name")) } }
    }

    /** A lead the rep types in. Throws [DuplicateLeadException] when the number is known already. */
    suspend fun createLead(token: String, name: String, phone: String, whatsappPhone: String?, notes: String?, doctorId: Int?): Lead {
        val body = JSONObject().put("name", name).put("phone", phone)
        whatsappPhone?.let { body.put("whatsappPhone", it) }
        notes?.let { body.put("notes", it) }
        doctorId?.let { body.put("doctorId", it) }
        val json = try {
            request("/leads", "POST", token = token, body = body)
        } catch (e: ApiException) {
            if (e.statusCode == 409 && e.body != null) {
                throw DuplicateLeadException(
                    e.message ?: "الرقم ده موجود",
                    e.body.optInt("leadId"),
                    e.body.optBoolean("mine", false),
                    optNullableString(e.body, "ownerName"),
                )
            }
            throw e
        }
        val lead = parseLead(json.getJSONObject("lead"))
        LeadCache.replace(lead)
        return lead
    }

    /** Today's target and standing, from GET /my/target. */
    /** Bookings this rep took today - from the server, since the phone's own log knows nothing of them. */
    suspend fun getBookingsMadeToday(token: String): Int =
        request("/my/bookings-made", "GET", token = token).optInt("count")

    suspend fun getMyTarget(token: String): DailyTarget {
        val json = request("/my/target", "GET", token = token)
        val badge = json.optJSONObject("badge")
        return DailyTarget(
            callsTarget = if (json.isNull("callsTarget")) null else json.optInt("callsTarget"),
            minutesTarget = if (json.isNull("minutesTarget")) null else json.optInt("minutesTarget"),
            status = badge?.optString("status", "pending") ?: "pending",
            reason = badge?.let { optNullableString(it, "reason") },
        )
    }

    /** The rep's record, searched by name or number: every lead they ever held or called. */
    suspend fun searchLeadHistory(token: String, query: String): List<Lead> {
        val q = java.net.URLEncoder.encode(query, "UTF-8")
        val json = request("/leads/history?q=$q&pageSize=100", "GET", token = token)
        val array = json.getJSONArray("leads")
        return (0 until array.length()).map { i -> parseLead(array.getJSONObject(i)) }
    }

    /** Brings a lead back from history onto this rep's list. A 409 means a colleague is working it. */
    suspend fun reopenLead(token: String, leadId: Int): Lead {
        val json = request("/leads/$leadId/reopen", "POST", token = token, body = JSONObject())
        val lead = parseLead(json.getJSONObject("lead"))
        LeadCache.replace(lead)
        return lead
    }

    /** The lead's own doctor's ready-made messages, rendered for this lead, with the chat link. */
    suspend fun getDoctorMessages(token: String, leadId: Int): Pair<String?, List<DoctorMessage>> {
        val json = request("/leads/$leadId/doctor-messages", "GET", token = token)
        val array = json.getJSONArray("messages")
        val list = (0 until array.length()).map { i ->
            val obj = array.getJSONObject(i)
            DoctorMessage(obj.getInt("id"), obj.getString("title"), obj.getString("text"), optNullableString(obj, "whatsappUrl"))
        }
        return optNullableString(json, "doctorName") to list
    }

    suspend fun getLeads(token: String): List<Lead> {
        val json = request("/leads", "GET", token = token)
        val array = json.getJSONArray("leads")
        val list = (0 until array.length()).map { i -> parseLead(array.getJSONObject(i)) }
        LeadCache.update(list)
        return list
    }

    /**
     * One lead, as the server sees it right now. The auto-dialer asks this before every
     * ring, so a lead somebody else already reached, or one that had its two calls today,
     * is skipped instead of dialled off a list that is minutes old. 404 means it is no
     * longer this rep's.
     */
    /**
     * The lead's whole story: outcomes, bookings and their dates, reminder calls, the
     * WhatsApp, and the phone calls themselves.
     *
     * The lead screen had none of it, so a rep whose client rang back could not say whether
     * she had an appointment, whether it had moved, or whether anyone had reached her.
     */
    suspend fun getLeadActivity(token: String, leadId: Int): LeadActivity {
        val json = request("/leads/$leadId/activity", "GET", token = token)
        val events = mutableListOf<LeadEvent>()
        val rawEvents = json.optJSONArray("events")
        if (rawEvents != null) {
            for (i in 0 until rawEvents.length()) {
                val o = rawEvents.getJSONObject(i)
                events.add(
                    LeadEvent(
                        type = o.optString("type"),
                        time = optNullableString(o, "time"),
                        label = o.optString("label"),
                        repName = optNullableString(o, "repName"),
                        status = optNullableString(o, "status"),
                    ),
                )
            }
        }
        val calls = mutableListOf<LeadPhoneCall>()
        val rawCalls = json.optJSONArray("phoneCalls")
        if (rawCalls != null) {
            for (i in 0 until rawCalls.length()) {
                val o = rawCalls.getJSONObject(i)
                calls.add(
                    LeadPhoneCall(
                        direction = o.optString("direction"),
                        directionLabel = o.optString("directionLabel"),
                        durationSeconds = o.optInt("durationSeconds"),
                        occurredAt = o.optLong("occurredAt"),
                        repName = optNullableString(o, "repName"),
                        matched = o.optBoolean("matched"),
                    ),
                )
            }
        }
        return LeadActivity(events, calls)
    }

    suspend fun getLead(token: String, leadId: Int): Lead {
        val lead = parseLead(request("/leads/$leadId", "GET", token = token).getJSONObject("lead"))
        LeadCache.replace(lead)
        return lead
    }

    /**
     * The rep's own edits: a name for a nameless lead, a second contact, the notes. Only
     * the fields passed non-null are sent; an empty string clears a field on the server.
     * Returns the lead as stored, which is what the screen should show from then on.
     */
    suspend fun patchLead(
        token: String,
        leadId: Int,
        name: String? = null,
        altName: String? = null,
        altPhone: String? = null,
        notes: String? = null,
        /** Only for a lead the rep typed in (source 'rep'); the server refuses it otherwise. */
        phone: String? = null,
        whatsappPhone: String? = null,
    ): Lead {
        val body = JSONObject()
        phone?.let { body.put("phone", it) }
        whatsappPhone?.let { body.put("whatsappPhone", it) }
        name?.let { body.put("name", it) }
        altName?.let { body.put("altName", it) }
        altPhone?.let { body.put("altPhone", it) }
        notes?.let { body.put("notes", it) }
        val lead = parseLead(request("/leads/$leadId", "PATCH", token = token, body = body).getJSONObject("lead"))
        LeadCache.replace(lead)
        return lead
    }

    /**
     * kind defaults to "lead" - an outcome logged after an actual call. Pass "manual" for
     * a status set by hand with no call behind it (the home screen's edit-status and
     * close actions), so it moves the lead's status without counting toward the
     * worksheet's attempt columns or any "calls made" figure - the server only counts
     * kind = "lead" for those.
     */
    suspend fun postCallResult(
        token: String,
        leadId: Int,
        outcome: String,
        kind: String = "lead",
        direction: String? = null,
        durationSeconds: Int? = null,
        /** Saved with the outcome in one write. Null leaves the lead's notes as they are. */
        notes: String? = null,
        /**
         * When to call back, for a "follow_up" outcome. Written in the same transaction as
         * the outcome, so a refused outcome can no longer leave a promise behind it.
         */
        remindAtIsoUtc: String? = null,
        /**
         * The rep's word that the client answered in writing, for an outcome the server
         * would otherwise refuse for want of a connected call. The server records it on the
         * lead and forces the result row to kind = "manual", so no phone call that never
         * happened lands in anyone's call figures.
         */
        writtenContact: WrittenContact? = null,
    ) {
        val body = JSONObject().put("leadId", leadId).put("outcome", outcome).put("kind", kind)
        direction?.let { body.put("direction", it) }
        durationSeconds?.let { body.put("durationSeconds", it) }
        notes?.let { body.put("notes", it) }
        remindAtIsoUtc?.let { body.put("remindAt", it) }
        writtenContact?.let { body.put("contactedVia", it.channel).put("contactNote", it.note) }
        request("/call-results", "POST", token = token, body = body)
    }

    suspend fun getServices(token: String): List<Service> {
        val json = request("/services", "GET", token = token)
        val array = json.getJSONArray("services")
        return (0 until array.length()).map { i ->
            val obj = array.getJSONObject(i)
            Service(obj.getInt("id"), obj.getString("name"))
        }
    }

    /**
     * Whether a newer build is sitting on the server, and where to get it.
     *
     * There is no Play Store distribution here - reps sideload from a link. `version.json`
     * is a static file dropped into backend/public/downloads/ alongside the APK itself, so
     * shipping an update is "replace two files and deploy", nothing more. Unauthenticated
     * on purpose: this has to work before a rep is even able to log in with today's build.
     */
    suspend fun checkForUpdate(): AppUpdateInfo? = try {
        val json = request("/downloads/version.json", "GET")
        AppUpdateInfo(
            versionCode = json.getInt("versionCode"),
            versionName = json.optString("versionName", ""),
            url = json.getString("url"),
            notes = optNullableString(json, "notes"),
        )
    } catch (_: Exception) {
        // No worse than an old build that predates this check entirely - the app just
        // carries on without knowing.
        null
    }

    /**
     * Records a booking and returns the copy-ready summary.
     *
     * The server writes the call result and moves the lead's status in the same
     * transaction, so this replaces - rather than accompanies - a `postCallResult` call
     * with the "booked" outcome.
     */
    /**
     * Records that the client answered in writing, without logging an outcome yet.
     *
     * The refusal-then-dialog path still exists and still works. This is the same evidence
     * taken up front, for a rep who already knows the conversation is happening in the
     * chat: record it, then log whatever the conversation reached - مهتم, a booking,
     * anything - without walking into a refusal first.
     */
    suspend fun recordWrittenContact(token: String, leadId: Int, contact: WrittenContact): Lead {
        val body = JSONObject().put("contactedVia", contact.channel).put("contactNote", contact.note)
        val json = request("/leads/$leadId/written-contact", "POST", token = token, body = body)
        val lead = parseLead(json.getJSONObject("lead"))
        LeadCache.replace(lead)
        return lead
    }

    suspend fun createBooking(
        token: String,
        leadId: Int,
        serviceId: Int?,
        scheduledFor: String,
        notes: String?,
        /** The patient's name when it is not the lead's; blank means the lead is the patient. */
        caseName: String? = null,
        /**
         * The chat the client agreed in, when there was no phone call. Booking was the last
         * guarded action with no written way out; a client who says yes to a time in the
         * chat is booking as truly as one who says it on the phone.
         */
        writtenContact: WrittenContact? = null,
    ): CreatedBooking {
        val body = JSONObject()
            .put("leadId", leadId)
            .put("scheduledFor", scheduledFor)
        if (serviceId != null) body.put("serviceId", serviceId)
        if (!notes.isNullOrBlank()) body.put("notes", notes)
        if (!caseName.isNullOrBlank()) body.put("caseName", caseName.trim())
        writtenContact?.let { body.put("contactedVia", it.channel).put("contactNote", it.note) }

        val json = request("/bookings", "POST", token = token, body = body)
        return CreatedBooking(json.getInt("id"), parseMessage(json.optJSONObject("summary")))
    }

    /**
     * Everything outstanding for this rep: today's reminder calls and overdue follow-ups.
     * One call rather than two, since the notification needs both counts together.
     */
    suspend fun getWorklist(token: String): Triple<Int, Int, Int> {
        val json = request("/my/worklist", "GET", token = token)
        return Triple(json.optInt("reminders"), json.optInt("overdue"), json.optInt("total"))
    }

    /**
     * Whether the rep may pull another batch right now, and what is waiting.
     *
     * Every rule behind [canClaim] - the office-hours window, the cap on how many
     * uncalled leads someone may hold - is decided by the server. This carries the
     * answer, not a copy of the reasoning, so an old build can never talk itself into
     * claiming when it should not.
     */
    suspend fun getClaimStatus(token: String): ClaimStatus {
        val json = request("/my/claim-status", "GET", token = token)
        val window = json.getJSONObject("window")
        val sizes = json.getJSONArray("batchSizes")
        val tiers = json.getJSONArray("tiers")
        return ClaimStatus(
            canClaim = json.optBoolean("canClaim"),
            windowOpen = window.optBoolean("open"),
            windowFrom = window.optString("from"),
            windowTo = window.optString("to"),
            uncalledHeld = json.optInt("uncalledHeld"),
            messagesOwed = json.optInt("messagesOwed"),
            messagesPending = json.optInt("messagesPending"),
            holdLimit = json.optInt("holdLimit"),
            totalAvailable = json.optInt("totalAvailable"),
            batchSizes = (0 until sizes.length()).map { sizes.getInt(it) },
            tiers = (0 until tiers.length()).map { i ->
                val t = tiers.getJSONObject(i)
                ClaimTier(
                    tier = t.optInt("tier"),
                    doctorName = t.optString("doctorName", ""),
                    available = t.optInt("available"),
                )
            },
            todo = json.optJSONObject("todo")?.let { t ->
                TodoCounts(
                    t.optInt("scheduled"), t.optInt("untouched"), t.optInt("secondDay"), t.optInt("bookings"), t.optInt("total"),
                    t.optInt("messages"), t.optInt("attendance"),
                )
            } ?: TodoCounts(0, 0, 0, 0, 0),
            noWork = json.optJSONObject("noWork")?.let { parseNoWork(it) } ?: NoWorkStatus(false, 0, 5, 45, null, false),
            uncalledIds = json.optJSONArray("uncalledIds")?.let { a -> (0 until a.length()).map { a.getInt(it) } },
            // `lastBatch: null` is a real answer ("never pulled"); a missing key is an older server.
            lastBatchIds = if (!json.has("lastBatch")) null
            else json.optJSONObject("lastBatch")?.optJSONArray("leadIds")?.let { a -> (0 until a.length()).map { a.getInt(it) } } ?: emptyList(),
        )
    }

    /** The rep says there is nothing to do; the server checks that it is true and counts the press. */
    suspend fun postNoWork(token: String): NoWorkStatus {
        val json = request("/my/no-work", "POST", token = token, body = JSONObject())
        return parseNoWork(json.getJSONObject("noWork"))
    }

    private fun parseNoWork(n: JSONObject) = NoWorkStatus(
        available = n.optBoolean("available"),
        pressesToday = n.optInt("pressesToday"),
        required = n.optInt("required", 5),
        gapMinutes = n.optInt("gapMinutes", 45),
        nextAllowedAt = optNullableString(n, "nextAllowedAt"),
        done = n.optBoolean("done"),
    )

    /** Removes a lead the rep typed in themselves. The server refuses any other kind, and one with a booking. */
    suspend fun deleteLead(token: String, leadId: Int) {
        request("/leads/$leadId", "DELETE", token = token)
        LeadCache.remove(leadId)
    }

    /** The reminder message went out for this booking - what the appointment day's claim gate reads. */
    suspend fun markReminderMessage(token: String, bookingId: Int) {
        request("/bookings/$bookingId/reminder-message", "POST", token = token, body = JSONObject())
    }

    /** Corrects the patient's name on a booking the rep holds. */
    suspend fun renameBookingCase(token: String, bookingId: Int, caseName: String): String? {
        val json = request("/bookings/$bookingId/case-name", "PATCH", token = token, body = JSONObject().put("caseName", caseName))
        return optNullableString(json, "caseName")
    }

    /** Pulls a batch. Returns how many actually arrived, which can be fewer than asked. */
    suspend fun claimLeads(token: String, count: Int): Int {
        val json = request("/my/claim", "POST", token = token, body = JSONObject().put("count", count))
        return json.optInt("claimed")
    }

    suspend fun getTodayReminders(token: String): List<ReminderBooking> {
        val json = request("/bookings/today", "GET", token = token)
        val array = json.getJSONArray("bookings")
        return (0 until array.length()).map { i ->
            val obj = array.getJSONObject(i)
            ReminderBooking(
                obj.getInt("id"),
                obj.getInt("leadId"),
                obj.optString("leadName"),
                obj.optString("leadPhone"),
                obj.optString("doctorName"),
                obj.optString("serviceName"),
                obj.optString("scheduledFor"),
                obj.optString("bookedByName"),
                obj.optBoolean("isReassigned"),
                obj.optJSONObject("script")?.optString("text").orEmpty(),
            )
        }
    }

    suspend fun postReminderCall(
        token: String,
        bookingId: Int,
        outcome: String,
        rescheduledTo: String? = null,
        /** See [postCallResult]. Rides into the booking's own timeline, which the clinic reads. */
        writtenContact: WrittenContact? = null,
    ) {
        val body = JSONObject().put("outcome", outcome)
        if (rescheduledTo != null) body.put("rescheduledTo", rescheduledTo)
        writtenContact?.let { body.put("contactedVia", it.channel).put("contactNote", it.note) }
        request("/bookings/$bookingId/reminder-call", "POST", token = token, body = body)
    }

    /**
     * Records whether the client actually turned up: "تم الكشف" or "مجاش".
     *
     * Whether a visit happened is the clinic's fact, and the dashboard is still where a
     * recorded one is corrected - this is the rep who is on the phone with the clinic that
     * afternoon saying so at the time. The server writes it through the same function the
     * dashboard uses, so the clinic's own page reads it as attended either way, and tags
     * the event as rep-reported so anyone can see who said so.
     *
     * Returns the outcome the server settled on ("examined" / "no_show").
     */
    suspend fun postBookingAttendance(token: String, bookingId: Int, attended: Boolean): String {
        val json = request(
            "/bookings/$bookingId/attendance", "POST", token = token,
            body = JSONObject().put("attended", attended),
        )
        return json.optString("outcome", if (attended) "examined" else "no_show")
    }

    suspend fun getMessage(token: String, leadId: Int, key: String): MessageText? {
        val encodedKey = URLEncoder.encode(key, "UTF-8")
        return parseMessage(request("/leads/$leadId/message/$encodedKey", "GET", token = token))
    }

    /** Records a send and returns the running total, so the card can update without a refetch. */
    suspend fun markWhatsappSent(token: String, leadId: Int): Int {
        val json = request("/leads/$leadId/whatsapp-sent", "POST", token = token, body = JSONObject())
        return json.optInt("whatsappCount")
    }

    suspend fun postReminder(
        token: String,
        leadId: Int,
        remindAtIsoUtc: String,
        writtenContact: WrittenContact? = null,
    ) {
        val body = JSONObject().put("leadId", leadId).put("remindAt", remindAtIsoUtc)
        writtenContact?.let { body.put("contactedVia", it.channel).put("contactNote", it.note) }
        request("/reminders", "POST", token = token, body = body)
    }

    /**
     * One of the four follow-up lists.
     *
     * [from] / [to] are inclusive `yyyy-MM-dd` **Cairo days**, compared server-side against
     * whichever date column that kind is keyed on. Both null means "everything, past and
     * future" - which is the default the screen opens on, deliberately: the bug that
     * started all this was rows existing on the server and being hidden by a filter.
     *
     * Only [FollowUpKind.SCHEDULED] and [FollowUpKind.BOOKINGS] are dated lists. The other
     * two answer "who is waiting right now" and the server ignores from/to for them, so
     * callers must not send a range there: "untouched" is already pinned to "claimed
     * before today", and asking it for today contradicted itself and returned nothing.
     */
    suspend fun getFollowUps(
        token: String,
        kind: FollowUpKind,
        from: String? = null,
        to: String? = null,
        /** Bookings only: the days the appointment was *taken* on, not the days it is for. */
        bookedFrom: String? = null,
        bookedTo: String? = null,
        limit: Int = 200,
    ): List<FollowUpItem> {
        val query = StringBuilder("/my/followups?kind=${kind.wire}&limit=$limit")
        from?.let { query.append("&from=").append(URLEncoder.encode(it, "UTF-8")) }
        to?.let { query.append("&to=").append(URLEncoder.encode(it, "UTF-8")) }
        bookedFrom?.let { query.append("&bookedFrom=").append(URLEncoder.encode(it, "UTF-8")) }
        bookedTo?.let { query.append("&bookedTo=").append(URLEncoder.encode(it, "UTF-8")) }
        val json = request(query.toString(), "GET", token = token)
        val array = json.getJSONArray("items")
        return (0 until array.length()).map { i ->
            val obj = array.getJSONObject(i)
            FollowUpItem(
                leadId = obj.getInt("leadId"),
                leadName = obj.optString("leadName"),
                leadPhone = obj.optString("leadPhone"),
                whatsappPhone = optNullableString(obj, "whatsappPhone"),
                at = obj.optString("at"),
                status = obj.optString("status"),
                doctorName = optNullableString(obj, "doctorName"),
                serviceName = optNullableString(obj, "serviceName"),
                notes = optNullableString(obj, "notes"),
                altName = optNullableString(obj, "altName"),
                altPhone = optNullableString(obj, "altPhone"),
                attemptsToday = obj.optInt("attemptsToday"),
                attemptsTotal = obj.optInt("attemptsTotal"),
                nextAction = parseNextAction(obj),
                reminderId = if (obj.isNull("reminderId")) null else obj.optInt("reminderId"),
                reminderReason = obj.optString("reminderReason").takeIf { it.isNotBlank() && !obj.isNull("reminderReason") },
                reminderReasonLabel = obj.optString("reminderReasonLabel").takeIf { it.isNotBlank() && !obj.isNull("reminderReasonLabel") },
                bookingId = if (obj.isNull("bookingId")) null else obj.optInt("bookingId"),
                bookingNotes = optNullableString(obj, "bookingNotes"),
                caseName = optNullableString(obj, "caseName"),
                bookedAt = optNullableString(obj, "bookedAt"),
                reminderCallAt = optNullableString(obj, "reminderCallAt"),
                reminderOutcome = optNullableString(obj, "reminderOutcome"),
                reminderDueAt = optNullableString(obj, "reminderDueAt"),
                reminderLate = obj.optBoolean("reminderLate"),
                reminderMessageAt = optNullableString(obj, "reminderMessageAt"),
                unreachedPending = obj.optBoolean("unreachedPending"),
                visitPassed = obj.optBoolean("visitPassed"),
                resultOverdue = obj.optBoolean("resultOverdue"),
                noAnswerCount = obj.optInt("noAnswerCount"),
                unreachedMessageSent = obj.optBoolean("unreachedMessageSent"),
                callCount = obj.optInt("callCount"),
                outcomeCount = obj.optInt("outcomeCount", obj.optInt("callCount")),
                clientContactVia = optNullableString(obj, "clientContactVia"),
                clientContactAt = optNullableString(obj, "clientContactAt"),
            )
        }
    }

    /**
     * The four counts as the lists open: every scheduled follow-up and pending booking, past
     * and future, plus the two state lists. The server ignores [date] on purpose (it is the
     * dashboard's per-day figure that takes one), and no caller passes it; it stays for the
     * wire shape only.
     */
    suspend fun getFollowUpCounts(token: String, date: String? = null): FollowUpCounts {
        val path = if (date == null) "/my/followups/counts"
        else "/my/followups/counts?date=" + URLEncoder.encode(date, "UTF-8")
        val json = request(path, "GET", token = token)
        return FollowUpCounts(
            scheduled = json.optInt("scheduled"),
            bookings = json.optInt("bookings"),
            untouched = json.optInt("untouched"),
            secondDay = json.optInt("secondDay"),
            examined = json.optInt("examined"),
            reminderCallsDue = json.optInt("reminderCallsDue", -1).let { if (it < 0) json.optInt("bookings") else it },
            messagesPending = json.optInt("messagesPending"),
            planFollowupsDue = json.optInt("planFollowupsDue"),
            attendanceOwed = json.optInt("attendanceOwed"),
            planFollowupsPending = json.optInt("planFollowupsPending"),
            total = json.optInt("total"),
        )
    }

    private fun parsePlanCase(o: JSONObject) = PlanFollowUpCase(
        caseId = o.getInt("caseId"),
        caseName = optNullableString(o, "caseName"),
        phone = optNullableString(o, "phone"),
        phones = o.optJSONArray("phones")?.let { a -> (0 until a.length()).map { a.getString(it) } } ?: emptyList(),
        clinicName = optNullableString(o, "clinicName"),
        visitDay = o.optString("visitDay"),
        daysSinceVisit = if (o.isNull("daysSinceVisit")) null else o.optInt("daysSinceVisit"),
        state = o.optString("state", "pending"),
        nextOn = optNullableString(o, "nextOn"),
        due = o.optBoolean("due"),
        tries = o.optInt("tries"),
        maxTries = o.optInt("maxTries", 4),
        lastOutcomeLabel = optNullableString(o, "lastOutcomeLabel"),
        lastNote = optNullableString(o, "lastNote"),
        lastAt = optNullableString(o, "lastAt"),
        leadId = if (o.isNull("leadId")) null else o.optInt("leadId"),
        planStartedOn = optNullableString(o, "planStartedOn"),
        closedReasonLabel = optNullableString(o, "closedReasonLabel"),
    )

    private fun parsePlanCounts(o: JSONObject?) = PlanFollowUpCounts(
        pending = o?.optInt("pending") ?: 0,
        due = o?.optInt("due") ?: 0,
        started = o?.optInt("started") ?: 0,
        closed = o?.optInt("closed") ?: 0,
    )

    /**
     * One tab of the rep's examined clients: "pending" (not started), "started" or "closed".
     * With [query], every tab at once - the name, the clinic or any part of the number.
     */
    suspend fun getPlanFollowUps(token: String, tab: String, query: String? = null): PlanFollowUpPage {
        val path = "/my/plan-followups?tab=" + URLEncoder.encode(tab, "UTF-8") +
            (if (query.isNullOrBlank()) "" else "&q=" + URLEncoder.encode(query, "UTF-8"))
        val json = request(path, "GET", token = token)
        val rows = json.optJSONArray("cases")
        return PlanFollowUpPage(
            cases = if (rows == null) emptyList() else (0 until rows.length()).map { parsePlanCase(rows.getJSONObject(it)) },
            counts = parsePlanCounts(json.optJSONObject("counts")),
        )
    }

    /**
     * One ring to an examined client who has not started: "will_start" or "undecided" (with
     * the day to ring again, or none for a week on), "no_answer", "started", or
     * "not_continuing" with its reason. The three that say the client answered need the same call evidence as any
     * other outcome - see [postCallResult] for [writtenContact].
     */
    suspend fun postPlanFollowUp(
        token: String,
        caseId: Int,
        outcome: String,
        nextOn: String? = null,
        note: String? = null,
        reason: String? = null,
        writtenContact: WrittenContact? = null,
    ): PlanFollowUpResult {
        val body = JSONObject().put("outcome", outcome)
        if (nextOn != null) body.put("nextOn", nextOn)
        if (!note.isNullOrBlank()) body.put("note", note)
        if (reason != null) body.put("reason", reason)
        writtenContact?.let { body.put("contactedVia", it.channel).put("contactNote", it.note) }
        val json = request("/my/plan-followups/$caseId/outcome", "POST", token = token, body = body)
        return PlanFollowUpResult(
            case = json.optJSONObject("case")?.let { parsePlanCase(it) },
            counts = parsePlanCounts(json.optJSONObject("counts")),
        )
    }

    /**
     * "بدأت الخطة" said outright from the "الخطة العلاجية" tab, or taken back: no ring, no
     * evidence (owner, 2026-09-24). The case must be this rep's - chased or credited.
     */
    suspend fun postPlanStarted(token: String, caseId: Int, started: Boolean): PlanFollowUpResult {
        val body = JSONObject().put("started", started)
        val json = request("/my/plan-cases/$caseId/started", "POST", token = token, body = body)
        return PlanFollowUpResult(
            case = json.optJSONObject("case")?.let { parsePlanCase(it) },
            counts = parsePlanCounts(json.optJSONObject("counts")),
        )
    }

    /**
     * Drops one of this rep's own scheduled follow-ups. The server is the source of truth
     * for these now, so cancelling has to reach it - cancelling only the local alarm would
     * leave the row alive and the next login would re-arm what the rep just dismissed.
     */
    suspend fun deleteReminder(token: String, reminderId: Int) {
        request("/reminders/$reminderId", "DELETE", token = token)
    }

    /** One entry the device reported, on its way up to the server's own copy of the call log. */
    data class OutgoingCallLogEntry(
        /**
         * The device call log's own row id. The server keys the stored call on it, so a
         * resync that corrects a call - the duration the dialer filled in at hang-up, a
         * direction it first reported wrong - lands on the same row instead of being
         * discarded, and two real calls in the same second stay two rows.
         */
        val deviceCallId: Long,
        val phoneNumber: String,
        val direction: String,
        val durationSeconds: Int,
        val occurredAt: Long,
        val cachedName: String?,
        /** Which SIM/line placed this call, so "الأحدث" can filter to work calls later even after this syncs. */
        val phoneAccountId: String?,
    )

    /**
     * What the server did with one uploaded batch.
     *
     * [skipped] is the half that used to be thrown away: the server answers 200 to a batch
     * it refused row by row - anything stamped well ahead of its own clock, or older than
     * its two-week window - and reading only [synced] made those losses look exactly like
     * calls the server already had. See [CallLogSync].
     *
     * [skipReason] is the server's own word for why the largest share of them went
     * ("future", "too_old", "malformed", "rejected"). Guessing it here would put the wrong
     * fix in front of the rep: "ظبط ساعة الموبايل" is useless advice to someone whose phone
     * was simply switched off for three weeks.
     */
    data class CallLogSyncResult(val synced: Int, val skipped: Int, val skipReason: String? = null)

    /** Uploads one batch and reports what the server stored, and what it refused. */
    suspend fun syncCallLog(token: String, entries: List<OutgoingCallLogEntry>): CallLogSyncResult {
        val array = org.json.JSONArray()
        for (entry in entries) {
            array.put(
                JSONObject()
                    .put("deviceCallId", entry.deviceCallId)
                    .put("phoneNumber", entry.phoneNumber)
                    .put("direction", entry.direction)
                    .put("durationSeconds", entry.durationSeconds)
                    .put("occurredAt", entry.occurredAt)
                    .put("cachedName", entry.cachedName ?: JSONObject.NULL)
                    .put("phoneAccountId", entry.phoneAccountId ?: JSONObject.NULL),
            )
        }
        val json = request("/call-log/sync", "POST", token = token, body = JSONObject().put("entries", array))
        return CallLogSyncResult(
            synced = json.optInt("synced"),
            skipped = json.optInt("skipped"),
            skipReason = dominantSkipReason(json.optJSONArray("skippedDetail")),
        )
    }

    /** The reason the server gave for most of what it refused, or null if it gave none. */
    private fun dominantSkipReason(detail: org.json.JSONArray?): String? {
        if (detail == null || detail.length() == 0) return null
        val tally = mutableMapOf<String, Int>()
        for (i in 0 until detail.length()) {
            val reason = detail.optJSONObject(i)?.optString("reason").orEmpty()
            if (reason.isNotEmpty()) tally[reason] = (tally[reason] ?: 0) + 1
        }
        return tally.maxByOrNull { it.value }?.key
    }

    /** One call from the server's persisted copy of this rep's call log - survives the device log being cleared. */
    data class RemoteCallLogEntry(
        val id: Int,
        val phoneNumber: String,
        val direction: String,
        val durationSeconds: Int,
        val occurredAt: Long,
        val leadId: Int?,
        val leadName: String?,
        val cachedName: String?,
        val phoneAccountId: String?,
    )

    suspend fun getRecentCallLog(token: String, limit: Int = 50): List<RemoteCallLogEntry> {
        val json = request("/call-log/recent?limit=$limit", "GET", token = token)
        val array = json.getJSONArray("entries")
        return (0 until array.length()).map { i ->
            val obj = array.getJSONObject(i)
            RemoteCallLogEntry(
                id = obj.getInt("id"),
                phoneNumber = obj.getString("phoneNumber"),
                direction = obj.getString("direction"),
                durationSeconds = obj.optInt("durationSeconds"),
                occurredAt = obj.optLong("occurredAt"),
                leadId = if (obj.isNull("leadId")) null else obj.optInt("leadId"),
                leadName = optNullableString(obj, "leadName"),
                cachedName = optNullableString(obj, "cachedName"),
                phoneAccountId = optNullableString(obj, "phoneAccountId"),
            )
        }
    }

    suspend fun postDailyStats(
        token: String,
        date: String,
        answeredCount: Int,
        noAnswerCount: Int,
        talkSeconds: Long,
        activeWorkSeconds: Long,
        workStartAtIsoUtc: String?,
        workEndAtIsoUtc: String?,
        incomingCount: Int = 0,
        outgoingCount: Int = 0,
        missedCount: Int = 0,
        incomingTalkSeconds: Long = 0,
        // Null for an earlier day: the phone only measures ringing for today, and the
        // server keeps what that day's own report recorded when these are left out.
        ringSecondsTotal: Long? = null,
        ringSampleCount: Int? = null,
    ) {
        val body = JSONObject()
            .put("date", date)
            .put("answeredCount", answeredCount)
            .put("noAnswerCount", noAnswerCount)
            .put("talkSeconds", talkSeconds)
            .put("activeWorkSeconds", activeWorkSeconds)
            .put("incomingCount", incomingCount)
            .put("outgoingCount", outgoingCount)
            .put("missedCount", missedCount)
            .put("incomingTalkSeconds", incomingTalkSeconds)
        if (ringSecondsTotal != null) body.put("ringSecondsTotal", ringSecondsTotal)
        if (ringSampleCount != null) body.put("ringSampleCount", ringSampleCount)
        if (workStartAtIsoUtc != null) body.put("workStartAt", workStartAtIsoUtc)
        if (workEndAtIsoUtc != null) body.put("workEndAt", workEndAtIsoUtc)
        request("/daily-stats", "POST", token = token, body = body)
    }
}
