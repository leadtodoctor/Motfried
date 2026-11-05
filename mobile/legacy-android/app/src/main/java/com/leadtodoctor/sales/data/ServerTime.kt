package com.leadtodoctor.sales.data

import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset

/**
 * The business day everywhere in this system is a Cairo day - every `from`/`to` the server
 * compares, every "today" it counts. Pinned rather than taken from the device so a phone
 * with a wrong timezone shows the same days the server filtered on, instead of a list that
 * quietly disagrees with its own date filter.
 */
val CAIRO_ZONE: ZoneId = ZoneId.of("Africa/Cairo")

private val STAMP = Regex("""^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?""")

/**
 * Parses a **UTC** server stamp (`remind_at`, `claimed_at`) to epoch millis.
 *
 * Accepts both spellings the column has held: `2026-09-22 11:00:00`, which is what the
 * server writes now, and the older `2026-09-22T11:00:00Z` ISO form that early builds of
 * this app posted. Returns null for anything else rather than throwing - one unreadable
 * row must not take a whole list down.
 */
fun parseUtcStampMillis(stamp: String): Long? {
    val m = STAMP.find(stamp) ?: return null
    val (y, mo, d, h, mi) = m.destructured
    val s = m.groupValues[6].takeIf { it.isNotEmpty() } ?: "0"
    return runCatching {
        LocalDateTime.of(y.toInt(), mo.toInt(), d.toInt(), h.toInt(), mi.toInt(), s.toInt())
            .toInstant(ZoneOffset.UTC)
            .toEpochMilli()
    }.getOrNull()
}

/** `4:30 م` from a 24-hour clock. */
fun arabicClock(hour: Int, minute: Int): String {
    val suffix = if (hour < 12) "ص" else "م"
    val hour12 = if (hour % 12 == 0) 12 else hour % 12
    return "%d:%02d %s".format(hour12, minute, suffix)
}

/**
 * Renders a stamp that is **already Cairo wall time** (`scheduled_for`) without letting any
 * timezone touch the hour. A booking at 11:00 reads 11:00 on every phone; converting it -
 * the obvious mistake here - would shift every appointment in the list by three hours.
 */
fun formatWallClockStamp(stamp: String): String {
    val m = STAMP.find(stamp) ?: return stamp
    val date = runCatching {
        LocalDate.of(m.groupValues[1].toInt(), m.groupValues[2].toInt(), m.groupValues[3].toInt())
    }.getOrNull() ?: return stamp
    return "${relativeDay(date)} · ${arabicClock(m.groupValues[4].toInt(), m.groupValues[5].toInt())}"
}

/** Renders a **UTC** stamp in Cairo time. For `remind_at` and `claimed_at` only. */
fun formatUtcStampInCairo(stamp: String): String {
    val millis = parseUtcStampMillis(stamp) ?: return stamp
    val z = Instant.ofEpochMilli(millis).atZone(CAIRO_ZONE)
    return "${relativeDay(z.toLocalDate())} · ${arabicClock(z.hour, z.minute)}"
}

/**
 * The same rendering for a time already in epoch milliseconds - `call_log_entries.occurred_at`,
 * which the server stores as a number rather than a stamp.
 */
fun formatMillisInCairo(millis: Long): String {
    val z = Instant.ofEpochMilli(millis).atZone(CAIRO_ZONE)
    return "${relativeDay(z.toLocalDate())} · ${arabicClock(z.hour, z.minute)}"
}

/** "امبارح"/"النهاردة"/"بكرة" where it applies, `dd/MM` otherwise - reps read those fastest. */
private fun relativeDay(date: LocalDate): String {
    val today = LocalDate.now(CAIRO_ZONE)
    return when (date) {
        today -> "النهاردة"
        today.plusDays(1) -> "بكرة"
        today.minusDays(1) -> "امبارح"
        else -> "%02d/%02d".format(date.dayOfMonth, date.monthValue)
    }
}
