package com.motfried.sales

import android.content.Context
import org.json.JSONObject

/**
 * The company's own words (lead, client, booking, case…) for text written outside Flutter: notifications. They are the
 * ones the app keeps from the server (Session.terms, stored as "terms"); the clinic words stand in when none are kept.
 */
object CompanyWords {
    private val defaults = mapOf(
        "lead" to "ليد", "leads" to "الليدز", "client" to "عميل", "booking" to "حجز", "bookings" to "الحجوزات",
        "case" to "حالة", "cases" to "الحالات", "plan" to "الخطة العلاجية", "followup" to "متابعة", "followups" to "المتابعات",
        "unit" to "دكتور", "campaign" to "حملة",
    )

    fun of(context: Context): Map<String, String> {
        val out = HashMap(defaults)
        try {
            val raw = context.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE).getString("flutter.terms", null)
            if (raw != null) {
                val j = JSONObject(raw)
                for (k in j.keys()) {
                    val v = j.optString(k, "").trim()
                    if (v.isNotEmpty()) out[k] = v
                }
            }
        } catch (e: Exception) {
            // unreadable: the clinic words
        }
        return out
    }

    /** "ليد" → "الليد"; a word with the article already, or several words, stays as it is (as Terms.al). */
    fun al(w: String): String = if (w.startsWith("ال") || w.contains(' ')) w else "ال$w"
}
