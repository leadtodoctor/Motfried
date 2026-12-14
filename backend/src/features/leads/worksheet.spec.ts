import { PRESETS } from '../../modules/companies/industry/industries';
import { buildWorksheet, exportColumns, formatDuration, resolveStatus, splitCairo, WorksheetLead } from './worksheet';

const clinic = PRESETS.clinic.terms;
// 2026-11-03 14:00 Cairo (UTC+2)
const NOW = new Date('2026-11-03T12:00:00Z');
const at = (iso: string) => new Date(iso);

const lead = (over: Partial<WorksheetLead> = {}): WorksheetLead => ({
  id: 1, name: 'منى', phone: '01000000001', whatsapp_phone: null, alt_name: null, alt_phone: null, status: 'new', notes: null,
  claimed_at: null, first_claimed_at: null, whatsapp_sent_at: null, whatsapp_count: 0, rep_name: null, campaign_name: 'C', doctor_name: 'D', service_name: null,
  ...over,
});
const call = (iso: string, over: Record<string, unknown> = {}) => ({ lead_id: 1, created_at: at(iso), outcome: 'no_answer', direction: 'outbound', duration_seconds: 0, caller_name: 'Rep', ...over });
const one = (l: WorksheetLead, calls: any[] = [], bookings: any[] = [], dials = new Map<number, number[]>(), terms = clinic) =>
  buildWorksheet([l], calls, bookings, dials, terms, NOW)[0];

