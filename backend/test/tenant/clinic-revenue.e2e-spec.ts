/** حسابات العيادات (clinic revenue), رقابة الفريق (team watch) and «آخر ظهور» (last seen). */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { cairoDay } from '../../src/common/clock/cairo-clock';
import { dueOnIn, plusDays, shiftMonth } from '../../src/features/finance/clinic-revenue.logic';

describe('Clinic revenue, team watch, last seen', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const today = cairoDay();
  const month = today.slice(0, 7);
  const put = (who: string, url: string, body: any) => h.http().put(`/api${url}`).set(h.as(who)).send(body);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Rev A');
    const B = await h.mkCompany('Rev B');
    await h.subscribe(A.id); await h.subscribe(B.id);
    ids.A = A.id;
    ids.owner_A = (await h.mkUser('owner', 'owner-a@rev.test', A.id, 'owner')).id; h.tokenFor('owner_A', ids.owner_A);
    ids.owner_B = (await h.mkUser('owner', 'owner-b@rev.test', B.id, 'owner')).id; h.tokenFor('owner_B', ids.owner_B);
    ids.tl = (await h.mkUser('tl', 'tl@rev.test', A.id, 'team_lead')).id; h.tokenFor('tl', ids.tl);
    ids.s1 = (await h.mkUser('s1', 's1@rev.test', A.id, 'sales')).id; h.tokenFor('s1', ids.s1);
    ids.d1 = await fx.mkDoctor(A.id, 'د. التحصيل');
    ids.dB = await fx.mkDoctor(B.id, 'د. شركة أخرى');
  });
  afterAll(async () => { await h.app?.close(); });

  describe('clinic revenue', () => {
    it('finance permission only, and nothing crosses companies', async () => {
      expect((await h.get('s1', '/clinic-revenue')).status).toBe(403);
      expect((await h.get('tl', '/clinic-revenue')).status).toBe(403);
      expect((await put('owner_A', `/clinic-revenue/terms/${ids.dB}`, { retainer: 1, caseBonus: 1, billingDay: 1 })).status).toBe(404);
    });

    it('validates the terms, then bills the retainer plus the started plans of the period', async () => {
      expect((await put('owner_A', `/clinic-revenue/terms/${ids.d1}`, { retainer: 'x', caseBonus: 500, billingDay: 10 })).status).toBe(400);
      expect((await put('owner_A', `/clinic-revenue/terms/${ids.d1}`, { retainer: 5000, caseBonus: 500, billingDay: 40 })).status).toBe(400);
      const billingDay = Number(today.slice(8, 10)); // due today: the period is last month's same day up to yesterday
      expect((await put('owner_A', `/clinic-revenue/terms/${ids.d1}`, { retainer: 5000, caseBonus: 500, billingDay, joinedOn: '2025-01-01' })).status).toBe(200);
      const dueOn = dueOnIn(month, billingDay);
      const from = dueOnIn(shiftMonth(month, -1), billingDay);
      const inside = plusDays(dueOn, -1) >= from ? plusDays(dueOn, -1) : from;
      for (const started of [inside, inside, dueOn /* next period */]) {
        await h.db.query("INSERT INTO fin_cases (company_id, day, doctor_id, case_name, arrived, plan_started, plan_started_on) VALUES (?, ?, ?, 'حالة', 1, 1, ?)", [ids.A, started, ids.d1, started]);
      }
      const r = await h.get('owner_A', `/clinic-revenue?month=${month}`);
      expect(r.status).toBe(200);
      const line = r.body.lines.find((l: any) => l.doctorId === ids.d1);
      expect(line).toMatchObject({ dueOn, retainer: 5000, casesCount: 2, bonus: 1000, total: 6000, state: dueOn <= today ? 'due' : 'open' });
      expect(line.cases).toHaveLength(2);
      expect(r.body.totals.expected).toBe(6000);
      expect(r.body.terms).toHaveLength(1);
      expect(r.body.history).toHaveLength(6);
      expect((await h.get('owner_B', '/clinic-revenue')).body.terms).toEqual([]);
    });

    it('marks a due date collected with the amount received, and takes the mark off', async () => {
      const billingDay = Number(today.slice(8, 10));
      const dueOn = dueOnIn(month, billingDay);
      expect((await put('owner_A', '/clinic-revenue/collect', { doctorId: ids.d1, dueOn: plusDays(dueOn, 1), collected: true, amount: 1 })).status).toBe(400);
      expect((await put('owner_A', '/clinic-revenue/collect', { doctorId: ids.d1, dueOn, collected: true, amount: 5500, note: 'تحويل' })).status).toBe(200);
      let line = (await h.get('owner_A', `/clinic-revenue?month=${month}`)).body.lines[0];
      expect(line).toMatchObject({ state: 'collected', collectedAmount: 5500, note: 'تحويل' });
      expect((await h.del('owner_A', `/clinic-revenue/terms/${ids.d1}`)).status).toBe(400); // has collections: stop it instead
      expect((await put('owner_A', '/clinic-revenue/collect', { doctorId: ids.d1, dueOn, collected: false })).status).toBe(200);
      line = (await h.get('owner_A', `/clinic-revenue?month=${month}`)).body.lines[0];
      expect(line.state).not.toBe('collected');
    });
  });

  describe('team watch', () => {
    it('answers for a manager with the speed, the tally and the warnings; not for a Setter', async () => {
      expect((await h.get('s1', '/team-watch')).status).toBe(403);
      const r = await h.get('owner_A', `/team-watch?from=${plusDays(today, -60)}&to=${today}`);
      expect(r.status).toBe(200);
      expect(r.body.to).toBe(today);
      expect(r.body.from).toBe(plusDays(today, -30)); // at most 31 days
      expect(r.body.days).toHaveLength(31);
      expect(Object.keys(r.body.types)).toContain('pickup_unclaimed');
      expect(Array.isArray(r.body.warnings)).toBe(true);
    });
  });

  describe('last seen', () => {
    it('a signed-in request stamps the membership, with the channel', async () => {
      await h.get('s1', '/auth/me');
      await new Promise((r) => setTimeout(r, 300));
      const [m] = await h.db.query('SELECT last_seen_at AS at, last_seen_via AS via FROM company_memberships WHERE user_id = ?', [ids.s1]);
      expect(m.at).not.toBeNull();
      expect(m.via).toBe('app');
      const list = await h.get('owner_A', '/company-memberships');
      expect(list.body.find((x: any) => x.user_id === ids.s1).last_seen_at).toBeTruthy();
    });
  });
});
