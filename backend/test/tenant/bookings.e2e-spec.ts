/**
 * The dashboard's bookings (the original's /admin/bookings and its actions) on the rebuilt schema: the list and its
 * filters, the reminder-call clock, the clinic's attendance report (once, correctable with force, undoable), cancel,
 * moving a visit, the case's name, handing the reminder call over, the summary, team scope and isolation.
 */
import { bootstrap } from './harness';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { BookingEvent } from '../../src/domain/history/booking-event.entity';
import { CallResult } from '../../src/domain/history/call-result.entity';
import { Reminder } from '../../src/domain/history/reminder.entity';

const DAY = 864e5;

describe('Bookings', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  const ids: Record<string, any> = {};
  let phone = 2000;
  const lead = async (name: string, campaign = ids.c1, owner: string | null = ids.sales_A) =>
    (await h.post('owner_A', '/leads', { name, phone: `0101${String(++phone).padStart(7, '0')}`, campaign_id: campaign, owner_user_id: owner })).body.id as number;
  const booking = async (leadId: number, at: Date, extra: Record<string, unknown> = {}, company = ids.A, by = ids.sales_A) => {
    await h.db.getRepository(Lead).update({ id: leadId }, { status: 'booked' });
    const saved = await h.db.getRepository(Booking).save({
      company_id: company, lead_id: leadId, booked_by_user_id: by, reminder_owner_user_id: by, contacted_at: new Date(), scheduled_for: at, status: 'scheduled', ...extra,
    } as any);
    return saved.id as number;
  };
  const bookingRow = (id: number) => h.db.getRepository(Booking).findOneByOrFail({ id });
  const leadStatus = async (id: number) => (await h.db.getRepository(Lead).findOneByOrFail({ id })).status;
  const listIds = async (who: string, query = '') => (await h.get(who, `/bookings${query}`)).body.bookings.map((b: any) => b.id);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    const A = await h.mkCompany('Book A');
    const B = await h.mkCompany('Book B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    Object.assign(ids, { A: A.id, B: B.id });
    for (const [co, t] of [[A.id, 'A'], [B.id, 'B']] as const) {
      for (const r of ['owner', 'team_lead', 'sales']) {
        ids[`${r}_${t}`] = (await h.mkUser(r === 'sales' ? 'Rep One' : r, `${r}-${t}@book.test`, co, r)).id;
        h.tokenFor(`${r}_${t}`, ids[`${r}_${t}`]);
      }
    }
    ids.sales2_A = (await h.mkUser('Rep Two', 'sales2-a@book.test', A.id, 'sales')).id;
    ids.sales3_A = (await h.mkUser('Rep Three', 'sales3-a@book.test', A.id, 'sales')).id;
    ids.t1 = (await h.post('owner_A', '/teams', { name: 'T1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner_A', '/teams', { name: 'T2', code: 'B' })).body.id;
    ids.d1 = (await h.post('owner_A', '/doctors', { name: 'د. سارة', team_id: ids.t1 })).body.id;
    ids.c1 = (await h.post('owner_A', `/doctors/${ids.d1}/campaigns`, { name: 'C1' })).body.id;
    ids.c2 = (await h.post('owner_A', `/doctors/${(await h.post('owner_A', '/doctors', { name: 'U2', team_id: ids.t2 })).body.id}/campaigns`, { name: 'C2' })).body.id;
    for (const [k, team] of [['team_lead_A', ids.t1], ['sales_A', ids.t1], ['sales2_A', ids.t1], ['sales3_A', ids.t2]] as const) {
      await h.db.getRepository(CompanyMembership).update({ user_id: ids[k] }, { team_id: team });
    }
    const tb = (await h.post('owner_B', '/teams', { name: 'B', code: 'A' })).body.id;
    ids.cB = (await h.post('owner_B', `/doctors/${(await h.post('owner_B', '/doctors', { name: 'UB', team_id: tb })).body.id}/campaigns`, { name: 'CB' })).body.id;
  });
  afterAll(async () => { await h.app?.close(); });

  it('lists bookings with the reminder clock, in Cairo wall time, inside the caller\'s company (one group: no teams)', async () => {
    const past = await booking(await lead('أمس'), new Date(Date.now() - 2 * DAY), { case_name: 'ابنها يوسف', notes: 'أول زيارة' });
    const soon = await booking(await lead('بكرة'), new Date(Date.now() + 3 * 3600e3));
    const later = await booking(await lead('بعدين'), new Date(Date.now() + 10 * DAY));
    const other = await booking(await lead('فريق تاني', ids.c2, null), new Date(Date.now() + DAY));
    const foreignLead = (await h.post('owner_B', '/leads', { name: 'foreign', phone: '01099997777', campaign_id: ids.cB })).body.id;
    const foreign = await booking(foreignLead, new Date(Date.now() + DAY), {}, ids.B, ids.sales_B);
    Object.assign(ids, { past, soon, later, other, foreign });

    const res = await h.get('owner_A', '/bookings');
    expect(res.status).toBe(200);
    expect(res.body.bookings.map((b: any) => b.id)).toEqual([other, later, soon, past]); // newest booked first
    const row = res.body.bookings.find((b: any) => b.id === past);
    expect(row).toMatchObject({ lead_name: 'أمس', case_name: 'ابنها يوسف', notes: 'أول زيارة', doctor_name: 'د. سارة', booked_by_name: 'Rep One', reminder_owner_name: 'Rep One', status: 'scheduled', reminder_late: true });
    expect(row.scheduled_for).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(res.body.bookings.find((b: any) => b.id === soon).reminder_late).toBe(true); // a day before a visit 3h away has passed
    expect(res.body.bookings.find((b: any) => b.id === later).reminder_late).toBe(false);
    expect((await listIds('team_lead_A')).sort()).toEqual([past, soon, later, other].sort());
    expect(await listIds('owner_B')).toEqual([foreign]);
  });

  it('filters: the worklist, visit days, a search across all dates', async () => {
    // the worklist: visits whose day has come, oldest first (the one three hours away joins only while it is still today)
    const work = await listIds('owner_A', '?needs_attendance=1');
    expect(work[0]).toBe(ids.past);
    expect(work).not.toContain(ids.later);
    expect(work).not.toContain(ids.other);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
    const inTenDays = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(Date.now() + 10 * DAY));
    expect(await listIds('owner_A', `?from=${inTenDays}&to=${inTenDays}`)).toEqual([ids.later]);
    expect(await listIds('owner_A', `?from=${inTenDays}&q=${encodeURIComponent('يوسف')}`)).toEqual([ids.past]);
    expect(await listIds('owner_A', `?booked_from=${today}&doctor_id=${ids.d1}`)).toHaveLength(3);
  });

  it('pages: page/limit under the same filters, with the counts of the whole list on every page', async () => {
    const all = (await h.get('owner_A', '/bookings')).body;
    expect(all).toMatchObject({ total: 4, page: 1, pages: 1, limit: 1000, truncated: false });
    // the reminder is late on the same clock as the rows say (two are, the one due about now may be by then)
    expect(all.counts).toEqual({ owed: 4, late: all.bookings.filter((b: any) => b.reminder_late).length, overdue: 0 });
    expect(all.counts.late).toBeGreaterThanOrEqual(2);
    const p1 = (await h.get('owner_A', '/bookings?limit=3')).body;
    const p2 = (await h.get('owner_A', '/bookings?limit=3&page=2')).body;
    expect(p1).toMatchObject({ total: 4, page: 1, pages: 2, limit: 3, truncated: true });
    expect(p2).toMatchObject({ total: 4, page: 2, pages: 2, truncated: false });
    expect([...p1.bookings, ...p2.bookings].map((b: any) => b.id)).toEqual(all.bookings.map((b: any) => b.id));
    expect(p2.counts).toEqual(all.counts);
    // past the last page answers the last; the filters page too
    expect((await h.get('owner_A', '/bookings?limit=3&page=9')).body.page).toBe(2);
    const d1 = (await h.get('owner_A', `/bookings?doctor_id=${ids.d1}&limit=2&page=2`)).body;
    expect(d1).toMatchObject({ total: 3, page: 2, pages: 2 });
    expect(d1.bookings).toHaveLength(1);
    expect((await h.get('owner_A', '/bookings?limit=1001')).status).toBe(400);
  });

  it('attendance: never for a visit still ahead; once; a correction needs force; null undoes it', async () => {
    const future = await h.post('owner_A', '/bookings/attendance', { booking_ids: [ids.later], attended: true });
    expect(future.status).toBe(400);
    expect(future.body).toMatchObject({ code: 'NOTHING_TO_RECORD', reasons: { future: 1 } });

    expect((await h.post('owner_A', '/bookings/attendance', { booking_ids: [ids.past, ids.later, ids.foreign], attended: true })).body).toMatchObject({ updated: 1, skipped: 2, outcome: 'examined', reasons: { future: 1, out_of_reach: 1 } });
    const b = await bookingRow(ids.past);
    expect(b.status).toBe('examined');
    expect(await leadStatus(b.lead_id)).toBe('examined');
    expect(await h.db.getRepository(CallResult).find({ where: { booking_id: ids.past } })).toEqual([expect.objectContaining({ outcome: 'examined', kind: 'manual', user_id: ids.owner_A })]);
    expect(await h.db.getRepository(BookingEvent).count({ where: { booking_id: ids.past, kind: 'examined' } })).toBe(1);

    expect((await h.post('owner_A', '/bookings/attendance', { booking_ids: [ids.past], attended: false })).body.reasons).toMatchObject({ already_recorded: 1 });
    expect((await h.post('owner_A', '/bookings/attendance', { booking_ids: [ids.past], attended: false, force: true })).body.updated).toBe(1);
    expect(await h.db.getRepository(CallResult).find({ where: { booking_id: ids.past } })).toEqual([expect.objectContaining({ outcome: 'no_show' })]);
    // the visit stays «لم يحضر», the client goes back to «متابعة لاحقة»
    expect((await bookingRow(ids.past)).status).toBe('no_show');
    expect(await leadStatus(b.lead_id)).toBe('follow_up');
    // a no-show gets the next-day call, for the rep holding the lead, at 10:00 Cairo
    const call = await h.db.getRepository(Reminder).findOneByOrFail({ lead_id: b.lead_id, reason: 'no_show' });
    expect(call.user_id).toBe(ids.sales_A);
    expect(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(call.remind_at)).toBe('10:00');

    expect((await h.post('owner_A', '/bookings/attendance', { booking_ids: [ids.past], attended: null })).body).toMatchObject({ updated: 1, outcome: null });
    expect((await bookingRow(ids.past)).status).toBe('scheduled');
    expect(await leadStatus(b.lead_id)).toBe('booked');
    expect(await h.db.getRepository(CallResult).count({ where: { booking_id: ids.past } })).toBe(0);
    expect(await h.db.getRepository(Reminder).count({ where: { lead_id: b.lead_id, reason: 'no_show' } })).toBe(0);
    expect((await h.post('owner_A', '/bookings/attendance', { booking_ids: [ids.past], attended: null })).body.reasons).toMatchObject({ not_recorded: 1 });
  });

  it('cancel: the lead goes back to follow-up; never twice, never after a result', async () => {
    const id = await booking(await lead('هيلغي'), new Date(Date.now() + 2 * DAY));
    const res = await h.post('owner_A', `/bookings/${id}/cancel`, {});
    expect(res.status).toBe(200);
    const b = await bookingRow(id);
    expect(b.status).toBe('cancelled');
    expect(await leadStatus(b.lead_id)).toBe('follow_up');
    expect((await h.post('owner_A', `/bookings/${id}/cancel`, {})).body.code).toBe('ALREADY_CANCELLED');
    const done = await booking(await lead('خلص'), new Date(Date.now() - DAY));
    await h.post('owner_A', '/bookings/attendance', { booking_ids: [done], attended: true });
    expect((await h.post('owner_A', `/bookings/${done}/cancel`, {})).body.code).toBe('ALREADY_RECORDED');
    expect((await h.post('owner_B', `/bookings/${ids.other}/cancel`, {})).status).toBe(404); // another company
  });

  it('moving a live visit restarts its reminder call; a recorded visit can only move into the past; the case name is correctable', async () => {
    await h.db.getRepository(Booking).update({ id: ids.later }, { reminder_call_at: new Date(), reminder_outcome: 'reminder_confirmed' });
    const res = await h.patch('owner_A', `/bookings/${ids.later}`, { scheduled_for: '2031-03-04 16:30' });
    expect(res.status).toBe(200);
    expect(res.body.scheduled_for).toBe('2031-03-04 16:30');
    const b = await bookingRow(ids.later);
    expect(b.reminder_call_at).toBeNull();
    expect(b.reminder_outcome).toBeNull();
    expect(b.scheduled_for.toISOString()).toBe('2031-03-04T14:30:00.000Z');
    expect(await h.db.getRepository(BookingEvent).count({ where: { booking_id: ids.later, kind: 'rescheduled' } })).toBe(1);

    expect((await h.patch('owner_A', `/bookings/${ids.later}`, { case_name: 'مريم' })).status).toBe(200);
    expect((await bookingRow(ids.later)).case_name).toBe('مريم');
    expect((await h.patch('owner_A', `/bookings/${ids.later}`, { case_name: 'بعدين' })).status).toBe(200); // the client's own name
    expect((await bookingRow(ids.later)).case_name).toBeNull();

    const done = await booking(await lead('اتكشف'), new Date(Date.now() - DAY));
    await h.post('owner_A', '/bookings/attendance', { booking_ids: [done], attended: true });
    expect((await h.patch('owner_A', `/bookings/${done}`, { scheduled_for: '2031-01-01 10:00' })).body.code).toBe('RECORDED_IN_FUTURE');
    expect((await h.patch('owner_A', `/bookings/${done}`, { scheduled_for: '2025-01-01 10:00' })).status).toBe(200);
    expect((await h.patch('owner_A', `/bookings/${done}`, { scheduled_for: 'tomorrow' })).status).toBe(400);
  });

  it('hands the reminder call to another rep of the company, while it is still owed', async () => {
    expect((await h.post('owner_A', `/bookings/${ids.soon}/reminder-owner`, { user_id: ids.sales_B })).body.code).toBe('OWNER_NOT_FOUND'); // another company's rep
    const res = await h.post('team_lead_A', `/bookings/${ids.soon}/reminder-owner`, { user_id: ids.sales2_A });
    expect(res.body).toMatchObject({ reminder_owner_id: ids.sales2_A, reminder_owner_name: 'Rep Two' });
    const b = await bookingRow(ids.soon);
    expect(b.reminder_owner_user_id).toBe(ids.sales2_A);
    expect((await h.db.getRepository(Lead).findOneByOrFail({ id: b.lead_id })).owner_user_id).toBe(ids.sales_A); // the lead stays
    await h.db.getRepository(Booking).update({ id: ids.soon }, { reminder_call_at: new Date(), reminder_outcome: 'reminder_confirmed' });
    expect((await h.post('owner_A', `/bookings/${ids.soon}/reminder-owner`, { user_id: ids.sales_A })).body.code).toBe('REMINDER_DONE');
  });

  it('gives the copy-ready summary, in the company\'s words', async () => {
    const res = await h.get('owner_A', `/bookings/${ids.past}/summary`);
    expect(res.status).toBe(200);
    expect(res.body.text).toContain('اسم الحالة: ابنها يوسف');
    expect(res.body.text).toContain('الحملة: '); // the summary names the campaign, not the doctor
    expect(res.body.text).toContain('ملاحظات: أول زيارة');
    expect(res.body.whatsappUrl).toMatch(/^https:\/\/wa\.me\/20/);
    await h.db.getRepository(Company).update({ id: ids.A }, { industry: 'kitchens' } as any);
    try {
      const kitchen = (await h.get('owner_A', `/bookings/${ids.past}/summary`)).body.text;
      expect(kitchen).toContain('اسم الطلب: ابنها يوسف'); // the company's own word for a case
      expect(kitchen).not.toContain('اسم الحالة');
    } finally {
      await h.db.getRepository(Company).update({ id: ids.A }, { industry: 'clinic' } as any);
    }
    expect((await h.get('owner_B', `/bookings/${ids.past}/summary`)).status).toBe(404);
  });

  it('reads need the dashboard and changes need leads.manage', async () => {
    expect((await h.get('sales_A', '/bookings')).status).toBe(403);
    expect((await h.post('sales_A', `/bookings/${ids.later}/cancel`, {})).status).toBe(403);
    expect((await h.post('owner_A', '/bookings/attendance', { booking_ids: [], attended: true })).status).toBe(400);
    expect((await h.post('owner_A', '/bookings/attendance', { booking_ids: [ids.past], attended: 'yes' })).status).toBe(400);
  });
});