describe('worksheet', () => {
  it('formats durations the way the dashboard does', () => {
    expect(formatDuration(null)).toBe('');
    expect(formatDuration(0)).toBe('0ث');
    expect(formatDuration(45)).toBe('45ث');
    expect(formatDuration(125)).toBe('2د 5ث');
    expect(formatDuration(4500)).toBe('1س 15د');
  });

  it('shows instants in Cairo wall time, 12-hour', () => {
    expect(splitCairo(at('2026-11-03T15:07:00Z'))).toEqual({ date: '2026-11-03', time: '5:07 م' });
    expect(splitCairo(at('2026-11-02T22:30:00Z'))).toEqual({ date: '2026-11-03', time: '12:30 ص' });
    expect(splitCairo(null)).toEqual({ date: '', time: '' });
  });

  it('an untouched lead needs a call and has empty call columns', () => {
    const r = one(lead());
    expect(r).toMatchObject({ called: 'لا', answered: '', booked: '', statusKey: 'needs_call', status: 'يحتاج اتصالًا', whatsappPhone: '01000000001' });
    expect(r.attempts).toEqual(['', '', '', '']);
  });

  it('fills the attempts from the current claim only, with the lifetime total beside "called"', () => {
    const claimed = at('2026-11-02T08:00:00Z');
    const calls = [call('2026-10-20T08:00:00Z'), call('2026-11-02T09:00:00Z'), call('2026-11-03T07:00:00Z', { duration_seconds: 125, direction: 'inbound' })];
    const r = one(lead({ status: 'no_answer', claimed_at: claimed, first_claimed_at: claimed }), calls);
    expect(r.attempts).toEqual(['2026-11-02 11:00 ص', '9:00 ص', '', '']);
    expect(r.called).toBe('نعم (3 محاولة)');
    expect(r.answered).toBe('لا');
    expect(r).toMatchObject({ lastContact: '2026-11-03', lastCallDirection: 'واردة', lastCallDuration: '2د 5ث', booked: 'لا', calledBy: 'Rep' });
  });

  it('follows the chase: call again, then done for today, then WhatsApp once two days are spent', () => {
    const claimed = at('2026-11-01T08:00:00Z');
    const base = lead({ status: 'no_answer', claimed_at: claimed, first_claimed_at: claimed });
    expect(one(base, [call('2026-11-03T07:00:00Z')]).statusKey).toBe('call_again');
    expect(one(base, [call('2026-11-03T07:00:00Z'), call('2026-11-03T08:00:00Z')]).statusKey).toBe('done_today');
    const twoDays = [call('2026-11-02T07:00:00Z'), call('2026-11-02T08:00:00Z'), call('2026-11-03T07:00:00Z'), call('2026-11-03T08:00:00Z')];
    expect(one(base, twoDays)).toMatchObject({ statusKey: 'whatsapp', status: 'لم يرد، أُرسل واتساب' });
    // the phone's own dials count too, as they do on the rep's app
    expect(one(base, [call('2026-11-03T07:00:00Z')], [], new Map([[1, [Date.parse('2026-11-03T07:00:00Z'), Date.parse('2026-11-03T08:00:00Z')]]])).statusKey).toBe('done_today');
  });

  it('a called lead nobody owns is in the pool, not blank', () => {
    expect(one(lead({ status: 'no_answer' }), [call('2026-11-03T07:00:00Z')]).statusKey).toBe('in_pool');
  });

  it('a live booking wins; a cancelled one reads as no booking; the last booking is the one shown', () => {
    const scheduled = { lead_id: 1, status: 'scheduled', scheduled_for: at('2026-11-05T14:30:00Z'), notes: 'n', case_name: 'case', service_name: 'تقويم' };
    const r = one(lead({ status: 'follow_up', service_name: 'تبييض' }), [call('2026-11-03T07:00:00Z', { outcome: 'booked' })], [scheduled]);
    expect(r).toMatchObject({ statusKey: 'booked', status: 'حجز موعد', booked: 'نعم', appointmentDate: '2026-11-05', appointmentTime: '4:30 م', service: 'تقويم', caseName: 'case', bookingNotes: 'n', answered: 'نعم' });
    const cancelled = one(lead({ status: 'follow_up' }), [call('2026-11-03T07:00:00Z')], [{ ...scheduled, status: 'examined' }, { ...scheduled, status: 'cancelled' }]);
    expect(cancelled).toMatchObject({ statusKey: 'follow_up', booked: 'لا', appointmentDate: '', caseName: '' });
  });

  it('resolves statuses in the original order', () => {
    const l = (status: string, claimed_at: any = null) => ({ status, claimed_at });
    expect(resolveStatus(l('examined'), null, null, 3)).toBe('attended');
    expect(resolveStatus(l('no_show'), null, null, 3)).toBe('no_show');
    // a no-show's lead is back in «متابعة لاحقة»; the sheet still says «لم يحضر» while that visit is the latest
    expect(resolveStatus(l('follow_up'), { status: 'no_show' }, null, 3)).toBe('no_show');
    expect(resolveStatus(l('follow_up'), { status: 'examined' }, null, 3)).toBe('follow_up');
    expect(resolveStatus(l('not_interested'), null, null, 3)).toBe('not_interested');
    expect(resolveStatus(l('unreachable'), null, null, 3)).toBe('unreachable');
    expect(resolveStatus(l('very_interested'), null, null, 3)).toBe('interested');
    expect(resolveStatus(l('booked', NOW), null, null, 3)).toBe('review');
    expect(resolveStatus(l('no_answer', NOW), null, { action: 'close', label: '', dayIndex: 2, callsLeftToday: 0 }, 6)).toBe('unreachable');
  });

  it('speaks the company\'s words: a kitchen has a visit, not an appointment', () => {
    const kitchen = PRESETS.kitchens.terms;
    const r = one(lead({ status: 'examined' }), [call('2026-11-03T07:00:00Z')], [], new Map(), kitchen);
    expect(r.status).toBe('تمت المعاينة');
    const headers = exportColumns(kitchen).map(([h]) => h);
    expect(headers).toContain('معاينة؟');
    expect(headers).toContain('الفرع');
    const clinicHeaders = exportColumns(clinic).map(([h]) => h);
    expect(clinicHeaders).toHaveLength(29);
    expect(clinicHeaders).toEqual(expect.arrayContaining(['حجز موعد؟', 'الخدمة المطلوبة', 'ملاحظات الحجز', 'الدكتور', 'الموظف المسؤول']));
  });

  it('counts WhatsApp messages and keeps the lead\'s own notes', () => {
    expect(one(lead({ whatsapp_count: 1, notes: 'رجّعله بكرة' }))).toMatchObject({ whatsappContacted: '✔', notes: 'رجّعله بكرة' });
    expect(one(lead({ whatsapp_count: '3' })).whatsappContacted).toBe('✔ 3');
  });
});
