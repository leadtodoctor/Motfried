import { describe, expect, it } from 'vitest';
import { attendanceLabel, attendedValue, bookingQuery, daysSinceVisit, EMPTY_BOOKING_FILTERS, reminderState, resultOverdue, splitWall, type BookingRow } from '../lib/bookings';
import { CLINIC_TERMS } from '../lib/terms';

const row = (over: Partial<BookingRow> = {}): BookingRow => ({
  id: 1, status: 'scheduled', scheduled_for: '2026-11-05 16:30', contacted_at: null, booked_at: null, reminder_call_at: null, reminder_outcome: null,
  reminder_message_at: null, no_answer_count: 0, reminder_due_at: '2026-11-04 16:30', reminder_late: false, notes: null, case_name: null, lead_id: 1,
  lead_name: 'x', lead_phone: '0100', lead_notes: null, alt_name: null, alt_phone: null, service_name: null, doctor_id: 1, doctor_name: 'd',
  booked_by_id: null, booked_by_name: null, reminder_owner_id: null, reminder_owner_name: null, ...over,
});

describe('bookings page', () => {
  it('a name searches every date: the day filters are left out of the query', () => {
    expect(bookingQuery({ ...EMPTY_BOOKING_FILTERS, q: 'سارة', from: '2026-11-01', needs_attendance: true, doctor_id: '4' })).toBe(`?q=${encodeURIComponent('سارة')}&doctor_id=4`);
    expect(bookingQuery({ ...EMPTY_BOOKING_FILTERS, q: 'س', from: '2026-11-01' })).toBe('?from=2026-11-01');
  });

  it('the worklist replaces the visit days but keeps the booked days', () => {
    expect(bookingQuery({ ...EMPTY_BOOKING_FILTERS, needs_attendance: true, from: '2026-11-01', booked_from: '2026-10-01' })).toBe('?needs_attendance=1&booked_from=2026-10-01');
    expect(bookingQuery(EMPTY_BOOKING_FILTERS)).toBe('');
    expect(bookingQuery(EMPTY_BOOKING_FILTERS, 1)).toBe('');
    expect(bookingQuery({ ...EMPTY_BOOKING_FILTERS, doctor_id: '4' }, 3)).toBe('?doctor_id=4&page=3');
  });

  it('reads a wall time as day, weekday and 12-hour time', () => {
    expect(splitWall('2026-11-05 16:30')).toEqual({ date: '2026-11-05', time: '4:30 م', weekday: 'الخميس' });
    expect(splitWall('2026-11-06 00:05')).toEqual({ date: '2026-11-06', time: '12:05 ص', weekday: 'الجمعة' });
    expect(splitWall(null).date).toBe('—');
  });

  it('tells the reminder call\'s story', () => {
    expect(reminderState(row())).toMatchObject({ head: 'لم تُجرَ بعد', tone: 'owed', due: { date: '2026-11-04', time: '4:30 م' } });
    expect(reminderState(row({ reminder_late: true })).tone).toBe('late');
    expect(reminderState(row({ reminder_call_at: '2026-11-04 10:00', reminder_outcome: 'reminder_confirmed' }))).toMatchObject({ head: 'أكّد الحضور', tone: 'done' });
    expect(reminderState(row({ reminder_call_at: 'x', reminder_outcome: 'reminder_no_answer', no_answer_count: 1 })).head).toBe('لم يرد - تبقّت محاولة أخرى');
    expect(reminderState(row({ reminder_call_at: 'x', reminder_outcome: 'reminder_no_answer', no_answer_count: 2 })).head).toBe('لم يرد مرتين');
    expect(reminderState(row({ status: 'cancelled' }))).toMatchObject({ head: 'ملغي', tone: 'muted' });
    // the company's own words for the reminder outcomes
    expect(reminderState(row({ reminder_call_at: 'x', reminder_outcome: 'reminder_confirmed' }), { ...CLINIC_TERMS, reminder_confirmed: 'جاي أكيد' }).head).toBe('جاي أكيد');
  });

  it('counts days since the visit and flags a result late after three', () => {
    expect(daysSinceVisit(row({ scheduled_for: '2026-11-01 10:00' }), '2026-11-05')).toBe(4);
    expect(daysSinceVisit(row({ scheduled_for: '2026-11-09 10:00' }), '2026-11-05')).toBe(0);
    expect(resultOverdue(row({ scheduled_for: '2026-11-02 10:00' }), '2026-11-05')).toBe(false);
    expect(resultOverdue(row({ scheduled_for: '2026-11-01 10:00' }), '2026-11-05')).toBe(true);
  });

  it('speaks attendance in the company\'s word and maps it to the API', () => {
    expect(attendanceLabel('examined', 'اتكشف')).toBe('حضر وتم الكشف');
    expect(attendanceLabel('examined', 'أُنشئت المعاينة')).toBe('حضر (أُنشئت المعاينة)');
    expect(attendanceLabel('', 'اتكشف', true)).toBe('لم تُسجَّل (أعده إلى حالة «يحتاج تسجيل»)');
    expect([attendedValue(''), attendedValue('examined'), attendedValue('no_show')]).toEqual([null, true, false]);
  });
});
