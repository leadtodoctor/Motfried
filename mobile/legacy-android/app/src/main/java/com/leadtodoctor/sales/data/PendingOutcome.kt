package com.leadtodoctor.sales.data

/**
 * Leads the rep has rung from the lead screen and not yet written an outcome for.
 *
 * The owner's rule (2026-09-13): a rep does not leave a lead they just called without
 * recording something - an outcome, a booking, "العميل رد على الواتساب". The screen asks
 * here before it lets the back button through, and anything recorded clears the mark.
 * In memory only: a phone that restarts the app mid-call is not held to a call the app
 * no longer remembers.
 */
object PendingOutcome {
    private val ids = mutableSetOf<Int>()
    fun mark(leadId: Int) { ids += leadId }
    fun clear(leadId: Int) { ids -= leadId }
    fun has(leadId: Int): Boolean = leadId in ids
}
