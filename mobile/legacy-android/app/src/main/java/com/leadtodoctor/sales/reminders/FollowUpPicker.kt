package com.leadtodoctor.sales.reminders

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Context
import java.util.Calendar

/**
 * Shows a native date picker then time picker, calling back with the chosen epoch millis.
 *
 * Today onwards by default - a follow-up is a promise about the future. [allowPast] opens
 * every day before it too, with no limit: a visit that already happened is booked on its
 * real day (owner, 2026-10-07), so the case lands in the accounts on that day, not today.
 */
fun pickFollowUpDateTime(context: Context, allowPast: Boolean = false, onPicked: (Long) -> Unit) {
    val now = Calendar.getInstance()
    val datePicker = DatePickerDialog(
        context,
        { _, year, month, day ->
            TimePickerDialog(
                context,
                { _, hour, minute ->
                    val cal = Calendar.getInstance().apply {
                        set(year, month, day, hour, minute, 0)
                        set(Calendar.MILLISECOND, 0)
                    }
                    onPicked(cal.timeInMillis)
                },
                now.get(Calendar.HOUR_OF_DAY),
                now.get(Calendar.MINUTE),
                false,
            ).show()
        },
        now.get(Calendar.YEAR),
        now.get(Calendar.MONTH),
        now.get(Calendar.DAY_OF_MONTH),
    )
    if (!allowPast) datePicker.datePicker.minDate = now.timeInMillis - 1_000L
    datePicker.show()
}
