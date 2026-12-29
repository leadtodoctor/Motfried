/** Phase 4b: after the visit - chasing the examined clients who have not started the plan (app + dashboard). */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { addDays, cairoDateTime, cairoDay } from '../../src/common/clock/cairo-clock';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { CallLogEntry } from '../../src/domain/history/call-log-entry.entity';

describe('Plan follow-up: examined clients who have not started', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const today = cairoDay();
  const m = (who: string, url: string, body: any = {}) => h.post(who, `/mobile${url}`, body);
  const mget = (who: string, url: string) => h.get(who, `/mobile${url}`);
  let device = 0;

  /** An examined visit booked by `rep`, synced into a case; returns the case id. */
  const mkCase = async (label: string, rep: string, extra: any = {}) => {
    const lead = await fx.mkLead(ids.A, ids.camp, label, { owner_user_id: ids[rep], status: 'booked', ...extra });
    const bk = await h.db.getRepository(Booking).save({
      company_id: ids.A, lead_id: lead.id, booked_by_user_id: ids[rep], reminder_owner_user_id: ids[rep],
      contacted_at: new Date(), scheduled_for: cairoDateTime(today, '10:00'), status: 'examined',
    } as any);
    await h.post('admin_A', '/finance/sync', {});
    const [c] = await h.db.query('SELECT id FROM fin_cases WHERE company_id = ? AND booking_id = ?', [ids.A, bk.id]);
    ids[label] = Number(c.id);
    ids[`${label}_lead`] = lead;
    return Number(c.id);
  };
  /** A connected call from `rep` to the case's client, a minute ago. */
  const call = (rep: string, label: string) =>
    h.db.getRepository(CallLogEntry).save({ company_id: ids.A, user_id: ids[rep], phone_number: ids[`${label}_lead`].phone, direction: 'outbound', duration_seconds: 40, occurred_at: Date.now() - 60e3, device_call_id: ++device } as any);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Plan A');
    const K = await h.mkCompany('Plan Kitchens');
    await h.subscribe(A.id); await h.subscribe(K.id);
    ids.A = A.id; ids.K = K.id;
    await h.db.getRepository(Company).update({ id: K.id }, { industry: 'kitchens' } as any);
    for (const r of ['owner', 'admin']) { ids[`${r}_A`] = (await h.mkUser(r, `${r}-a@p.test`, A.id, r)).id; h.tokenFor(`${r}_A`, ids[`${r}_A`]); }
    ids.admin_K = (await h.mkUser('admin', 'admin-k@p.test', K.id, 'admin')).id; h.tokenFor('admin_K', ids.admin_K);
    ids.rep_K = (await h.mkUser('rep', 'rep-k@p.test', K.id, 'sales')).id; h.tokenFor('rep_K', ids.rep_K);
    ids.t1 = (await h.post('owner_A', '/teams', { name: 'فريق 1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner_A', '/teams', { name: 'فريق 2', code: 'B' })).body.id;
    for (const [key, role, team] of [['tl1', 'team_lead', 1], ['tl2', 'team_lead', 2], ['rep1', 'sales', 1], ['rep2', 'sales', 1], ['rep3', 'sales', 2], ['free', 'sales', 1]] as const) {
      ids[key] = (await h.mkUser(key, `${key}@p.test`, A.id, role)).id;
      await h.db.getRepository(CompanyMembership).update({ company_id: A.id, user_id: ids[key] }, { team_id: team === 1 ? ids.t1 : ids.t2 });
      h.tokenFor(key, ids[key]);
    }
    await h.db.getRepository(CompanyMembership).update({ company_id: A.id, user_id: ids.free }, { unrestricted: true });
    ids.d1 = await fx.mkDoctor(A.id, 'د. متابعة', { team_id: ids.t1 });
    ids.camp = await fx.mkCampaign(A.id, ids.d1);
  });
  afterAll(async () => { await h.app?.close(); });

  describe('the rep\'s list', () => {
    it('an examined client is chased by the rep who booked them, and only that rep', async () => {
      await mkCase('p1', 'rep1');
      const r = (await mget('rep1', '/my/plan-followups?tab=pending')).body;
      expect(r.cases).toHaveLength(1);
      expect(r.cases[0]).toMatchObject({ caseId: ids.p1, caseName: 'p1', state: 'pending', due: true, tries: 0, maxTries: 4, leadId: Number(ids.p1_lead.id) });
      expect(r.counts).toEqual({ pending: 1, due: 1, started: 0, closed: 0 });
      expect((await mget('rep2', '/my/plan-followups?tab=pending')).body.cases).toEqual([]);
      expect((await mget('rep1', '/my/plan-followups?q=p1')).body.cases).toHaveLength(1);
      expect((await mget('rep2', '/my/plan-followups?q=p1')).body.cases).toEqual([]);
    });

    it('the counts and the examined list carry the plan', async () => {
      const counts = (await mget('rep1', '/my/followups/counts')).body;
      expect(counts).toMatchObject({ planFollowupsDue: 1, planFollowupsPending: 1 });
      const ex = (await mget('rep1', '/my/followups?kind=examined')).body;
      expect(ex.items[0].plan).toMatchObject({ caseId: ids.p1, started: false, closedReason: null });
    });
  });

  describe('one ring', () => {
    it('refuses what makes no sense', async () => {
      const bad = (body: any) => m('rep1', `/my/plan-followups/${ids.p1}/outcome`, body);
      expect((await bad({ outcome: 'wow' })).status).toBe(400);
      expect((await bad({ outcome: 'undecided', nextOn: today })).status).toBe(400); // not after today
      expect((await bad({ outcome: 'undecided', nextOn: addDays(today, 91) })).status).toBe(400);
      expect((await bad({ outcome: 'undecided', nextOn: '2026-13-45' })).status).toBe(400);
      expect((await bad({ outcome: 'not_continuing' })).status).toBe(400); // no reason
      expect((await bad({ outcome: 'not_continuing', reason: 'other' })).status).toBe(400); // other needs a note
      expect((await m('rep2', `/my/plan-followups/${ids.p1}/outcome`, { outcome: 'no_answer' })).status).toBe(403);
      expect((await m('rep1', '/my/plan-followups/99999/outcome', { outcome: 'no_answer' })).status).toBe(404);
    });

    it('"no answer" needs no proof, comes back in two days, and uses one try', async () => {
      const r = await m('rep1', `/my/plan-followups/${ids.p1}/outcome`, { outcome: 'no_answer' });
      expect(r.status).toBe(200);
      expect(r.body.case).toMatchObject({ tries: 1, nextOn: addDays(today, 2), due: false, lastOutcomeLabel: 'لم يرد' });
      expect(r.body.counts).toMatchObject({ pending: 1, due: 0 });
    });

    it('a claim that the client answered needs a connected call, or a written reason', async () => {
      const refused = await m('rep1', `/my/plan-followups/${ids.p1}/outcome`, { outcome: 'undecided' });
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({ code: 'NEEDS_REAL_CALL', contactedViaOptions: ['whatsapp'] });
      expect((await m('rep1', `/my/plan-followups/${ids.p1}/outcome`, { outcome: 'undecided', contactedVia: 'whatsapp' })).status).toBe(400); // no note
      const chat = await m('rep1', `/my/plan-followups/${ids.p1}/outcome`, { outcome: 'undecided', contactedVia: 'whatsapp', contactNote: 'قال هيرد الأسبوع الجاي', note: 'محتار' });
      expect(chat.status).toBe(200);
      // the second try of the same day replaces the first: still one try, now "undecided", a week on
      expect(chat.body.case).toMatchObject({ tries: 1, lastOutcomeLabel: 'لم يقرر بعد، متابعة لاحقة', nextOn: addDays(today, 7) });
      expect(chat.body.case.lastNote).toContain('رد مكتوب');
      const rings = await h.db.query('SELECT outcome, evidence FROM fin_case_followups WHERE company_id = ? AND case_id = ?', [ids.A, ids.p1]);
      expect(rings).toHaveLength(1);
      expect(rings[0]).toMatchObject({ outcome: 'undecided', evidence: 'whatsapp' });
    });

    it('a connected call is proof, and "started" starts the plan - for the accounts too', async () => {
      await call('rep1', 'p1');
      const r = await m('rep1', `/my/plan-followups/${ids.p1}/outcome`, { outcome: 'started' });
      expect(r.status).toBe(200);
      expect(r.body.case).toMatchObject({ state: 'started', planStartedOn: today });
      expect(r.body.counts).toEqual({ pending: 0, due: 0, started: 1, closed: 0 });
      const acct = (await h.get('admin_A', `/finance/cases/${ids.p1}`)).body.case;
      expect(acct).toMatchObject({ planStarted: true, planStartedOn: today });
      expect((await m('rep1', `/my/plan-followups/${ids.p1}/outcome`, { outcome: 'no_answer' })).status).toBe(400); // already started
      expect((await mget('rep1', '/my/plan-followups?tab=started')).body.cases.map((c: any) => c.caseId)).toContain(ids.p1);
    });

    it('the fourth try closes the chase', async () => {
      await mkCase('p2', 'rep1');
      const past = (n: number) => new Date(Date.now() - n * 86400e3);
      for (const n of [10, 9, 8]) {
        await h.db.query('INSERT INTO fin_case_followups (company_id, case_id, user_id, outcome, evidence, created_at) VALUES (?,?,?,?,?,?)', [ids.A, ids.p2, ids.rep1, 'no_answer', 'manual', past(n)]);
      }
      const r = await m('rep1', `/my/plan-followups/${ids.p2}/outcome`, { outcome: 'no_answer' });
      expect(r.body.case).toMatchObject({ state: 'closed', closedReasonLabel: 'انتهت المحاولات', tries: 4 });
      expect(r.body.counts.closed).toBe(1);
    });

    it('"not continuing" closes with the rep\'s reason; a closed case takes no more rings', async () => {
      await mkCase('p3', 'rep1');
      await call('rep1', 'p3');
      const r = await m('rep1', `/my/plan-followups/${ids.p3}/outcome`, { outcome: 'not_continuing', reason: 'price' });
      expect(r.body.case).toMatchObject({ state: 'closed', closedReasonLabel: 'السعر' });
      expect((await m('rep1', `/my/plan-followups/${ids.p3}/outcome`, { outcome: 'no_answer' })).status).toBe(400);
      expect((await mget('rep1', '/my/plan-followups?tab=closed')).body.cases.map((c: any) => c.caseId)).toEqual(expect.arrayContaining([ids.p3, ids.p2]));
    });

    it('an unrestricted account is not asked for proof', async () => {
      await mkCase('p4', 'free');
      const r = await m('free', `/my/plan-followups/${ids.p4}/outcome`, { outcome: 'will_start', nextOn: addDays(today, 5) });
      expect(r.status).toBe(200);
      expect(r.body.case).toMatchObject({ lastOutcomeLabel: 'سيبدأ', nextOn: addDays(today, 5) });
    });
  });

  describe('"started", said outright', () => {
    it('flips on and off for the rep\'s own case only', async () => {
      await mkCase('p5', 'rep2');
      expect((await m('rep1', `/my/plan-cases/${ids.p5}/started`, { started: true })).status).toBe(403);
      expect((await m('rep2', `/my/plan-cases/${ids.p5}/started`, { started: 'yes' })).status).toBe(400);
      const on = await m('rep2', `/my/plan-cases/${ids.p5}/started`, { started: true });
      expect(on.body.case).toMatchObject({ state: 'started' });
      expect(on.body.counts.started).toBe(1);
      const off = await m('rep2', `/my/plan-cases/${ids.p5}/started`, { started: false });
      expect(off.body.case).toMatchObject({ state: 'pending', planStartedOn: null });
    });
  });

  describe('the dashboard', () => {
    it('sales are refused; every manager sees the whole company (teams are gone)', async () => {
      expect((await h.get('rep1', '/plan-followups')).status).toBe(403);
      const tl1 = (await h.get('tl1', '/plan-followups?state=all')).body;
      expect(tl1.cases.map((c: any) => c.caseId)).toEqual(expect.arrayContaining([ids.p1, ids.p2, ids.p3, ids.p4, ids.p5]));
      expect(tl1.summary).toMatchObject({ examined: 5, started: 1, startedAfterFollowup: 1, closed: 2 });
      expect((await h.get('tl2', '/plan-followups?state=all')).body.cases.length).toBe(5);
      expect((await h.get('admin_A', '/plan-followups?state=all')).body.cases.length).toBe(5);
      expect((await h.get('admin_A', `/plan-followups?state=pending&userId=${ids.rep2}`)).body.cases.map((c: any) => c.caseId)).toEqual([ids.p5]);
    });

    it('filters by the rep who chases; the picker lists every working rep with a case, and a stopped one\'s cases are unowned', async () => {
      const list = async (qs: string) => (await h.get('admin_A', `/plan-followups?state=all${qs}`)).body;
      const caseIds = (r: any) => r.cases.map((c: any) => c.caseId).sort();
      const names = (r: any) => r.reps.map((x: any) => x.name);
      const one = await list(`&userId=${ids.rep1}`);
      expect(caseIds(one)).toEqual([ids.p1, ids.p2, ids.p3].sort());
      expect(one.summary).toMatchObject({ examined: 3, started: 1, closed: 2 });
      expect(names(one)).toEqual(['free', 'rep1', 'rep2']); // the others stay to switch to; rep3 has no case
      expect(caseIds(await list('&userId=none'))).toEqual([]);
      const status = (s: string) => h.db.query('UPDATE users SET status = ? WHERE id = ?', [s, ids.rep2]);
      await status('inactive');
      try {
        const none = await list('&userId=none&x=1'); // another address, so a cached answer is not read
        expect(caseIds(none)).toEqual([ids.p5]);
        expect(names(none)).toEqual(['free', 'rep1']);
      } finally {
        await status('active');
      }
    });

    it('hands a chase over without moving the credit; refuses an account that is not a sales rep', async () => {
      expect((await h.post('tl1', '/plan-followups/transfer', { caseIds: [ids.p5], toUserId: ids.tl1 })).status).toBe(400); // not a sales rep
      const r = await h.post('tl1', '/plan-followups/transfer', { caseIds: [ids.p5, 99999], toUserId: ids.rep1 });
      expect(r.body).toMatchObject({ ok: true, moved: 1, skipped: 1 });
      expect((await mget('rep1', '/my/plan-followups?tab=pending')).body.cases.map((c: any) => c.caseId)).toContain(ids.p5);
      expect((await mget('rep2', '/my/plan-followups?tab=pending')).body.cases).toEqual([]);
      // the credit stayed with rep2: the account still counts it for them
      const acct = (await h.get('admin_A', `/finance/cases/${ids.p5}`)).body.case;
      expect(acct.employeeName).toBeTruthy();
    });

    it('closes from the dashboard and reopens with the tries starting over', async () => {
      const closed = await h.post('tl1', '/plan-followups/close', { caseIds: [ids.p4] });
      expect(closed.body).toMatchObject({ closed: 1 });
      expect((await h.post('tl1', '/plan-followups/close', {})).status).toBe(400);
      expect((await h.post('tl1', `/plan-followups/${ids.p1}/reopen`, {})).status).toBe(400); // not closed
      const re = await h.post('tl1', `/plan-followups/${ids.p2}/reopen`, {});
      expect(re.body.case).toMatchObject({ state: 'pending', tries: 0, due: true });
      expect((await h.post('tl1', '/plan-followups/99999/reopen', {})).status).toBe(404);
    });

    it('looks a case up and flips it from the dashboard', async () => {
      const found = (await h.get('tl1', `/plan-cases?q=${encodeURIComponent('p3')}`)).body;
      expect(found.cases.map((c: any) => c.caseId)).toContain(ids.p3);
      expect((await h.get('tl2', `/plan-cases?q=${encodeURIComponent('p3')}`)).body.cases.map((c: any) => c.caseId)).toContain(ids.p3); // one group
      const r = await h.post('tl1', `/plan-cases/${ids.p3}/started`, { started: true });
      expect(r.body.case).toMatchObject({ planStarted: true });
      expect((await h.post('tl1', `/plan-cases/${ids.p3}/started`, { started: 1 })).status).toBe(400);
    });
  });

  describe('a week without a word, notes, and the table\'s corrections', () => {
    it('a case with no word for 7 days is stale for its rep; a note spends no try, moves no date and resets the clock', async () => {
      await mkCase('n1', 'rep3');
      await h.db.query('UPDATE fin_cases SET day = ? WHERE id = ?', [addDays(today, -10), ids.n1]);
      let stale = (await mget('rep3', '/my/plan-followups/stale')).body;
      expect(stale).toMatchObject({ afterDays: 7, cases: [{ caseId: ids.n1, daysSinceContact: 10, leadId: Number(ids.n1_lead.id) }] });
      expect((await h.get('admin_A', '/plan-cases?q=n1')).body.cases[0]).toMatchObject({ stale: true, reminded: false, remindedAt: null });
      expect((await m('rep1', '/my/plan-followups/reminded', { caseIds: [ids.n1] })).body).toMatchObject({ marked: 0 }); // not rep1's
      expect((await m('rep3', '/my/plan-followups/reminded', { caseIds: [ids.n1, 99999] })).body).toMatchObject({ marked: 1 });
      expect((await h.get('admin_A', '/plan-cases?q=n1')).body.cases[0]).toMatchObject({ stale: true, reminded: true });
      expect((await mget('rep1', '/my/plan-followups/stale')).body.cases.map((c: any) => c.caseId)).not.toContain(ids.n1);
      const before = (await mget('rep3', '/my/plan-followups?tab=pending')).body.cases.find((c: any) => c.caseId === ids.n1);
      expect(before).toMatchObject({ stale: true, daysSinceContact: 10 });

      expect((await m('rep3', `/my/plan-followups/${ids.n1}/note`, { note: '  ' })).status).toBe(400);
      expect((await m('rep1', `/my/plan-followups/${ids.n1}/note`, { note: 'ليست حالتي' })).status).toBe(403);
      const r = await m('rep3', `/my/plan-followups/${ids.n1}/note`, { note: 'قال يكلمنا بعد المرتب' });
      expect(r.status).toBe(200);
      expect(r.body.case).toMatchObject({ tries: 0, nextOn: before.nextOn, lastNote: 'قال يكلمنا بعد المرتب', daysSinceContact: 0, stale: false });
      expect((await mget('rep3', '/my/plan-followups/stale')).body.cases).toEqual([]);

      const row = (await h.get('admin_A', `/plan-cases?q=n1`)).body.cases.find((c: any) => c.caseId === ids.n1);
      expect(row.notes[0]).toMatchObject({ note: 'قال يكلمنا بعد المرتب', byName: 'rep3', outcomeLabel: null });
      expect(row.followups).toBe(0); // a note is not a follow-up ring
    });

    it('the dashboard corrects the visit day and the next ring, and writes notes too', async () => {
      expect((await h.patch('rep1', `/plan-followups/${ids.n1}`, { visitDay: today })).status).toBe(403);
      expect((await h.patch('admin_A', `/plan-followups/${ids.n1}`, { visitDay: addDays(today, 1) })).status).toBe(400);
      expect((await h.patch('admin_A', `/plan-followups/${ids.n1}`, { nextOn: addDays(today, -1) })).status).toBe(400);
      const r = await h.patch('admin_A', `/plan-followups/${ids.n1}`, { visitDay: addDays(today, -3), nextOn: addDays(today, 5) });
      expect(r.status).toBe(200);
      expect(r.body.case).toMatchObject({ visitDay: addDays(today, -3), nextOn: addDays(today, 5), due: false });
      const n = await h.post('admin_A', `/plan-followups/${ids.n1}/note`, { note: 'كلموه الصبح' });
      expect(n.body.case.notes.map((x: any) => x.note)).toEqual(['كلموه الصبح', 'قال يكلمنا بعد المرتب']);
      expect((await h.patch('admin_A', '/plan-followups/99999', { nextOn: today })).status).toBe(404);
    });

    it('what was written with a replaced try stays on the case, and the app reads every note', async () => {
      await mkCase('keep', 'free');
      const ring = (body: any) => m('free', `/my/plan-followups/${ids.keep}/outcome`, body);
      await ring({ outcome: 'undecided', note: 'سيعمل الأشعة' });
      await m('free', `/my/plan-followups/${ids.keep}/note`, { note: 'مسافر شهرًا' });
      const r = await ring({ outcome: 'will_start', note: 'رجع من السفر' });
      expect(r.status).toBe(200);
      expect(r.body.case).toMatchObject({ tries: 1, lastOutcomeLabel: 'سيبدأ', lastNote: 'رجع من السفر' });
      expect(r.body.case.notes).toEqual([
        { note: 'رجع من السفر', byName: 'free', day: today, outcomeLabel: 'سيبدأ' },
        { note: 'مسافر شهرًا', byName: 'free', day: today, outcomeLabel: null },
        { note: 'سيعمل الأشعة', byName: 'free', day: today, outcomeLabel: null },
      ]);
      // a correction with nothing written keeps them all; the same words sent again are not doubled
      expect((await ring({ outcome: 'no_answer' })).body.case.notes).toHaveLength(3);
      await ring({ outcome: 'undecided', note: 'سيتصل بنا' });
      const same = (await ring({ outcome: 'will_start', note: 'سيتصل بنا' })).body.case;
      expect(same.notes).toHaveLength(4);
      expect(same.tries).toBe(1);
    });
  });

  describe('the order of «لم يبدأ»', () => {
    it('runs by the visit, however old, not by the next ring: the app sorts the whole list', async () => {
      for (const [label, visit, next] of [['s_new', -2, -2], ['s_old', -200, -1], ['s_later', -120, 20], ['s_mid', -40, -40]] as const) {
        const id = await mkCase(label, 'rep2');
        await h.db.query('UPDATE fin_cases SET day = ?, followup_next_on = ? WHERE id = ?', [addDays(today, visit), addDays(today, next), id]);
      }
      const sorted = ['s_old', 's_later', 's_mid', 's_new'].map((l) => ids[l]);
      const own = (cases: any[]) => cases.map((c) => c.caseId).filter((id) => sorted.includes(id));
      const list = (await mget('rep2', '/my/plan-followups?tab=pending')).body.cases;
      expect(own(list)).toEqual(sorted);
      // «حان موعدها» is this list without the ones put off: every one whose day has come, the oldest visit first
      expect(own(list.filter((c: any) => c.due))).toEqual([ids.s_old, ids.s_mid, ids.s_new]);
      expect(own((await mget('rep2', '/my/plan-followups?q=s_')).body.cases)).toEqual([...sorted].reverse());
    });
  });

  describe('industries without the chase', () => {
    it('a kitchens company has it off: empty for the app, refused for the dashboard', async () => {
      const r = await mget('rep_K', '/my/plan-followups');
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ cases: [], counts: { pending: 0, due: 0, started: 0, closed: 0 }, maxTries: 4 });
      expect((await m('rep_K', '/my/plan-followups/1/outcome', { outcome: 'no_answer' })).status).toBe(403);
      expect((await h.get('admin_K', '/plan-followups')).status).toBe(403);
      expect((await mget('rep_K', '/my/followups/counts')).body).toMatchObject({ planFollowupsDue: 0, planFollowupsPending: 0 });
    });

    it('the owner can switch it on for their own company', async () => {
      await h.db.getRepository(Company).update({ id: ids.K }, { features: { plan_followup: true } } as any);
      expect((await h.get('admin_K', '/plan-followups')).status).toBe(200);
    });
  });
});
