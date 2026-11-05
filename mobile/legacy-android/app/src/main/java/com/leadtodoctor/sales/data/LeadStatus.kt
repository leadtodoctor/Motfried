package com.leadtodoctor.sales.data

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import com.leadtodoctor.sales.ui.theme.NeutralGray
import com.leadtodoctor.sales.ui.theme.SuccessGreen
import com.leadtodoctor.sales.ui.theme.TealSecondary
import com.leadtodoctor.sales.ui.theme.WarningAmber

enum class LeadStatus(val key: String, val label: String) {
    NEW("new", "جديد"),
    NO_ANSWER("no_answer", "لم يرد"),
    VERY_INTERESTED("very_interested", "مهتم جداً"),
    INTERESTED("interested", "مهتم"),
    NOT_INTERESTED("not_interested", "غير مهتم"),
    BOOKED("booked", "تم الحجز"),

    /**
     * Whether the client actually attended is the clinic's fact to report, not the rep's
     * to guess, so this is not an outcome a rep can choose - see [callOutcomes]. It stays
     * in the enum because existing leads carry it and it still has to render.
     */
    EXAMINED("examined", "تم الكشف"),

    /**
     * The clinic's word too: booked, and did not turn up. Not a rep's outcome - it comes
     * from the clinic page - but without it here the status fell back to NEW and a client
     * who missed his appointment read as a fresh lead with seven calls behind it.
     */
    NO_SHOW("no_show", "محضرش"),
    FOLLOW_UP("follow_up", "متابعة لاحقة"),

    /** Went the full follow-up window without ever answering. Closes the lead out. */
    UNREACHABLE("unreachable", "مقفول - مبيردش"),
    ;

    companion object {
        fun fromKey(key: String): LeadStatus = entries.find { it.key == key } ?: NEW

        /**
         * Outcomes a rep can record for a call they just made.
         *
         * Excludes NEW (a starting state only), UNREACHABLE (reached through the
         * follow-up lifecycle, not chosen by hand), and EXAMINED — attendance is
         * something the clinic knows and the rep does not, so offering it here only
         * invited guesses. The server rejects it from this endpoint too.
         */
        val callOutcomes = listOf(NO_ANSWER, VERY_INTERESTED, INTERESTED, NOT_INTERESTED, BOOKED)
    }
}

@Composable
fun statusColor(status: LeadStatus): Color = when (status) {
    LeadStatus.VERY_INTERESTED, LeadStatus.BOOKED, LeadStatus.EXAMINED -> SuccessGreen
    LeadStatus.INTERESTED -> TealSecondary
    LeadStatus.FOLLOW_UP -> WarningAmber
    LeadStatus.NOT_INTERESTED, LeadStatus.NO_SHOW -> MaterialTheme.colorScheme.error
    LeadStatus.NO_ANSWER, LeadStatus.NEW, LeadStatus.UNREACHABLE -> NeutralGray
}
