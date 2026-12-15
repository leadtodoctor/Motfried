/**
 * The follow-ups board (the original's /admin/followups and /transfer) on the rebuilt schema: the four lists the rep's
 * app shows, for every rep in reach - promised calls, bookings, untouched leads, and yesterday's unanswered ones - and
 * the bulk hand-over with what each kind moves. Team scope, isolation and permissions.
 */
import { bootstrap } from './harness';
import { addDays, cairoDateTime, cairoDay } from '../../src/common/clock/cairo-clock';
import { previousWorkingDay } from '../../src/modules/mobile/lifecycle/lifecycle';
import { CompanyMembership, MembershipStatus } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { CallResult } from '../../src/domain/history/call-result.entity';
import { LeadHandover } from '../../src/domain/history/lead-handover.entity';
import { Reminder } from '../../src/domain/history/reminder.entity';

const DAY = 864e5;

describe('Follow-ups board', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  const ids: Record<string, any> = {};
  let phone = 3000;
  const today = cairoDay();
  const lead = async (name: string, campaign = ids.c1, owner: string | null = ids.sales_A) =>
    (await h.post('owner_A', '/leads', { name, phone: `0102${String(++phone).padStart(7, '0')}`, campaign_id: campaign, owner_user_id: owner })).body.id as number;
  const claim = (id: number, at: Date) => h.db.getRepository(Lead).update({ id }, { claimed_at: at, first_claimed_at: at, status: 'no_answer' });
  const call = (leadId: number, at: Date, user = ids.sales_A) =>
    h.db.getRepository(CallResult).save({ company_id: ids.A, lead_id: leadId, user_id: user, outcome: 'no_answer', kind: 'lead', created_at: at } as any);
  const remind = async (leadId: number, at: Date, user = ids.sales_A, reason: string | null = null) =>
    (await h.db.getRepository(Reminder).save({ company_id: ids.A, lead_id: leadId, user_id: user, remind_at: at, reason } as any)).id as number;
  const list = async (who: string, query: string) => (await h.get(who, `/followups${query}`)).body.items as any[];

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    const A = await h.mkCompany('Follow A');
    const B = await h.mkCompany('Follow B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    Object.assign(ids, { A: A.id, B: B.id });
    for (const [co, t] of [[A.id, 'A'], [B.id, 'B']] as const) {
      for (const r of ['owner', 'team_lead', 'sales']) {
        ids[`${r}_${t}`] = (await h.mkUser(r === 'sales' ? 'Rep One' : r, `${r}-${t}@follow.test`, co, r)).id;
        h.tokenFor(`${r}_${t}`, ids[`${r}_${t}`]);
      }
    }
    ids.sales2_A = (await h.mkUser('Rep Two', 'sales2-a@follow.test', A.id, 'sales')).id;
    ids.sales3_A = (await h.mkUser('Rep Three', 'sales3-a@follow.test', A.id, 'sales')).id;
    ids.gone_A = (await h.mkUser('Rep Gone', 'gone-a@follow.test', A.id, 'sales')).id;
    ids.t1 = (await h.post('owner_A', '/teams', { name: 'T1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner_A', '/teams', { name: 'T2', code: 'B' })).body.id;
    ids.c1 = (await h.post('owner_A', `/doctors/${(await h.post('owner_A', '/doctors', { name: 'د. سارة', team_id: ids.t1 })).body.id}/campaigns`, { name: 'C1' })).body.id;
    ids.c2 = (await h.post('owner_A', `/doctors/${(await h.post('owner_A', '/doctors', { name: 'U2', team_id: ids.t2 })).body.id}/campaigns`, { name: 'C2' })).body.id;
    for (const [k, team] of [['team_lead_A', ids.t1], ['sales_A', ids.t1], ['sales2_A', ids.t1], ['sales3_A', ids.t2], ['gone_A', ids.t1]] as const) {
      await h.db.getRepository(CompanyMembership).update({ user_id: ids[k] }, { team_id: team });
    }
  });
  afterAll(async () => { await h.app?.close(); });

  it('promised calls: soonest first, late ones flagged, the booking name beside them, inside the date range', async () => {
    const a = await lead('وعد');
    const late = await remind(a, new Date(Date.now() - 3600e3));
    const tomorrow = await remind(await lead('بكرة'), cairoDateTime(addDays(today, 1), '13:00'), ids.sales_A, 'no_show');
    await h.db.getRepository(Booking).save({ company_id: ids.A, lead_id: a, booked_by_user_id: ids.sales_A, reminder_owner_user_id: ids.sales_A, contacted_at: new Date(), scheduled_for: new Date(Date.now() - 2 * DAY), status: 'no_show', case_name: 'ابنها' } as any);
    const goneLead = await lead('رحل', ids.c1, ids.gone_A);
    await remind(goneLead, new Date(), ids.gone_A);
    await h.db.getRepository(CompanyMembership).update({ user_id: ids.gone_A }, { status: MembershipStatus.INACTIVE });
    Object.assign(ids, { leadPromise: a, late, tomorrow });

    const items = await list('owner_A', '?kind=scheduled');
    expect(items.map((i) => i.id)).toEqual([late, tomorrow]); // the gone rep's row is not listed
    expect(items[0]).toMatchObject({ lead_name: 'وعد', overdue: true, case_name: 'ابنها', rep_name: 'Rep One', doctor_name: 'د. سارة', reason: null });
    expect(items[1]).toMatchObject({ overdue: false, reason: 'no_show', case_name: null }); // never booked: no booking name
    expect((await list('owner_A', `?kind=scheduled&from=${addDays(today, 1)}&to=${addDays(today, 1)}`)).map((i) => i.id)).toEqual([tomorrow]);
    expect(await list('owner_B', '?kind=scheduled')).toEqual([]);
  });

  it('overdue: only the passed calls, filtered, searched and paged on the server; the rep filter skips stopped staff', async () => {
    const x = await lead('هدى المتأخرة');
    const y = await lead('Late Two', ids.c1, ids.sales2_A);
    const old = await remind(x, cairoDateTime(addDays(today, -5), '10:00'), ids.sales_A, 'no_show');
    const recent = await remind(y, new Date(Date.now() - 2 * 3600e3), ids.sales2_A);
    const get = async (query = '') => (await h.get('owner_A', `/followups/overdue${query}`)).body;

    const all = await get();
    const mine = all.items.map((i: any) => i.id);
    expect(mine).toEqual(expect.arrayContaining([ids.late, old, recent]));
    expect(mine).not.toContain(ids.tomorrow); // not due yet
    expect(mine.indexOf(old)).toBeLessThan(mine.indexOf(recent)); // oldest first
    expect(all).toMatchObject({ page: 1, pages: 1, limit: 50, total: mine.length });
    expect(all.reps.map((r: any) => r.name)).toEqual(['Rep One', 'Rep Two']); // the gone rep is not offered

    expect((await get(`?owner=${ids.sales2_A}`)).items.map((i: any) => i.id)).toEqual([recent]);
    expect((await get('?reason=no_show')).items.map((i: any) => i.id)).toEqual([old]);
    expect((await get('?reason=promise')).items.map((i: any) => i.id)).not.toContain(old);
    expect((await get(`?from=${addDays(today, -5)}&to=${addDays(today, -5)}`)).items.map((i: any) => i.id)).toEqual([old]);
    expect((await get(`?q=${encodeURIComponent('هدي')}`)).items.map((i: any) => i.id)).toEqual([old]); // ى/ي folded
    expect((await get(`?q=${encodeURIComponent('لم يحضر')}`)).items.map((i: any) => i.id)).toEqual([old]);
    const phoneOf = (await h.db.getRepository(Lead).findOneByOrFail({ id: y })).phone;
    expect((await get(`?q=${phoneOf.slice(-6)}`)).items.map((i: any) => i.id)).toEqual([recent]);

    const p2 = await get('?limit=1&page=2');
    expect(p2).toMatchObject({ page: 2, limit: 1, total: mine.length, pages: mine.length });
    expect(p2.items.map((i: any) => i.id)).toEqual([mine[1]]);
    expect((await h.get('owner_A', '/followups/overdue?limit=500')).status).toBe(400);
    expect((await h.get('owner_B', '/followups/overdue')).body.total).toBe(0);
    expect((await h.get('sales_A', '/followups/overdue')).status).toBe(403);
  });

  it('untouched: claimed before today and never rung since; a call or a claim today takes it off', async () => {
    const waiting = await lead('مستني');
    await claim(waiting, new Date(Date.now() - 3 * DAY));
    const rung = await lead('اتكلم');
    await claim(rung, new Date(Date.now() - 3 * DAY));
    await call(rung, new Date(Date.now() - 2 * DAY));
    const fresh = await lead('النهارده');
    await claim(fresh, new Date());
    const other = await lead('فريق تاني', ids.c2, ids.sales3_A);
    await claim(other, new Date(Date.now() - 3 * DAY));
    Object.assign(ids, { waiting, other });

    const items = await list('owner_A', '?kind=untouched');
    expect(items.map((i) => i.id).sort()).toEqual([waiting, other].sort());
    expect(items.find((i) => i.id === waiting).next_action).toBe('اتصل');
    expect((await list('team_lead_A', '?kind=untouched')).map((i) => i.id).sort()).toEqual([waiting, other].sort()); // one group: the whole company
    expect((await list('owner_A', `?kind=untouched&owner=${ids.sales3_A}`)).map((i) => i.id)).toEqual([other]);
  });

  it('second day: claimed on the last working day, rung, no WhatsApp, and today\'s calls not used up', async () => {
    const yesterday = previousWorkingDay(today);
    const owed = await lead('مردش امبارح');
    await claim(owed, cairoDateTime(yesterday, '11:00'));
    await call(owed, cairoDateTime(yesterday, '12:00'));
    const done = await lead('خلص النهارده');
    await claim(done, cairoDateTime(yesterday, '11:00'));
    await call(done, cairoDateTime(yesterday, '12:00'));
    await call(done, new Date(Date.now() - 60e3));
    await call(done, new Date(Date.now() - 30e3));
    const messaged = await lead('اتبعتله');
    await claim(messaged, cairoDateTime(yesterday, '11:00'));
    await call(messaged, cairoDateTime(yesterday, '12:00'));
    await h.db.getRepository(Lead).update({ id: messaged }, { whatsapp_sent_at: new Date() });
    ids.owed = owed;
    expect((await list('owner_A', '?kind=second_day')).map((i) => i.id)).toEqual([owed]);
  });

  it('bookings: the scheduled ones with their reminder call, for the rep holding the call', async () => {
    const l = await lead('حاجز');
    await h.db.getRepository(Lead).update({ id: l }, { status: 'booked' });
    const b = (await h.db.getRepository(Booking).save({ company_id: ids.A, lead_id: l, booked_by_user_id: ids.sales_A, reminder_owner_user_id: ids.sales_A, contacted_at: new Date(), scheduled_for: cairoDateTime(addDays(today, 5), '16:30'), status: 'scheduled' } as any)).id;
    ids.booking = b;
    const items = await list('owner_A', '?kind=bookings');
    expect(items.map((i) => i.id)).toEqual([b]);
    expect(items[0]).toMatchObject({ at: `${addDays(today, 5)} 16:30`, reminder_due_at: `${addDays(today, 4)} 16:30`, reminder_late: false, visit_passed: false, rep_name: 'Rep One' });
  });

  it('transfer: a promised call takes its lead and the rest of its trail; what stays is named', async () => {
    const res = await h.post('owner_A', '/followups/transfer', { kind: 'scheduled', ids: [ids.late, 999999], user_id: ids.sales2_A });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ moved_count: 1, to_name: 'Rep Two', skipped: [{ id: 999999, reason: 'missing' }] });
    const l = await h.db.getRepository(Lead).findOneByOrFail({ id: ids.leadPromise });
    expect(l.owner_user_id).toBe(ids.sales2_A);
    expect(l.first_claimed_at).not.toBeNull();
    expect((await h.db.getRepository(Reminder).findOneByOrFail({ id: ids.late })).user_id).toBe(ids.sales2_A);
    expect(await h.db.getRepository(LeadHandover).count({ where: { lead_id: ids.leadPromise, to_user_id: ids.sales2_A } })).toBe(1);
    // again: already theirs
    expect((await h.post('owner_A', '/followups/transfer', { kind: 'scheduled', ids: [ids.late], user_id: ids.sales2_A })).body.skipped[0].reason).toBe('already_owned');
  });

  it('transfer: an untouched lead moves itself, with a fresh claim that keeps the first one', async () => {
    const before = await h.db.getRepository(Lead).findOneByOrFail({ id: ids.waiting });
    expect((await h.post('team_lead_A', '/followups/transfer', { kind: 'untouched', ids: [ids.waiting, 999999], user_id: ids.sales2_A })).body).toMatchObject({ moved_count: 1, skipped: [{ id: 999999, reason: 'missing' }] });
    const after = await h.db.getRepository(Lead).findOneByOrFail({ id: ids.waiting });
    expect(after.owner_user_id).toBe(ids.sales2_A);
    expect(after.claimed_at!.getTime()).toBeGreaterThan(before.claimed_at!.getTime());
    expect(after.first_claimed_at!.getTime()).toBe(before.first_claimed_at!.getTime());
  });

  it('transfer: a booking moves only its reminder call, and not once the call is made', async () => {
    const lb = (await h.db.getRepository(Booking).findOneByOrFail({ id: ids.booking })).lead_id;
    expect((await h.post('owner_A', '/followups/transfer', { kind: 'bookings', ids: [ids.booking], user_id: ids.sales2_A })).body.moved_count).toBe(1);
    expect((await h.db.getRepository(Booking).findOneByOrFail({ id: ids.booking })).reminder_owner_user_id).toBe(ids.sales2_A);
    expect((await h.db.getRepository(Lead).findOneByOrFail({ id: lb })).owner_user_id).toBe(ids.sales_A);
    await h.db.getRepository(Booking).update({ id: ids.booking }, { reminder_call_at: new Date(), reminder_outcome: 'reminder_confirmed' });
    expect((await h.post('owner_A', '/followups/transfer', { kind: 'bookings', ids: [ids.booking], user_id: ids.sales_A })).body.skipped[0].reason).toBe('reminder_called');
  });

  it('needs the dashboard to read and leads.manage to move; input is checked', async () => {
    expect((await h.get('sales_A', '/followups?kind=scheduled')).status).toBe(403);
    expect((await h.post('sales_A', '/followups/transfer', { kind: 'scheduled', ids: [1], user_id: ids.sales2_A })).status).toBe(403);
    expect((await h.get('owner_A', '/followups?kind=examined')).status).toBe(400);
    expect((await h.post('owner_A', '/followups/transfer', { kind: 'scheduled', ids: [], user_id: ids.sales2_A })).status).toBe(400);
    expect((await h.post('owner_A', '/followups/transfer', { kind: 'scheduled', ids: [1], user_id: ids.sales_B })).body.code).toBe('OWNER_NOT_FOUND');
  });
});
