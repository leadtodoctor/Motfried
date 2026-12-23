/**
 * The claim engine on the unified lead model (/api/mobile/my/claim-status, /my/claim, /my/no-work): the pool per doctor,
 * the tiers, the hold limit, the Cairo-hours window, "unrestricted" accounts, the audit trail and the race on a shared pool.
 */
import { bootstrap } from './harness';
import { cairoHour } from '../../src/common/clock/cairo-clock';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { CompanySetting } from '../../src/modules/company-settings/entities/company-setting.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { UserDoctor } from '../../src/domain/core/user-doctor.entity';
import { CallResult } from '../../src/domain/history/call-result.entity';
import { ClaimAttempt } from '../../src/domain/history/claim-attempt.entity';
import { LeadHandover } from '../../src/domain/history/lead-handover.entity';
import { PoolReturnService } from '../../src/features/distribution/pool-return.service';

describe('Mobile claim engine', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  const ids: Record<string, any> = {};
  let phone = 5000;
  const repo = (e: any) => h.db.getRepository(e);
  const num = (a: number, b: number) => a - b;
  const status = (who: string) => h.get(who, '/mobile/my/claim-status');
  const claim = (who: string, count: any) => h.post(who, '/mobile/my/claim', { count });
  const pool = async (campaign: number, n: number, extra: Partial<Lead> = {}) => {
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const r = await h.post('owner_A', '/leads', { name: `lead ${++phone}`, phone: `0103${String(phone).padStart(7, '0')}`, campaign_id: campaign });
      out.push(r.body.id);
    }
    if (out.length && Object.keys(extra).length) await repo(Lead).update(out as any, extra as any);
    return out;
  };
  const attempts = (user: string) => repo(ClaimAttempt).find({ where: { company_id: ids.A, user_id: user }, order: { id: 'ASC' } });
  const link = (user: string, doctor: number, rank: 'primary' | 'secondary' | 'tertiary') =>
    repo(UserDoctor).save({ company_id: ids.A, user_id: user, doctor_id: doctor, rank } as any);
  const setting = async (company: string, key: string, value: string) => {
    const r = await repo(CompanySetting).findOne({ where: { company_id: company, key } });
    if (r) await repo(CompanySetting).update({ id: r.id }, { value });
    else await repo(CompanySetting).save({ company_id: company, key, value } as any);
  };
  const open = () => Promise.all([setting(ids.A, 'claim_open_hour', '0'), setting(ids.A, 'claim_close_hour', '24')]);
  const worked = (leadIds: number[], user: string) =>
    Promise.all(leadIds.map((id) => repo(CallResult).save({ company_id: ids.A, lead_id: id, user_id: user, outcome: 'no_answer', kind: 'lead' } as any)));

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    const A = await h.mkCompany('Claim A');
    const B = await h.mkCompany('Claim B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    Object.assign(ids, { A: A.id, B: B.id });
    ids.owner_A = (await h.mkUser('Owner', 'owner-a@claim.test', A.id, 'owner')).id;
    for (const k of ['rep1', 'rep2', 'rep3', 'rep4', 'free']) ids[k] = (await h.mkUser(k, `${k}@claim.test`, A.id, 'sales')).id;
    ids.repB = (await h.mkUser('repB', 'repb@claim.test', B.id, 'sales')).id;
    ids.owner_B = (await h.mkUser('OwnerB', 'owner-b@claim.test', B.id, 'owner')).id;
    for (const k of ['owner_A', 'rep1', 'rep2', 'rep3', 'rep4', 'free', 'repB', 'owner_B']) h.tokenFor(k, ids[k]);
    ids.team = (await h.post('owner_A', '/teams', { name: 'T', code: 'A' })).body.id;
    const mkDoctor = async (name: string) => {
      const d = (await h.post('owner_A', '/doctors', { name, team_id: ids.team })).body.id;
      const c = (await h.post('owner_A', `/doctors/${d}/campaigns`, { name: `C ${name}` })).body.id;
      return { d, c };
    };
    Object.assign(ids, { dr1: await mkDoctor('Dr One'), dr2: await mkDoctor('Dr Two'), dr3: await mkDoctor('Dr Three') });
    await open();
  });
  afterAll(async () => { await h.app?.close(); });

  it('status of a rep with no doctor: nothing to pull, window as set, the offered batch sizes', async () => {
    const r = await status('rep1');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ batchSizes: [5, 10, 15], holdLimit: 0, unrestricted: false, uncalledHeld: 0, canClaim: false, totalAvailable: 0, tiers: [], messagesOwed: 0 });
    expect(r.body.window).toMatchObject({ open: true, from: '00:00', to: '24:00' });
    expect(r.body.noWork).toMatchObject({ pressesToday: 0, required: 5, gapMinutes: 45, available: true });
  });

  it('claiming with no linked doctor is refused and logged', async () => {
    const r = await claim('rep1', 5);
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('لا يوجد طبيب مرتبط بك');
    expect((await attempts(ids.rep1)).map((a) => a.result)).toEqual(['blocked_nolink']);
  });

  it('refuses a batch size the app does not offer; a claim takes the oldest first and writes the hand-over and the attempt', async () => {
    await link(ids.rep1, ids.dr1.d, 'primary');
    const leads = await pool(ids.dr1.c, 7);
    ids.pool1 = leads;
    expect((await claim('rep1', 7)).status).toBe(400);
    expect((await claim('rep1', 7)).body.error).toContain('5');

    const s0 = await status('rep1');
    expect(s0.body).toMatchObject({ totalAvailable: 7, canClaim: true });
    expect(s0.body.tiers).toEqual([{ tier: 1, doctorId: ids.dr1.d, doctorName: 'Dr One', campaignId: null, campaignName: null, available: 7 }]);

    const r = await claim('rep1', 5);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, claimed: 5, requested: 5 });
    expect(r.body.remaining[0].available).toBe(2);
    const owned = await repo(Lead).find({ where: { company_id: ids.A, owner_user_id: ids.rep1 }, order: { id: 'ASC' } });
    expect(owned.map((l) => Number(l.id))).toEqual(leads.slice(0, 5)); // oldest first
    expect(owned.every((l) => l.claimed_at && l.first_claimed_at)).toBe(true);
    const handovers = await repo(LeadHandover).find({ where: { company_id: ids.A, to_user_id: ids.rep1, reason: 'claimed' } });
    expect(handovers).toHaveLength(5);
    expect(handovers.every((x) => x.from_user_id === null)).toBe(true);
    const log = await attempts(ids.rep1);
    expect(log[log.length - 1]).toMatchObject({ result: 'claimed', requested: 5, claimed: 5 });
  });

  it('the hold limit: the five just pulled must each get an outcome before the next batch', async () => {
    const s = await status('rep1');
    expect(s.body.uncalledHeld).toBe(5);
    expect([...s.body.uncalledIds].sort(num)).toEqual(ids.pool1.slice(0, 5));
    expect(s.body.canClaim).toBe(false);
    expect(s.body.lastBatch.leadIds).toEqual(ids.pool1.slice(0, 5));

    const r = await claim('rep1', 5);
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ uncalledHeld: 5 });
    expect(r.body.error).toContain('لديك 5 ليد لم تتصل بهم');
    expect((await attempts(ids.rep1)).pop()!.result).toBe('blocked_hold');

    // a manual close is not work; only a real call counts
    await repo(CallResult).save({ company_id: ids.A, lead_id: ids.pool1[0], user_id: ids.rep1, outcome: 'follow_up', kind: 'manual' } as any);
    expect((await status('rep1')).body.uncalledHeld).toBe(5);

    await worked(ids.pool1.slice(0, 5), ids.rep1);
    // the outcome moves the lead off new/no_answer in real life; either way the call clears the hold
    expect((await status('rep1')).body.uncalledHeld).toBe(0);
  });

  it('a short pool gives what is left; an emptied pool is an "empty" attempt and a 400', async () => {
    const r = await claim('rep1', 5);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ claimed: 2, requested: 5 });
    await worked(ids.pool1.slice(5), ids.rep1);
    const empty = await claim('rep1', 5);
    expect(empty.status).toBe(400);
    expect(empty.body.error).toContain('لا توجد ليدز متاحة');
    expect((await attempts(ids.rep1)).pop()).toMatchObject({ result: 'empty', requested: 5 });
  });

  it('tiers: the primary doctor\'s pool is emptied before the secondary is touched; a lead that did not answer yesterday goes out first, history kept', async () => {
    await link(ids.rep2, ids.dr2.d, 'primary');
    await link(ids.rep2, ids.dr3.d, 'secondary');
    const a = await pool(ids.dr2.c, 2);
    const b = await pool(ids.dr3.c, 4);
    const chased = b[3]; // the newest of the secondary pool, but called yesterday without an answer and back in the pool
    await repo(Lead).update({ id: chased }, { first_claimed_at: new Date(Date.now() - 864e5), status: 'no_answer' });
    const r = await claim('rep2', 5);
    expect(r.body.claimed).toBe(5);
    const owned = (await repo(Lead).find({ where: { company_id: ids.A, owner_user_id: ids.rep2 } })).map((l) => Number(l.id));
    expect(owned.sort(num)).toEqual([...a, chased, b[0], b[1]].sort(num)); // both of tier 1, then the chased one, then oldest
    expect(r.body.remaining).toEqual([{ tier: 1, doctorId: ids.dr2.d, doctorName: 'Dr Two', campaignId: null, campaignName: null, available: 0 }, { tier: 2, doctorId: ids.dr3.d, doctorName: 'Dr Three', campaignId: null, campaignName: null, available: 1 }]);
    // the chased lead keeps its first claim (its chase), a fresh claimed_at
    const c = await repo(Lead).findOneByOrFail({ id: chased });
    expect(c.first_claimed_at!.getTime()).toBeLessThan(Date.now() - 864e5 + 60e3);
    expect(c.claimed_at!.getTime()).toBeGreaterThan(Date.now() - 60e3);
  });

  it('only leads still being chased are drawn: an interested lead, or one whose WhatsApp step is done, is not handed out', async () => {
    await link(ids.rep3, ids.dr1.d, 'primary');
    const [fresh, interested, called, messaged] = await pool(ids.dr1.c, 4);
    await repo(Lead).update({ id: interested }, { status: 'interested' });
    await repo(CallResult).save({ company_id: ids.A, lead_id: called, user_id: ids.rep2, outcome: 'no_answer', kind: 'lead' } as any);
    await repo(Lead).update({ id: called }, { status: 'no_answer' });
    await repo(Lead).update({ id: messaged }, { status: 'no_answer', whatsapp_sent_at: new Date() });
    expect((await status('rep3')).body.totalAvailable).toBe(2);
    const r = await claim('rep3', 5);
    expect(r.body.claimed).toBe(2);
    expect((await repo(Lead).findOneByOrFail({ id: fresh })).owner_user_id).toBe(ids.rep3);
    expect((await repo(Lead).findOneByOrFail({ id: called })).owner_user_id).toBe(ids.rep3);
    expect((await repo(Lead).findOneByOrFail({ id: interested })).owner_user_id).toBeNull();
    expect((await repo(Lead).findOneByOrFail({ id: messaged })).owner_user_id).toBeNull();
  });

  it('the window: closed hours refuse and log; an unrestricted account is told it is open and may pull with a hold', async () => {
    const hour = cairoHour();
    if (hour >= 1) { await setting(ids.A, 'claim_open_hour', '0'); await setting(ids.A, 'claim_close_hour', String(hour)); }
    else { await setting(ids.A, 'claim_open_hour', '1'); await setting(ids.A, 'claim_close_hour', '2'); }
    await link(ids.free, ids.dr1.d, 'primary');
    await pool(ids.dr1.c, 12);

    const closed = await claim('rep3', 5);
    expect(closed.status).toBe(400);
    expect(closed.body.error).toContain('متاح من');
    expect((await attempts(ids.rep3)).pop()!.result).toBe('blocked_window');
    expect((await status('rep3')).body).toMatchObject({ canClaim: false, window: { open: false } });

    await repo(CompanyMembership).update({ company_id: ids.A, user_id: ids.free }, { unrestricted: true });
    expect((await status('free')).body).toMatchObject({ unrestricted: true, holdLimit: 1000000, window: { open: true } });
    expect((await claim('free', 5)).body.claimed).toBe(5);
    expect((await claim('free', 5)).body.claimed).toBe(5); // still holding the first five: not asked
    await open();
  });

  it('a broken window setting never closes claiming for good: inverted hours fall back to 10-22', async () => {
    await setting(ids.A, 'claim_open_hour', '22');
    await setting(ids.A, 'claim_close_hour', '10');
    expect((await status('rep1')).body.window).toMatchObject({ from: '10:00', to: '22:00' });
    await open();
  });

  it('no work: refused while leads wait or tabs hold work, accepted when empty, spaced by the gap, counted per day', async () => {
    await link(ids.rep4, ids.dr2.d, 'primary'); // dr2's pool is empty
    const first = await h.post('rep4', '/mobile/my/no-work');
    expect(first.status).toBe(201);
    expect(first.body.noWork).toMatchObject({ pressesToday: 1, required: 5, done: false });
    const again = await h.post('rep4', '/mobile/my/no-work');
    expect(again.status).toBe(400);
    expect(again.body.noWork.nextAllowedAt).toEqual(expect.any(String));
    expect((await attempts(ids.rep4)).map((a) => a.result)).toEqual(['no_work']);

    // leads waiting: the pool must be pulled first
    await pool(ids.dr2.c, 1);
    const waiting = await h.post('rep4', '/mobile/my/no-work');
    expect(waiting.status).toBe(400);
    expect(waiting.body.error).toContain('ليد بانتظارك');
  });

  it('a shared pool under a race: two reps pulling at once never get the same lead', async () => {
    const doc = await (async () => { const d = (await h.post('owner_A', '/doctors', { name: 'Race', team_id: ids.team })).body.id; const c = (await h.post('owner_A', `/doctors/${d}/campaigns`, { name: 'CR' })).body.id; return { d, c }; })();
    const [x, y] = [await h.mkUser('Race X', 'racex@claim.test', ids.A, 'sales'), await h.mkUser('Race Y', 'racey@claim.test', ids.A, 'sales')];
    h.tokenFor('raceX', x.id); h.tokenFor('raceY', y.id);
    await link(x.id, doc.d, 'primary');
    await link(y.id, doc.d, 'primary');
    const leads = await pool(doc.c, 5);
    const [rx, ry] = await Promise.all([claim('raceX', 5), claim('raceY', 5)]);
    const got = [rx, ry].filter((r) => r.status === 200).reduce((n, r) => n + r.body.claimed, 0);
    expect(got).toBe(5);
    const rows = await repo(Lead).find({ where: leads.map((id) => ({ id })) as any });
    expect(rows.every((l) => l.owner_user_id === x.id || l.owner_user_id === y.id)).toBe(true);
    expect(new Set(rows.map((l) => l.owner_user_id)).size).toBeGreaterThanOrEqual(1);
    expect(await repo(LeadHandover).count({ where: { company_id: ids.A, reason: 'claimed' } as any })).toBeGreaterThanOrEqual(5);
  });

  it('closing time hands a silent lead back by itself (the rep cannot): nobody pulls it again today; tomorrow it goes out, chase kept', async () => {
    const dr = await (async () => {
      const d = (await h.post('owner_A', '/doctors', { name: 'Dr Return', team_id: ids.team })).body.id;
      return { d, c: (await h.post('owner_A', `/doctors/${d}/campaigns`, { name: 'C Return' })).body.id };
    })();
    ids.ret = (await h.mkUser('ret', 'ret@claim.test', ids.A, 'sales')).id;
    h.tokenFor('ret', ids.ret);
    await link(ids.ret, dr.d, 'primary');
    const [lead] = await pool(dr.c, 1);
    expect((await claim('ret', 5)).body.claimed).toBe(1);
    await repo(Lead).update({ id: lead } as any, { status: 'no_answer' } as any);
    await worked([lead], ids.ret); // one silent call: calls are still left today
    // the rep's button is gone: the old endpoint refuses
    expect((await h.post('ret', `/mobile/leads/${lead}/return-to-pool`)).status).toBe(409);
    expect((await repo(Lead).findOneByOrFail({ id: lead })).owner_user_id).toBe(ids.ret);

    const sweeper = h.app.get(PoolReturnService);
    expect((await sweeper.workEnd(ids.A, new Date(), true)).returned).toBeGreaterThanOrEqual(1);
    expect(await repo(LeadHandover).findOne({ where: { company_id: ids.A, lead_id: lead, reason: 'work_end' } as any })).toBeTruthy();

    // the same day: not offered, not pulled, and nothing held back
    const s = await status('ret');
    expect(s.body).toMatchObject({ uncalledHeld: 0, uncalledIds: [], totalAvailable: 0 });
    expect((await claim('ret', 5)).status).toBe(400);
    expect((await repo(Lead).findOneByOrFail({ id: lead })).owner_user_id).toBeNull();

    // the next day: the return and the call are yesterday's, so it is pulled again with its chase kept, and on its last
    // day it gets every call it has left (3 of 4)
    await h.db.query("UPDATE lead_handovers SET created_at = DATE_SUB(created_at, INTERVAL 1 DAY) WHERE company_id = ? AND lead_id = ? AND reason = 'work_end'", [ids.A, lead]);
    await h.db.query('UPDATE call_results SET created_at = DATE_SUB(created_at, INTERVAL 1 DAY) WHERE company_id = ? AND lead_id = ?', [ids.A, lead]);
    await h.db.query('UPDATE leads SET first_claimed_at = DATE_SUB(first_claimed_at, INTERVAL 1 DAY) WHERE company_id = ? AND id = ?', [ids.A, lead]);
    expect((await claim('ret', 5)).body.claimed).toBe(1);
    const row = await repo(Lead).findOneByOrFail({ id: lead });
    expect(row.owner_user_id).toBe(ids.ret);
    expect(row.status).toBe('no_answer');
    const mine = (await h.get('ret', '/mobile/leads')).body.leads.find((l: any) => Number(l.id) === lead);
    expect(mine.nextAction).toMatchObject({ action: 'call', callsLeftToday: 3 });
  });

  it('a call alone (the phone\'s log) still holds the next pull back; the result the rep records releases it', async () => {
    const d = (await h.post('owner_A', '/doctors', { name: 'Dr Dial', team_id: ids.team })).body.id;
    const c = (await h.post('owner_A', `/doctors/${d}/campaigns`, { name: 'C Dial' })).body.id;
    ids.dial = (await h.mkUser('dial', 'dial@claim.test', ids.A, 'sales')).id;
    h.tokenFor('dial', ids.dial);
    await link(ids.dial, d, 'primary');
    const [lead] = await pool(c, 2);
    expect((await claim('dial', 5)).body.claimed).toBe(2);
    expect((await status('dial')).body.uncalledHeld).toBe(2);
    await h.db.query(
      "INSERT INTO call_log_entries (company_id, user_id, phone_number, lead_id, direction, duration_seconds, occurred_at) VALUES (?, ?, '01000000000', ?, 'outbound', 0, ?)",
      [ids.A, ids.dial, lead, Date.now() + 1000],
    );
    expect((await status('dial')).body.uncalledHeld).toBe(2);
    await worked([lead], ids.dial);
    const s = await status('dial');
    expect(s.body.uncalledHeld).toBe(1);
    expect(s.body.uncalledIds).not.toContain(lead);
    expect((await claim('dial', 5)).status).toBe(400); // the other one still needs its result
  });

  it('isolation: another company\'s rep sees none of this pool, and the surface needs a login', async () => {
    const s = await status('repB');
    expect(s.body).toMatchObject({ totalAvailable: 0, tiers: [] });
    expect((await claim('repB', 5)).status).toBe(400);
    expect((await h.http().get('/api/mobile/my/claim-status')).status).toBe(401);
  });
});
