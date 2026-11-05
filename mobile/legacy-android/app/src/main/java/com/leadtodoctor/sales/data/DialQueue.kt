package com.leadtodoctor.sales.data

/**
 * Which of a rep's leads the auto-dialer should actually ring right now.
 *
 * The server decides per lead (`nextAction`): "call" means dial today, "wait_tomorrow"
 * means today's two attempts are spent, "whatsapp"/"close" mean the calling window is
 * over, and null means the status is not one that gets chased by phone at all (booked,
 * refused, a follow-up the rep scheduled for a specific time). Only the first belongs in
 * the queue; dialling the others is how a client ends up called four times in a day.
 */
object DialQueue {
    data class Split(val callNow: List<Lead>, val notYet: List<Lead>)

    /** The same ceiling the server's lifecycle enforces: nobody gets rung more than twice a day. */
    const val CALLS_PER_DAY = 2

    val CLOSED = setOf("booked", "examined", "no_show", "not_interested", "unreachable")

    fun split(leads: List<Lead>): Split {
        val open = leads.filter { it.status !in CLOSED }
        val (now, later) = open.partition { it.nextAction?.action == "call" }
        return Split(callNow = now, notYet = later)
    }

    /**
     * What an auto-dial session started from a *filter* on the leads list may ring.
     *
     * Looser than [split]: a rep who filtered "مهتم" or "متابعة لاحقة" means to ring exactly
     * those, and the server's next-action only speaks about the two lifecycle statuses. The
     * two rules that still hold whatever the filter: nothing closed, and nobody more than
     * twice in one day. The dialer re-checks both against the server before every ring.
     */
    fun callable(leads: List<Lead>): List<Lead> =
        leads.filter { it.status !in CLOSED && it.attemptsToday < CALLS_PER_DAY }

    /**
     * Why a lead loaded a while ago should not be rung now, or null when it still should.
     * Decided on the fresh copy the server just sent, with the status it had when the
     * session was built: a lead that moved from "new"/"لم يرد" to anything else since then
     * was reached - by this rep on another screen, or by a colleague the lead was handed to.
     */
    fun skipReason(fresh: Lead, queuedStatus: String): String? = when {
        fresh.status in CLOSED -> "اتقفل خلاص"
        fresh.attemptsToday >= CALLS_PER_DAY -> "اتصلت بيه مرتين النهاردة"
        fresh.status != queuedStatus && queuedStatus in setOf("new", "no_answer") -> "اتكلم معاه خلاص"
        else -> null
    }
}
