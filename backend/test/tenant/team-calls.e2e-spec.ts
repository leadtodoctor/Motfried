/**
 * «رقابة الفريق» ← «الرنّات»: which leads each rep rang, how many times, and whether the lead's calls are used up, by the
 * same count as the app's «محاولة n من m». Filters, search, paging, stopped staff, isolation and permission.
 */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { addDays, cairoDateTime, cairoDay } from '../../src/common/clock/cairo-clock';
import { CallLogEntry } from '../../src/domain/history/call-log-entry.entity';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { User, UserStatus } from '../../src/modules/users/entities/user.entity';

describe('Team watch: rings on leads', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let f: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const y = addDays(cairoDay(), -1);
  const y2 = addDays(cairoDay(), -2);
  const at = (day: string, time: string) => cairoDateTime(day, time);
  const dial = (lead: any, user: string, when: Date, direction = 'outbound', seconds = 0) =>
    h.db.getRepository(CallLogEntry).save({ company_id: ids.A, user_id: user, phone_number: lead.phone, lead_id: lead.id, direction, duration_seconds: seconds, occurred_at: when.getTime() } as any);
  const tap = (lead: any, user: string, when: Date) =>
    h.db.query('INSERT INTO call_attempts (company_id, lead_id, user_id, phone_number, started_at) VALUES (?,?,?,?,?)', [ids.A, lead.id, user, lead.phone, when]);
  const get = async (query = '', who = 'owner_A') => (await h.get(who, `/team-watch/calls?from=${y2}&to=${y}${query}`)).body;
  const rowOf = (body: any, lead: any, rep: string) => body.rows.find((r: any) => r.leadId === Number(lead.id) && r.repId === rep);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    f = mobileFixtures(h);
    const A = await h.mkCompany('Calls A');
    const B = await h.mkCompany('Calls B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    Object.assign(ids, { A: A.id, B: B.id });
    for (const [key, name, co, role] of [['owner_A', 'Owner', A.id, 'owner'], ['owner_B', 'Owner', B.id, 'owner'], ['lead_A', 'Team lead', A.id, 'team_lead'], ['mona', 'منى', A.id, 'sales'], ['heba', 'هبة', A.id, 'sales'], ['gone', 'رحلت', A.id, 'sales']] as const) {
      ids[key] = (await h.mkUser(name, `${key}@calls.test`, co, role)).id;
      h.tokenFor(key, ids[key]);
    }
    ids.t1 = (await h.post('owner_A', '/teams', { name: 'T1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner_A', '/teams', { name: 'T2', code: 'B' })).body.id;
    await h.db.getRepository(CompanyMembership).update({ user_id: ids.lead_A }, { team_id: ids.t1 });
    ids.d1 = await f.mkDoctor(A.id, 'د. سارة', { team_id: ids.t1 });
    ids.d2 = await f.mkDoctor(A.id, 'د. علي', { team_id: ids.t2 });
    const c1 = await f.mkCampaign(A.id, ids.d1);
    const c2 = await f.mkCampaign(A.id, ids.d2);
    const held = { owner_user_id: ids.mona, claimed_at: at(y2, '09:00'), first_claimed_at: at(y2, '09:00') };

    // the default policy: 2 calls a day over 2 days = 4
    // full: two by Mona, then two by Heba the next day; Mona's first call left all three of its traces
    ids.full = await f.mkLead(A.id, c1, 'أحمد كامل', { ...held, status: 'no_answer', owner_user_id: ids.heba });
    await tap(ids.full, ids.mona, at(y2, '10:00'));
    await dial(ids.full, ids.mona, at(y2, '10:00'));
    await f.mkResult(A.id, ids.full.id, ids.mona, 'no_answer', at(y2, '10:01'));
    await dial(ids.full, ids.mona, at(y2, '12:00'));
    await dial(ids.full, ids.heba, at(y, '10:00'));
    await dial(ids.full, ids.heba, at(y, '11:00'));
    // some: one call, and the client ringing back, which is no attempt
    ids.some = await f.mkLead(A.id, c1, 'سعاد', { ...held, status: 'no_answer' });
    await dial(ids.some, ids.mona, at(y, '13:00'));
    await dial(ids.some, ids.mona, at(y, '13:30'), 'inbound', 40);
    // answered on the first call; and one closed after a single call; and five calls on a lead of the other team
    ids.yes = await f.mkLead(A.id, c1, 'مهتم', { ...held, status: 'interested' });
    await dial(ids.yes, ids.mona, at(y, '14:00'), 'outbound', 90);
    ids.closed = await f.mkLead(A.id, c1, 'مغلق', { ...held, status: 'unreachable' });
    await dial(ids.closed, ids.mona, at(y, '15:00'));
    ids.over = await f.mkLead(A.id, c2, 'زيادة', { ...held, status: 'no_answer', owner_user_id: ids.heba });
    for (const t of ['10:00', '10:30', '11:00', '11:30', '12:00']) await dial(ids.over, ids.heba, at(y, t));
    // a chase started afresh yesterday: the earlier calls are rings of the period, not attempts of this chase
    ids.fresh = await f.mkLead(A.id, c1, 'دورة جديدة', { ...held, claimed_at: at(y, '09:00'), first_claimed_at: at(y, '09:00') });
    await dial(ids.fresh, ids.mona, at(y2, '16:00'));
    await dial(ids.fresh, ids.mona, at(y2, '16:30'));
    await dial(ids.fresh, ids.mona, at(y, '09:30'));
    // a rep who has since been stopped
    await dial(ids.some, ids.gone, at(y, '17:00'));
    await h.db.getRepository(User).update({ id: ids.gone }, { status: UserStatus.INACTIVE });
  });
  afterAll(async () => { await h.app?.close(); });

  it('counts each rep\'s rings per lead, one call once, and the lead\'s calls by everyone against its limit', async () => {
    const body = await get();
    expect(body).toMatchObject({ from: y2, to: y, maxAttempts: 4 });
    expect(rowOf(body, ids.full, ids.mona)).toMatchObject({ rings: 2, attempts: 4, state: 'done', holderName: 'هبة', doctorName: 'د. سارة' });
    expect(rowOf(body, ids.full, ids.heba)).toMatchObject({ rings: 2, attempts: 4, state: 'done' });
    // the stopped colleague's call still used one of the lead's, though they have no row
    expect(rowOf(body, ids.some, ids.mona)).toMatchObject({ rings: 1, attempts: 2, state: 'left' });
    expect(rowOf(body, ids.yes, ids.mona)).toMatchObject({ rings: 1, attempts: 1, state: 'answered' });
    expect(rowOf(body, ids.closed, ids.mona)).toMatchObject({ rings: 1, attempts: 1, state: 'closed_early' });
    expect(rowOf(body, ids.over, ids.heba)).toMatchObject({ rings: 5, attempts: 5, state: 'done' });
    expect(rowOf(body, ids.fresh, ids.mona)).toMatchObject({ rings: 3, attempts: 1, state: 'left' });
    expect(body.rows.some((r: any) => r.repId === ids.gone)).toBe(false);
  });

  it('agrees with the app\'s own count for the rep holding the lead', async () => {
    const app = (await h.get('heba', `/mobile/leads/${ids.full.id}`)).body.lead;
    expect(app).toMatchObject({ attemptsTotal: 4, maxAttempts: 4 });
  });

  it('sums each rep, and counts a lead two reps rang once in the total', async () => {
    const { reps, total } = await get();
    expect(reps).toEqual([
      { repId: ids.mona, name: 'منى', rings: 8, leads: 5, done: 1, left: 2, answered: 1, closed_early: 1 },
      { repId: ids.heba, name: 'هبة', rings: 7, leads: 2, done: 2, left: 0, answered: 0, closed_early: 0 },
    ]);
    expect(total).toEqual({ rings: 15, leads: 6, done: 2, left: 2, answered: 1, closed_early: 1 });
  });

  it('narrows the list by day, rep, state, unit, name and number, and pages it', async () => {
    const first = (await h.get('owner_A', `/team-watch/calls?from=${y2}&to=${y2}`)).body;
    expect(first.rows.map((r: any) => [r.leadId, r.rings])).toEqual([[Number(ids.fresh.id), 2], [Number(ids.full.id), 2]]);
    expect((await get(`&repId=${ids.heba}`)).rows.map((r: any) => r.leadId)).toEqual([Number(ids.over.id), Number(ids.full.id)]);
    expect((await get('&state=closed_early')).rows.map((r: any) => r.leadId)).toEqual([Number(ids.closed.id)]);
    expect((await get(`&doctorId=${ids.d2}`)).rows.map((r: any) => r.leadId)).toEqual([Number(ids.over.id)]);
    expect((await get(`&q=${encodeURIComponent('احمد')}`)).count).toBe(2);
    expect((await get(`&q=${ids.some.phone}`)).rows.map((r: any) => r.leadId)).toEqual([Number(ids.some.id)]);
    const p2 = await get('&limit=5&page=2');
    expect(p2).toMatchObject({ count: 7, page: 2, pages: 2, limit: 5 });
    expect(p2.rows).toHaveLength(2);
    expect(p2.reps).toHaveLength(2); // the rep table is the whole period's, whatever the list is narrowed to
  });

  it('a team lead sees the whole company, another company nothing, and a rep is refused', async () => {
    expect((await get('', 'lead_A')).count).toBe(7); // one group: the whole company
    expect(await get('', 'owner_B')).toMatchObject({ rows: [], reps: [], count: 0 });
    expect((await h.get('mona', '/team-watch/calls')).status).toBe(403);
  });
});
