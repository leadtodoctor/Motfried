/**
 * Mobile bookings (/api/mobile): POST /bookings, GET /bookings/today, GET /my/worklist, reminder-message,
 * reminder-call, attendance and case-name. The booking is the one write that moves the outcome, the lead and the
 * appointment together; the reminder calls and the visit's attendance follow the original's rules.
 */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { cairoDateTime, cairoDay, addDays } from '../../src/common/clock/cairo-clock';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { BookingEvent } from '../../src/domain/history/booking-event.entity';
import { CallLogEntry } from '../../src/domain/history/call-log-entry.entity';
import { CallResult } from '../../src/domain/history/call-result.entity';
import { Reminder } from '../../src/domain/history/reminder.entity';
import { Subscription, SubscriptionStatus } from '../../src/modules/subscriptions/entities/subscription.entity';
import { Plan } from '../../src/modules/plans/entities/plan.entity';
import { PlanPrice, PriceInterval } from '../../src/modules/plan-prices/entities/plan-price.entity';

const DAY = 864e5;
const hours = (n: number) => new Date(Date.now() - n * 3600e3);
const ahead = (n: number) => new Date(Date.now() + n * DAY);

describe('Mobile bookings (/api/mobile)', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let f: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const repo = (e: any) => h.db.getRepository(e);
  const post = (who: string, url: string, body: any = {}) => h.post(who, `/mobile${url}`, body);
  let device = 0;

  const mk = async (label: string, rep: string, extra: any = {}) => {
    const l = await f.mkLead(ids.A, ids.camp, label, { owner_user_id: ids[rep], claimed_at: hours(2), first_claimed_at: hours(2), ...extra });
    ids[label] = Number(l.id);
    return l;
  };
  const connectedCall = async (rep: string, label: string) => {
    const lead = await repo(Lead).findOneByOrFail({ id: ids[label] });
    return repo(CallLogEntry).save({ company_id: ids.A, user_id: ids[rep], phone_number: lead.phone, direction: 'outbound', duration_seconds: 40, occurred_at: Date.now() - 60e3, device_call_id: ++device, lead_id: lead.id });
  };
  /** A booking made directly, for the reminder/attendance rules that do not depend on how it was taken. */
  const mkBooking = async (label: string, rep: string, at: Date, extra: any = {}) => {
    const b = await repo(Booking).save({ company_id: ids.A, lead_id: ids[label], booked_by_user_id: ids[rep], reminder_owner_user_id: ids[rep], contacted_at: hours(1), scheduled_for: at, status: 'scheduled', ...extra } as any);
    ids[`b_${label}`] = Number(b.id);
    await repo(Lead).update({ id: ids[label] }, { status: 'booked' });
    return Number(b.id);
  };
  const booking = (label: string) => repo(Booking).findOneByOrFail({ id: ids[`b_${label}`] });
  const events = async (bookingId: number) => (await repo(BookingEvent).find({ where: { booking_id: bookingId }, order: { id: 'ASC' } })).map((e: BookingEvent) => e.kind);
  const lead = (label: string) => repo(Lead).findOneByOrFail({ id: ids[label] });

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    f = mobileFixtures(h);
    const plan = await repo(Plan).save({ name: 'P', slug: `p-${Date.now()}`, is_active: true } as any);
    const price = await repo(PlanPrice).save({ plan_id: plan.id, amount: 1, currency: 'EGP', interval: PriceInterval.MONTH, is_active: true } as any);
    const mkCo = async (name: string) => {
      const co = (await repo(Company).save(repo(Company).create({ name, status: 'active' } as any))) as any;
      await repo(Subscription).save({ company_id: co.id, plan_price_id: price.id, starts_at: new Date(), status: SubscriptionStatus.ACTIVE, current_period_end: ahead(30) } as any);
      return co;
    };
    const A = await mkCo('BK A');
    const B = await mkCo('BK B');
    Object.assign(ids, { A: A.id, B: B.id });
    for (const [k, co] of [['rep1', A], ['rep2', A], ['repB', B]] as const) {
      ids[k] = (await h.mkUser(k, `bk-${k}@t.test`, co.id, 'sales')).id;
      h.tokenFor(k, ids[k]);
    }
    ids.doc = await f.mkDoctor(A.id, 'د. حجز');
    ids.camp = await f.mkCampaign(A.id, ids.doc);
    ids.svc = await f.mkService(A.id, 'كشف');
    ids.svcOff = await f.mkService(A.id, 'قديمة', false);
    ids.svcB = await f.mkService(B.id, 'خدمة B');
  });
  afterAll(async () => { await h.app?.close(); });

  describe('POST /bookings', () => {
    it('is refused without a connected call, with the way out; and the whitelist and format rules hold', async () => {
      await mk('first', 'rep1');
      const when = `${cairoDay(ahead(2))} 16:30`;
      const nope = await post('rep1', '/bookings', { leadId: ids.first, scheduledFor: when });
      expect(nope.status).toBe(400);
      expect(nope.body).toMatchObject({ code: 'NEEDS_REAL_CALL', contactedViaOptions: ['whatsapp'] });
      expect((await post('rep1', '/bookings', { leadId: ids.first })).body.error).toBe('leadId and scheduledFor required');
      await connectedCall('rep1', 'first');
      expect((await post('rep1', '/bookings', { leadId: ids.first, scheduledFor: 'بكرة' })).body.error).toBe('تاريخ الحجز لازم يكون بصيغة YYYY-MM-DD HH:MM');
      expect((await post('rep1', '/bookings', { leadId: ids.first, scheduledFor: when, contactedAt: 'x' })).body.error).toBe('تاريخ التواصل لازم يكون بصيغة YYYY-MM-DD HH:MM');
      expect((await post('rep1', '/bookings', { leadId: ids.first, scheduledFor: when, serviceId: ids.svcOff })).body.error).toBe('الخدمة دي مش موجودة');
      expect((await post('rep1', '/bookings', { leadId: ids.first, scheduledFor: when, serviceId: ids.svcB })).body.error).toBe('الخدمة دي مش موجودة');
      expect((await post('rep1', '/bookings', { leadId: ids.first, scheduledFor: when, status: 'examined' })).status).toBe(400); // whitelist
      expect(await repo(Booking).countBy({ company_id: ids.A, lead_id: ids.first })).toBe(0);
    });

    it('writes the booking, the outcome, the status and the timeline together, and returns the summary to copy', async () => {
      const day = cairoDay(ahead(2));
      const res = await post('rep1', '/bookings', { leadId: ids.first, scheduledFor: `${day}T16:30`, serviceId: ids.svc, notes: 'يجيب أشعة', caseName: 'ابنه' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ leadId: ids.first, scheduledFor: `${day} 16:30` });
      expect(res.body.summary).toMatchObject({ key: 'booking_summary' });
      expect(res.body.summary.text).toContain('ابنه');
      expect(res.body.summary.whatsappUrl).toContain('https://wa.me/');

      const b = await repo(Booking).findOneByOrFail({ id: res.body.id });
      expect(b).toMatchObject({ lead_id: ids.first, booked_by_user_id: ids.rep1, reminder_owner_user_id: ids.rep1, service_id: ids.svc, status: 'scheduled', notes: 'يجيب أشعة', case_name: 'ابنه' });
      expect(b.scheduled_for.getTime()).toBe(cairoDateTime(day, '16:30').getTime()); // Cairo wall time, stored as UTC
      expect(await lead('first')).toMatchObject({ status: 'booked' });
      const [result] = await repo(CallResult).find({ where: { company_id: ids.A, lead_id: ids.first } });
      expect(result).toMatchObject({ outcome: 'booked', kind: 'lead', booking_id: b.id, user_id: ids.rep1 });
      expect(await events(b.id)).toEqual(['booked']);
    });

    it('one live booking per lead, and the lead is not worked as a plain call meanwhile', async () => {
      const again = await post('rep1', '/bookings', { leadId: ids.first, scheduledFor: `${cairoDay(ahead(3))} 10:00` });
      expect(again.status).toBe(400);
      expect(again.body.error).toContain('الليد ده عنده حجز قايم بالفعل');
      expect(again.body.bookingId).toBe(Number((await repo(Booking).findOneByOrFail({ lead_id: ids.first })).id));
      expect(await repo(Booking).countBy({ company_id: ids.A, lead_id: ids.first })).toBe(1);
    });

    it('booked on a chat is recorded as a manual row (no phone call is added) and keeps the reason', async () => {
      await mk('chatBook', 'rep1');
      const res = await post('rep1', '/bookings', { leadId: ids.chatBook, scheduledFor: `${cairoDay(ahead(2))} 11:00`, contactedVia: 'whatsapp', contactNote: 'أكد الميعاد على الشات' });
      expect(res.status).toBe(201);
      const [result] = await repo(CallResult).find({ where: { company_id: ids.A, lead_id: ids.chatBook } });
      expect(result).toMatchObject({ outcome: 'booked', kind: 'manual' });
      expect(await lead('chatBook')).toMatchObject({ status: 'booked', client_contact_via: 'whatsapp', client_contact_note: 'أكد الميعاد على الشات' });
    });

    it('a booking drops the no-show call that was chasing the lead', async () => {
      await mk('rebook', 'rep1', { status: 'no_show' });
      await repo(Reminder).save({ company_id: ids.A, lead_id: ids.rebook, user_id: ids.rep1, remind_at: ahead(1), reason: 'no_show' } as any);
      await connectedCall('rep1', 'rebook');
      expect((await post('rep1', '/bookings', { leadId: ids.rebook, scheduledFor: `${cairoDay(ahead(4))} 12:00` })).status).toBe(201);
      expect(await repo(Reminder).countBy({ company_id: ids.A, lead_id: ids.rebook })).toBe(0);
    });

    it('only the rep\'s own lead can be booked', async () => {
      await mk('theirs', 'rep2');
      expect((await post('rep1', '/bookings', { leadId: ids.theirs, scheduledFor: `${cairoDay(ahead(2))} 10:00` })).status).toBe(404);
      expect((await post('repB', '/bookings', { leadId: ids.first, scheduledFor: `${cairoDay(ahead(2))} 10:00` })).status).toBe(404);
    });
  });

  describe('today, worklist and the reminder message', () => {
    it('lists only today\'s live, un-called reminders owned by the rep, with the script to read', async () => {
      await mk('todayA', 'rep1');
      await mk('todayLater', 'rep1');
      await mk('todayOther', 'rep2');
      await mkBooking('todayA', 'rep1', cairoDateTime(cairoDay(), '23:30'), { case_name: 'الحالة' });
      await mkBooking('todayLater', 'rep1', cairoDateTime(addDays(cairoDay(), 1), '09:00'));
      await mkBooking('todayOther', 'rep2', cairoDateTime(cairoDay(), '22:00'));
      const res = await h.get('rep1', '/mobile/bookings/today');
      expect(res.status).toBe(200);
      expect(res.body.bookings).toHaveLength(1);
      expect(res.body.bookings[0]).toMatchObject({
        id: ids.b_todayA, leadId: ids.todayA, scheduledFor: `${cairoDay()} 23:30`, caseName: 'الحالة', leadName: 'todayA',
        doctorName: 'د. حجز', bookedById: ids.rep1, isReassigned: false,
      });
      expect(res.body.bookings[0].script).toMatchObject({ key: 'reminder_call_script' });
      const wl = await h.get('rep1', '/mobile/my/worklist');
      expect(wl.body).toMatchObject({ reminders: 1, overdue: 0, total: 1 });
    });

    it('a reassigned reminder is flagged, and an overdue lead counts on the worklist', async () => {
      await repo(Booking).update({ id: ids.b_todayOther }, { reminder_owner_user_id: ids.rep1 });
      const res = await h.get('rep1', '/mobile/bookings/today');
      const moved = res.body.bookings.find((b: any) => b.id === ids.b_todayOther);
      expect(moved).toMatchObject({ isReassigned: true, bookedById: ids.rep2 });
      await mk('overdue', 'rep1', { claimed_at: hours(80), first_claimed_at: hours(80) });
      expect((await h.get('rep1', '/mobile/my/worklist')).body).toMatchObject({ reminders: 2, overdue: 1, total: 3 });
    });

    it('the reminder message is stamped once, only for the rep\'s own live booking', async () => {
      const first = await post('rep1', `/bookings/${ids.b_todayA}/reminder-message`);
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ ok: true, id: ids.b_todayA, messagesOwed: expect.any(Number) });
      expect(first.body.reminderMessageAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      const second = await post('rep1', `/bookings/${ids.b_todayA}/reminder-message`);
      expect(second.body.reminderMessageAt).toBe(first.body.reminderMessageAt);
      expect((await events(ids.b_todayA)).filter((k) => k === 'reminder_message')).toHaveLength(1);

      expect((await post('rep2', `/bookings/${ids.b_todayA}/reminder-message`)).status).toBe(404);
      expect((await post('repB', `/bookings/${ids.b_todayA}/reminder-message`)).status).toBe(404);
      await repo(Booking).update({ id: ids.b_todayLater }, { status: 'cancelled' });
      const dead = await post('rep1', `/bookings/${ids.b_todayLater}/reminder-message`);
      expect(dead.status).toBe(400);
      expect(dead.body.error).toBe('الحجز ده مش قايم');
    });
  });

  describe('POST /bookings/:id/reminder-call', () => {
    it('refuses unknown outcomes, strangers and a booking that is not live', async () => {
      await mk('rc', 'rep1');
      await mkBooking('rc', 'rep1', ahead(2));
      expect((await post('rep1', `/bookings/${ids.b_rc}/reminder-call`, { outcome: 'nope' })).body.error).toBe('Invalid reminder outcome');
      expect((await post('rep1', '/bookings/99999999/reminder-call', { outcome: 'reminder_no_answer' })).status).toBe(404);
      expect((await post('rep2', `/bookings/${ids.b_rc}/reminder-call`, { outcome: 'reminder_no_answer' })).status).toBe(403);
      expect((await post('repB', `/bookings/${ids.b_rc}/reminder-call`, { outcome: 'reminder_no_answer' })).status).toBe(404);
      await mk('rcDead', 'rep1');
      await mkBooking('rcDead', 'rep1', ahead(2), { status: 'cancelled' });
      expect((await post('rep1', `/bookings/${ids.b_rcDead}/reminder-call`, { outcome: 'reminder_no_answer' })).body.error).toBe('الحجز ده مش قايم - اتلغى أو اتسجلت نتيجته خلاص');
    });

    it('"no answer" needs no proof; it counts a ring once per half hour and writes the next-morning call', async () => {
      const first = await post('rep1', `/bookings/${ids.b_rc}/reminder-call`, { outcome: 'reminder_no_answer' });
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ ok: true, outcome: 'reminder_no_answer', scheduledFor: null, contactedVia: null });
      let b = await booking('rc');
      expect(b).toMatchObject({ reminder_outcome: 'reminder_no_answer', reminder_no_answer_count: 1, status: 'scheduled' });
      expect(b.reminder_call_at).toBeInstanceOf(Date);
      expect(b.reminder_first_no_answer_at).toBeInstanceOf(Date);
      const [result] = await repo(CallResult).find({ where: { company_id: ids.A, booking_id: b.id } });
      expect(result).toMatchObject({ outcome: 'reminder_no_answer', kind: 'reminder' });
      // rung again the morning after, at 10:00 Cairo, for the rep holding the lead
      const rem = await repo(Reminder).findOneByOrFail({ company_id: ids.A, lead_id: ids.rc });
      expect(rem).toMatchObject({ user_id: ids.rep1, reason: 'unconfirmed' });
      expect(rem.remind_at.getTime()).toBe(cairoDateTime(addDays(cairoDay(), 1), '10:00').getTime());

      await post('rep1', `/bookings/${ids.b_rc}/reminder-call`, { outcome: 'reminder_no_answer' }); // the same ring tapped twice
      b = await booking('rc');
      expect(b.reminder_no_answer_count).toBe(1);
      // an earlier ring is old enough to count again
      await repo(Booking).update({ id: b.id }, { reminder_call_at: hours(2) });
      await post('rep1', `/bookings/${ids.b_rc}/reminder-call`, { outcome: 'reminder_no_answer' });
      expect((await booking('rc')).reminder_no_answer_count).toBe(2);
    });

    it('"confirmed" needs the proof; with it the booking is called, the lead stays booked and the morning call is withdrawn', async () => {
      const nope = await post('rep1', `/bookings/${ids.b_rc}/reminder-call`, { outcome: 'reminder_confirmed' });
      expect(nope.status).toBe(400);
      expect(nope.body.code).toBe('NEEDS_REAL_CALL');
      await connectedCall('rep1', 'rc');
      const res = await post('rep1', `/bookings/${ids.b_rc}/reminder-call`, { outcome: 'reminder_confirmed' });
      expect(res.status).toBe(200);
      const b = await booking('rc');
      expect(b).toMatchObject({ reminder_outcome: 'reminder_confirmed', status: 'scheduled' });
      expect(await lead('rc')).toMatchObject({ status: 'booked' });
      expect(await repo(Reminder).countBy({ company_id: ids.A, lead_id: ids.rc })).toBe(0);
      expect(await events(b.id)).toEqual(expect.arrayContaining(['reminder_no_answer', 'reminder_confirmed']));
    });

    it('"rescheduled" needs the new time, moves the visit and starts the reminder over', async () => {
      await mk('rs', 'rep1');
      await mkBooking('rs', 'rep1', ahead(1));
      await repo(Booking).update({ id: ids.b_rs }, { reminder_no_answer_count: 2, reminder_first_no_answer_at: hours(5) });
      await connectedCall('rep1', 'rs');
      const missing = await post('rep1', `/bookings/${ids.b_rs}/reminder-call`, { outcome: 'reminder_rescheduled' });
      expect(missing.status).toBe(400);
      expect(missing.body.error).toBe('لازم تحدد الميعاد الجديد');
      const day = cairoDay(ahead(5));
      const res = await post('rep1', `/bookings/${ids.b_rs}/reminder-call`, { outcome: 'reminder_rescheduled', rescheduledTo: `${day} 18:15` });
      expect(res.status).toBe(200);
      expect(res.body.scheduledFor).toBe(`${day} 18:15`);
      const b = await booking('rs');
      expect(b.scheduled_for.getTime()).toBe(cairoDateTime(day, '18:15').getTime());
      expect(b).toMatchObject({ status: 'scheduled', reminder_call_at: null, reminder_outcome: 'reminder_rescheduled', reminder_no_answer_count: 0, reminder_first_no_answer_at: null });
      const ev = (await repo(BookingEvent).find({ where: { booking_id: b.id, kind: 'reminder_rescheduled' } }))[0];
      expect(JSON.parse(ev.detail!)).toMatchObject({ to: `${day} 18:15` });
    });

    it('"cancelled" over a chat is accepted on the written reason, closes the booking and hands the lead back as a follow-up', async () => {
      await mk('cx', 'rep1');
      await mkBooking('cx', 'rep1', ahead(1));
      const res = await post('rep1', `/bookings/${ids.b_cx}/reminder-call`, { outcome: 'reminder_cancelled', contactedVia: 'whatsapp', contactNote: 'اعتذر على الشات' });
      expect(res.status).toBe(200);
      expect(res.body.contactedVia).toBe('whatsapp');
      const b = await booking('cx');
      expect(b.status).toBe('cancelled');
      expect(await lead('cx')).toMatchObject({ status: 'follow_up', client_contact_via: 'whatsapp' });
      const [result] = await repo(CallResult).find({ where: { company_id: ids.A, booking_id: b.id } });
      expect(result).toMatchObject({ outcome: 'reminder_cancelled', kind: 'manual' }); // a chat is not a reminder call
      const ev = (await repo(BookingEvent).find({ where: { booking_id: b.id, kind: 'reminder_cancelled' } }))[0];
      expect(JSON.parse(ev.detail!)).toMatchObject({ contactedVia: 'whatsapp', contactNote: 'اعتذر على الشات' });
    });
  });

  describe('POST /bookings/:id/attendance', () => {
    it('refuses a non-boolean, a visit still ahead and someone else\'s booking', async () => {
      await mk('att', 'rep1');
      await mkBooking('att', 'rep1', ahead(1));
      expect((await post('rep1', `/bookings/${ids.b_att}/attendance`, { attended: 'yes' })).body.error).toBe('attended لازم يكون true أو false');
      const early = await post('rep1', `/bookings/${ids.b_att}/attendance`, { attended: true });
      expect(early.status).toBe(400);
      expect(early.body.error).toBe('معاد الكشف لسه مجاش - سجّل تم الكشف أو مجاش بعد الميعاد');
      await repo(Booking).update({ id: ids.b_att }, { scheduled_for: hours(3) });
      expect((await post('rep2', `/bookings/${ids.b_att}/attendance`, { attended: true })).status).toBe(403);
      expect((await booking('att')).status).toBe('scheduled');
    });

    it('"تم الكشف": the booking, the lead and the timeline move together, attributed to the rep', async () => {
      const res = await post('rep1', `/bookings/${ids.b_att}/attendance`, { attended: true });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ ok: true, outcome: 'examined' });
      expect((await booking('att')).status).toBe('examined');
      expect((await lead('att')).status).toBe('examined');
      const ev = (await repo(BookingEvent).find({ where: { booking_id: ids.b_att, kind: 'examined' } }))[0];
      expect(JSON.parse(ev.detail!)).toEqual({ reportedBy: 'rep' });
      const rows = await repo(CallResult).find({ where: { company_id: ids.A, booking_id: ids.b_att } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ outcome: 'examined', kind: 'manual', user_id: ids.rep1 });
      // a booking with a result is the dashboard's to correct
      const again = await post('rep1', `/bookings/${ids.b_att}/attendance`, { attended: false });
      expect(again.status).toBe(400);
      expect(again.body.error).toBe('الحجز ده مش قايم - اتلغى أو اتسجلت نتيجته خلاص');
    });

    it('"مجاش": no-show, and the client is rung the next morning', async () => {
      await mk('ns', 'rep1');
      await mkBooking('ns', 'rep1', hours(4));
      const res = await post('rep1', `/bookings/${ids.b_ns}/attendance`, { attended: false });
      expect(res.body.outcome).toBe('no_show');
      expect(await lead('ns')).toMatchObject({ status: 'no_show' });
      const rem = await repo(Reminder).findOneByOrFail({ company_id: ids.A, lead_id: ids.ns });
      expect(rem).toMatchObject({ user_id: ids.rep1, reason: 'no_show' });
      expect(rem.remind_at.getTime()).toBe(cairoDateTime(addDays(cairoDay(), 1), '10:00').getTime());
    });
  });

  describe('PATCH /bookings/:id/case-name', () => {
    it('renames the case on the timeline; the client\'s own name means "no case name"; strangers get "not in your list"', async () => {
      const bid = ids.b_cx; // any booking of rep1
      const res = await h.patch('rep1', `/mobile/bookings/${ids.b_rc}/case-name`, { caseName: '  أم أحمد  ' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ ok: true, id: ids.b_rc, caseName: 'أم أحمد', changed: true });
      expect((await booking('rc')).case_name).toBe('أم أحمد');
      expect((await events(ids.b_rc)).includes('case_renamed')).toBe(true);
      const same = await h.patch('rep1', `/mobile/bookings/${ids.b_rc}/case-name`, { caseName: 'أم أحمد' });
      expect(same.body.changed).toBe(false);
      const own = await h.patch('rep1', `/mobile/bookings/${ids.b_rc}/case-name`, { caseName: 'rc' }); // the lead's own name
      expect(own.body).toMatchObject({ caseName: null, changed: true });
      expect((await h.patch('rep1', `/mobile/bookings/${ids.b_rc}/case-name`, { caseName: '   ' })).body.error).toBe('اكتب اسم الحالة');
      expect((await h.patch('rep2', `/mobile/bookings/${bid}/case-name`, { caseName: 'x' })).body.error).toBe('الحجز ده مش في قايمتك');
      expect((await h.patch('repB', `/mobile/bookings/${bid}/case-name`, { caseName: 'x' })).status).toBe(404);
    });
  });
});
