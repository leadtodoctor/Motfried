/**
 * The rep's follow-up lists and counts (/api/mobile/my/followups[/counts]): scheduled promises, bookings, untouched and
 * second-day leads, the examined visits and the visits owed a result. One query builder serves a list and its count.
 */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { addDays, cairoDateTime, cairoDay } from '../../src/common/clock/cairo-clock';
import { previousWorkingDay } from '../../src/modules/mobile/lifecycle/lifecycle';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { Reminder } from '../../src/domain/history/reminder.entity';
import { Subscription, SubscriptionStatus } from '../../src/modules/subscriptions/entities/subscription.entity';
import { Plan } from '../../src/modules/plans/entities/plan.entity';
import { PlanPrice, PriceInterval } from '../../src/modules/plan-prices/entities/plan-price.entity';

const DAY = 864e5;
const hours = (n: number) => new Date(Date.now() - n * 3600e3);
const ahead = (n: number) => new Date(Date.now() + n * DAY);

describe('Mobile follow-ups (/api/mobile/my/followups)', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let f: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const repo = (e: any) => h.db.getRepository(e);
  const list = (who: string, query: string) => h.get(who, `/mobile/my/followups?${query}`);
  const mk = async (label: string, rep: string, extra: any = {}) => {
    const l = await f.mkLead(ids.A, ids.camp, label, { owner_user_id: ids[rep], claimed_at: hours(2), first_claimed_at: hours(2), ...extra });
    ids[label] = Number(l.id);
    return l;
  };
  const mkBooking = async (label: string, rep: string, at: Date, extra: any = {}) => {
    const b = await repo(Booking).save({ company_id: ids.A, lead_id: ids[label], booked_by_user_id: ids[rep], reminder_owner_user_id: ids[rep], contacted_at: hours(1), scheduled_for: at, status: 'scheduled', ...extra } as any);
    ids[`b_${label}`] = Number(b.id);
    return Number(b.id);
  };
  const leadIds = (res: any) => res.body.items.map((i: any) => i.leadId);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    f = mobileFixtures(h);
    const plan = await repo(Plan).save({ name: 'P', slug: `p-${Date.now()}`, is_active: true } as any);
    const price = await repo(PlanPrice).save({ plan_id: plan.id, amount: 1, currency: 'EGP', interval: PriceInterval.MONTH, is_active: true } as any);
    const co = (await repo(Company).save(repo(Company).create({ name: 'FU A', status: 'active' } as any))) as any;
    await repo(Subscription).save({ company_id: co.id, plan_price_id: price.id, starts_at: new Date(), status: SubscriptionStatus.ACTIVE, current_period_end: ahead(30) } as any);
    ids.A = co.id;
    for (const k of ['rep1', 'rep2', 'rep3']) {
      ids[k] = (await h.mkUser(k, `fu-${k}@t.test`, co.id, 'sales')).id;
      h.tokenFor(k, ids[k]);
    }
    ids.doc = await f.mkDoctor(co.id, 'د. متابعة');
    ids.camp = await f.mkCampaign(co.id, ids.doc);
    ids.svc = await f.mkService(co.id, 'زراعة');
  });
  afterAll(async () => { await h.app?.close(); });

  it('refuses an unknown kind and ignores a malformed date instead of failing the list', async () => {
    const bad = await list('rep1', 'kind=nope');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('نوع المتابعة لازم يكون واحد من');
    const none = await list('rep1', 'kind=scheduled&from=2026-13-45');
    expect(none.status).toBe(200);
    expect(none.body).toMatchObject({ kind: 'scheduled', from: null, to: null, count: 0, items: [] });
  });

  it('scheduled: the rep\'s own promises in time order, with the system\'s reason spelled out and the case name', async () => {
    await mk('promiseA', 'rep1', { service_id: ids.svc });
    await mk('promiseB', 'rep1');
    await mk('theirs', 'rep2');
    await repo(Reminder).save({ company_id: ids.A, lead_id: ids.promiseB, user_id: ids.rep1, remind_at: ahead(2) } as any);
    await repo(Reminder).save({ company_id: ids.A, lead_id: ids.promiseA, user_id: ids.rep1, remind_at: ahead(1), reason: 'no_show' } as any);
    await repo(Reminder).save({ company_id: ids.A, lead_id: ids.theirs, user_id: ids.rep2, remind_at: ahead(1) } as any);
    await mkBooking('promiseA', 'rep1', hours(30), { case_name: 'ابنها', status: 'no_show' });

    const res = await list('rep1', 'kind=scheduled');
    expect(res.status).toBe(200);
    expect(leadIds(res)).toEqual([ids.promiseA, ids.promiseB]);
    expect(res.body.items[0]).toMatchObject({
      reminderReason: 'no_show', reminderReasonLabel: 'لم يحضر، تواصل معه واحجز موعدًا جديدًا', caseName: 'ابنها',
      doctorName: 'د. متابعة', serviceName: 'زراعة', bookingId: null, plan: null,
    });
    expect(res.body.items[0].at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(res.body.items[1]).toMatchObject({ reminderReason: null, reminderReasonLabel: null, caseName: null });
    expect(typeof res.body.items[0].reminderId).toBe('number');

    // a day filter keeps only what falls in it (inclusive on both ends)
    const day = cairoDay(ahead(2));
    expect(leadIds(await list('rep1', `kind=scheduled&from=${day}&to=${day}`))).toEqual([ids.promiseB]);
    expect(leadIds(await list('rep2', 'kind=scheduled'))).toEqual([ids.theirs]);
  });

  it('scheduled: the doctor chosen for the lead itself is the one on its card, not the campaign\'s', async () => {
    const chosen = await f.mkDoctor(ids.A, 'د. مختار');
    await mk('chosenDoc', 'rep2', { doctor_id: chosen });
    await repo(Reminder).save({ company_id: ids.A, lead_id: ids.chosenDoc, user_id: ids.rep2, remind_at: ahead(3) } as any);
    const res = await list('rep2', 'kind=scheduled');
    expect(res.body.items.find((i: any) => i.leadId === ids.chosenDoc)).toMatchObject({ doctorName: 'د. مختار' });
  });

  it('scheduled: a booking or an examined visit is on its own tab only; postponed and missed clients stay', async () => {
    const remind = (label: string, extra: any = {}) => repo(Reminder).save({ company_id: ids.A, lead_id: ids[label], user_id: ids.rep3, remind_at: ahead(1), ...extra } as any);
    await mk('postponed', 'rep3', { status: 'follow_up' });
    await mk('missed', 'rep3', { status: 'follow_up' });
    await mkBooking('missed', 'rep3', hours(30), { status: 'no_show' });
    await mk('stalePromise', 'rep3', { status: 'booked' });
    await mkBooking('stalePromise', 'rep3', ahead(3));
    await mk('unconfirmed', 'rep3', { status: 'booked' });
    await mkBooking('unconfirmed', 'rep3', ahead(3));
    await mk('examinedDone', 'rep3', { status: 'examined' });
    await mkBooking('examinedDone', 'rep3', hours(50), { status: 'examined' });
    await mk('examinedPostponed', 'rep3', { status: 'follow_up' });
    await mkBooking('examinedPostponed', 'rep3', hours(50), { status: 'examined' });
    await mk('othersBooking', 'rep3', { status: 'booked' });
    await mkBooking('othersBooking', 'rep2', ahead(3));
    await mk('closedSince', 'rep3', { status: 'not_interested' });
    for (const k of ['postponed', 'stalePromise', 'examinedDone', 'examinedPostponed', 'othersBooking', 'closedSince']) await remind(k);
    await remind('missed', { reason: 'no_show' });
    await remind('unconfirmed', { reason: 'unconfirmed' });

    const kept = ['postponed', 'missed', 'examinedPostponed', 'othersBooking'].map((k) => ids[k]).sort();
    expect(leadIds(await list('rep3', 'kind=scheduled')).sort()).toEqual(kept);
    expect((await h.get('rep3', '/mobile/my/followups/counts')).body.scheduled).toBe(kept.length);
    // what left the list is on its own tab
    expect(leadIds(await list('rep3', 'kind=bookings')).sort()).toEqual([ids.stalePromise, ids.unconfirmed].sort());
    expect(leadIds(await list('rep3', 'kind=examined'))).toContain(ids.examinedDone);
    // the phone still rings for the call that confirms a booking
    expect(leadIds(await list('rep3', 'kind=scheduled&alarms=1')).sort()).toEqual([...kept, ids.unconfirmed].sort());
    // the booking cancelled: the promise is back
    await repo(Booking).update({ id: ids.b_stalePromise }, { status: 'cancelled' });
    expect(leadIds(await list('rep3', 'kind=scheduled'))).toContain(ids.stalePromise);
    await repo(Booking).delete({ id: ids.b_othersBooking });
  });

  it('bookings: every live booking the rep carries, with its reminder clock, and the visit that passed flagged', async () => {
    await mk('bkFuture', 'rep1', { status: 'booked' });
    await mk('bkPast', 'rep1', { status: 'booked' });
    await mk('bkDone', 'rep1', { status: 'booked' });
    await mkBooking('bkFuture', 'rep1', ahead(3), { reminder_outcome: 'reminder_no_answer', reminder_call_at: hours(1), reminder_no_answer_count: 1, reminder_first_no_answer_at: hours(1), notes: 'ملاحظة' });
    await mkBooking('bkPast', 'rep1', hours(5));
    await mkBooking('bkDone', 'rep1', ahead(1), { reminder_outcome: 'reminder_confirmed', reminder_call_at: hours(1) });
    await repo(Booking).update({ id: ids.b_bkDone }, { status: 'cancelled' });

    const res = await list('rep1', 'kind=bookings');
    expect(leadIds(res).sort()).toEqual([ids.bkFuture, ids.bkPast].sort());
    const future = res.body.items.find((i: any) => i.leadId === ids.bkFuture);
    const past = res.body.items.find((i: any) => i.leadId === ids.bkPast);
    expect(future).toMatchObject({
      bookingId: ids.b_bkFuture, bookingNotes: 'ملاحظة', visitPassed: false, noAnswerCount: 1, reminderOutcome: 'reminder_no_answer',
      unreachedPending: true, unreachedMessageSent: false, rescheduledFrom: null,
    });
    expect(future.at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/); // Cairo wall time
    expect(future.reminderDueAt).toBe(`${addDays(future.at.slice(0, 10), -1)} ${future.at.slice(11)}`);
    expect(future.reminderCallAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(past).toMatchObject({ visitPassed: true, unreachedPending: false, reminderLate: false });
    expect(typeof past.bookedAt).toBe('string');
    expect(leadIds(await list('rep2', 'kind=bookings'))).toEqual([]);
  });

  it('attendance: only visits gone past with no result, oldest first; examined: the visits that happened', async () => {
    await mk('seen', 'rep1', { status: 'examined' });
    await mkBooking('seen', 'rep1', hours(50), { status: 'examined' });
    await mk('older', 'rep1', { status: 'booked' });
    await mkBooking('older', 'rep1', hours(70));
    const att = await list('rep1', 'kind=attendance');
    expect(leadIds(att)).toEqual([ids.older, ids.bkPast]);
    expect(att.body.items.every((i: any) => i.visitPassed === true)).toBe(true);
    expect(att.body.items[0].resultOverdue).toBe(true);

    const seen = await list('rep1', 'kind=examined');
    expect(leadIds(seen)).toEqual([ids.seen]);
    expect(seen.body.items[0]).toMatchObject({ bookingId: ids.b_seen, visitPassed: false, plan: null });
    // booked-day filters narrow by when the appointment was taken
    const day = cairoDay(hours(-48));
    expect(leadIds(await list('rep1', `kind=examined&bookedFrom=${day}`))).toEqual([]);
  });

  it('untouched: claimed on an earlier day and never called; second_day: called yesterday, calls left today, no WhatsApp yet', async () => {
    const today = cairoDay();
    const yesterday = previousWorkingDay(today);
    await mk('cold', 'rep1', { claimed_at: cairoDateTime(addDays(today, -3), '12:00'), first_claimed_at: cairoDateTime(addDays(today, -3), '12:00') });
    await mk('warm', 'rep1', { claimed_at: cairoDateTime(addDays(today, -3), '12:00'), first_claimed_at: cairoDateTime(addDays(today, -3), '12:00') });
    await f.mkResult(ids.A, ids.warm, ids.rep1, 'no_answer', cairoDateTime(addDays(today, -3), '13:00'));
    await mk('yday', 'rep1', { status: 'no_answer', claimed_at: cairoDateTime(yesterday, '11:00'), first_claimed_at: cairoDateTime(yesterday, '11:00') });
    await f.mkResult(ids.A, ids.yday, ids.rep1, 'no_answer', cairoDateTime(yesterday, '12:00'));
    await mk('ydayWhats', 'rep1', { status: 'no_answer', whatsapp_sent_at: hours(10), claimed_at: cairoDateTime(yesterday, '11:00'), first_claimed_at: cairoDateTime(yesterday, '11:00') });
    await f.mkResult(ids.A, ids.ydayWhats, ids.rep1, 'no_answer', cairoDateTime(yesterday, '12:00'));

    const untouched = await list('rep1', 'kind=untouched');
    expect(leadIds(untouched)).toContain(ids.cold);
    expect(leadIds(untouched)).not.toContain(ids.warm);
    expect(leadIds(untouched)).not.toContain(ids.yday); // a lead called since its claim is not untouched
    expect(untouched.body.items.find((i: any) => i.leadId === ids.cold)).toMatchObject({ status: 'new', bookingId: null, reminderId: null, caseName: null });
    expect(untouched.body.items.find((i: any) => i.leadId === ids.cold).nextAction).toBeTruthy();

    const second = await list('rep1', 'kind=second_day');
    expect(leadIds(second)).toContain(ids.yday);
    expect(leadIds(second)).not.toContain(ids.ydayWhats);
    expect(leadIds(second)).not.toContain(ids.cold);
    expect(second.body.items.find((i: any) => i.leadId === ids.yday)).toMatchObject({ attemptsToday: 0, status: 'no_answer' });
  });

  it('counts: the row counts of the lists as the app opens them, plus the morning-notification numbers', async () => {
    const res = await h.get('rep1', '/mobile/my/followups/counts');
    expect(res.status).toBe(200);
    const listCount = async (kind: string) => (await list('rep1', `kind=${kind}&limit=500`)).body.count;
    expect(res.body).toMatchObject({
      date: cairoDay(),
      scheduled: await listCount('scheduled'),
      bookings: await listCount('bookings'),
      untouched: await listCount('untouched'),
      secondDay: await listCount('second_day'),
      examined: await listCount('examined'),
      attendanceOwed: expect.any(Number),
      messagesPending: expect.any(Number),
      reminderCallsDue: expect.any(Number),
      planFollowupsDue: 0,
      planFollowupsPending: 0,
    });
    expect(res.body.total).toBe(res.body.scheduled + res.body.bookings + res.body.untouched + res.body.secondDay);
    expect(res.body.attendanceOwed).toBeGreaterThanOrEqual(1); // the older past visit (the other may still be today)
    expect((await h.get('rep2', '/mobile/my/followups/counts')).body).toMatchObject({ bookings: 0, examined: 0, attendanceOwed: 0 });
  });
});
