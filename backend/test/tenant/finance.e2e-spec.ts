/** Phase 4a: the accounts - employees, the month's payroll, cases (synced from examined bookings or entered by hand), export. */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { cairoDay, cairoDateTime, cairoMonth } from '../../src/common/clock/cairo-clock';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { proratedSalary } from '../../src/features/finance/finance.logic';

describe('Finance: employees, payroll, cases', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const today = cairoDay();
  const month = cairoMonth();
  const put = (who: string, url: string, body: any) => h.http().put(`/api${url}`).set(h.as(who)).send(body);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Fin A');
    const B = await h.mkCompany('Fin B');
    await h.subscribe(A.id); await h.subscribe(B.id);
    ids.A = A.id;
    for (const r of ['owner', 'admin']) { ids[`${r}_A`] = (await h.mkUser(r, `${r}-a@f.test`, A.id, r)).id; h.tokenFor(`${r}_A`, ids[`${r}_A`]); }
    ids.owner_B = (await h.mkUser('owner', 'owner-b@f.test', B.id, 'owner')).id; h.tokenFor('owner_B', ids.owner_B);
    for (const [key, role] of [['tl', 'team_lead'], ['s1', 'sales'], ['s2', 'sales']] as const) {
      ids[key] = (await h.mkUser(key, `${key}@f.test`, A.id, role)).id;
      h.tokenFor(key, ids[key]);
    }
    ids.d1 = await fx.mkDoctor(A.id, 'د. مالي');
    ids.c1 = await fx.mkCampaign(A.id, ids.d1);
  });
  afterAll(async () => { await h.app?.close(); });

  describe('access', () => {
    it('only admins and owners; nothing leaks across companies', async () => {
      for (const who of ['s1', 'tl']) {
        expect((await h.get(who, '/finance/employees')).status).toBe(403);
        expect((await h.get(who, '/finance/payroll')).status).toBe(403);
        expect((await h.post(who, '/finance/employees', { name: 'x' })).status).toBe(403);
      }
      expect((await h.get('admin_A', '/finance/employees')).status).toBe(200);
      expect((await h.get('owner_B', '/finance/cases')).body.cases).toEqual([]);
    });
  });

  describe('settings', () => {
    it('defaults, then a change', async () => {
      expect((await h.get('admin_A', '/finance/settings')).body.settings).toEqual({ bonusPerCase: 100, badgeBonus: 0 });
      const r = await put('admin_A', '/finance/settings', { bonusPerCase: 120 });
      expect(r.status).toBe(200);
      expect(r.body.settings.bonusPerCase).toBe(120);
      expect((await put('admin_A', '/finance/settings', { bonusPerCase: 'abc' })).status).toBe(400);
      await put('admin_A', '/finance/settings', { bonusPerCase: 100 });
    });
  });

  describe('employees', () => {
    it('validates, creates, updates, and refuses a second row for one account', async () => {
      expect((await h.post('admin_A', '/finance/employees', {})).status).toBe(400);
      expect((await h.post('admin_A', '/finance/employees', { name: 'x', salary: 'abc' })).status).toBe(400);
      expect((await h.post('admin_A', '/finance/employees', { name: 'x', joinedOn: '2026/01/01' })).status).toBe(400);
      expect((await h.post('admin_A', '/finance/employees', { name: 'x', userId: ids.tl })).status).toBe(400); // not a sales account
      const r = await h.post('admin_A', '/finance/employees', { name: 'أحمد', salary: 3000, joinedOn: `${month}-01`, userId: ids.s1 });
      expect(r.status).toBe(201);
      ids.e1 = r.body.employee.id;
      expect(r.body.employee).toMatchObject({ name: 'أحمد', salary: 3000, status: 'active' });
      expect((await h.post('admin_A', '/finance/employees', { name: 'تاني', userId: ids.s1 })).status).toBe(400);
      const u = await h.patch('admin_A', `/finance/employees/${ids.e1}`, { salary: 3100 });
      expect(u.body.employee.salary).toBe(3100);
      await h.patch('admin_A', `/finance/employees/${ids.e1}`, { salary: 3000 });
      expect((await h.patch('admin_A', '/finance/employees/99999', { salary: 1 })).status).toBe(404);
      const list = (await h.get('admin_A', '/finance/employees')).body;
      expect(list.unlinkedUsers.map((x: any) => x.id)).toContain(ids.s2);
      expect(list.employees.find((e: any) => e.id === ids.e1)).toMatchObject({ bonus: 100, deletable: true, needsData: false });
    });

    it('deletes an employee without cases', async () => {
      const r = await h.post('admin_A', '/finance/employees', { name: 'مؤقت' });
      expect((await h.del('admin_A', `/finance/employees/${r.body.employee.id}`)).status).toBe(200);
    });
  });

  describe('cases by hand', () => {
    it('validates the entry', async () => {
      expect((await h.post('admin_A', '/finance/cases', { caseName: 'x' })).status).toBe(400); // no day
      expect((await h.post('admin_A', '/finance/cases', { day: today, caseName: 'x' })).status).toBe(400); // no clinic
      expect((await h.post('admin_A', '/finance/cases', { day: today, doctorId: 99999 })).status).toBe(400);
      expect((await h.post('admin_A', '/finance/cases', { day: today, doctorId: ids.d1, employeeId: 99999 })).status).toBe(400);
    });

    it('a started case earns its bonus in the payroll, prorated salary included', async () => {
      const r = await h.post('admin_A', '/finance/cases', { day: today, doctorId: ids.d1, caseName: 'مريض أول', phone: '01055550001', employeeId: ids.e1, planStarted: true });
      expect(r.status).toBe(201);
      ids.m1 = r.body.case.id;
      expect(r.body.case).toMatchObject({ planStarted: true, arrived: true, source: 'manual' });
      const p = (await h.get('admin_A', `/finance/payroll?month=${month}`)).body;
      const line = p.payroll.find((l: any) => l.employeeId === ids.e1);
      const pro = proratedSalary({ salary: 3000, joined_on: `${month}-01`, left_on: null }, month);
      expect(line).toMatchObject({ planStarted: 1, bonusRate: 100, caseBonus: 100, salaryDue: pro.salary, total: pro.salary + 100 });
      expect(p.totals).toMatchObject({ planStarted: 1, caseBonuses: 100 });
    });

    it("an employee's own rate beats the company's", async () => {
      await h.patch('admin_A', `/finance/employees/${ids.e1}`, { bonusPerCase: 150 });
      const line = (await h.get('admin_A', `/finance/payroll?month=${month}`)).body.payroll.find((l: any) => l.employeeId === ids.e1);
      expect(line).toMatchObject({ bonusRate: 150, caseBonus: 150 });
    });

    it('extra bonus and the paid marks', async () => {
      expect((await put('admin_A', '/finance/payroll', { month, employeeId: ids.e1, extraBonus: -5 })).status).toBe(400);
      expect((await put('admin_A', '/finance/payroll', { month: 'x', employeeId: ids.e1 })).status).toBe(400);
      expect((await put('admin_A', '/finance/payroll', { month, employeeId: 99999 })).status).toBe(400);
      const r = await put('admin_A', '/finance/payroll', { month, employeeId: ids.e1, extraBonus: 50, extraNote: 'تميز', salaryPaid: true });
      const line = r.body.payroll.find((l: any) => l.employeeId === ids.e1);
      expect(line).toMatchObject({ extraBonus: 50, extraNote: 'تميز', bonusTotal: 200 });
      expect(line.salaryPaidAt).toBeTruthy();
      expect(line.bonusPaidAt).toBeNull();
      expect(r.body.totals.paid).toBe(line.salaryDue);
      const undo = await put('admin_A', '/finance/payroll', { month, employeeId: ids.e1, salaryPaid: false });
      expect(undo.body.payroll.find((l: any) => l.employeeId === ids.e1).salaryPaidAt).toBeNull();
    });

    it("the case's own bonus mark needs a started case", async () => {
      const notStarted = await h.post('admin_A', '/finance/cases', { day: today, doctorId: ids.d1, caseName: 'مريض تاني', phone: '01055550002', employeeId: ids.e1 });
      ids.m2 = notStarted.body.case.id;
      expect((await h.patch('admin_A', `/finance/cases/${ids.m2}`, { bonusPaid: true })).status).toBe(400);
      const ok = await h.patch('admin_A', `/finance/cases/${ids.m1}`, { bonusPaid: true });
      expect(ok.body.case.bonusPaidAt).toBeTruthy();
      expect((await h.patch('admin_A', `/finance/cases/${ids.m1}`, { bonusPaid: false })).body.case.bonusPaidAt).toBeNull();
    });

    it('one person starts once: a second visit of the same name and number is refused', async () => {
      const dup = await h.post('admin_A', '/finance/cases', { day: today, doctorId: ids.d1, caseName: 'مريض أول', phone: '01055550001', employeeId: ids.e1, planStarted: true });
      expect(dup.status).toBe(400);
      const asNew = await h.post('admin_A', '/finance/cases', { day: today, doctorId: ids.d1, caseName: 'مريض أول', phone: '01055550001', employeeId: ids.e1 });
      expect(asNew.status).toBe(201);
      expect((await h.patch('admin_A', `/finance/cases/${asNew.body.case.id}`, { planStarted: true })).status).toBe(400);
      ids.m3 = asNew.body.case.id;
    });

    it('lists, filters and finds', async () => {
      const all = (await h.get('admin_A', '/finance/cases')).body.cases;
      expect(all.length).toBeGreaterThanOrEqual(3);
      const started = (await h.get('admin_A', '/finance/cases?plan=1')).body.cases;
      expect(started.every((c: any) => c.planStarted)).toBe(true);
      const found = (await h.get('admin_A', `/finance/cases?q=${encodeURIComponent('تاني')}`)).body.cases;
      expect(found.map((c: any) => c.id)).toContain(ids.m2);
      expect((await h.get('admin_A', `/finance/cases/${ids.m1}`)).body.case.id).toBe(ids.m1);
      expect((await h.get('admin_A', '/finance/cases/99999')).status).toBe(404);
      expect((await h.get('owner_B', `/finance/cases/${ids.m1}`)).status).toBe(404);
    });

    it('deletes a manual case; an employee with cases is not deletable', async () => {
      expect((await h.del('admin_A', `/finance/cases/${ids.m3}`)).status).toBe(200);
      expect((await h.del('admin_A', `/finance/employees/${ids.e1}`)).status).toBe(400);
    });
  });

  describe('sync from examined bookings', () => {
    it('an examined booking becomes a system case for its rep (employee made on the spot); a withdrawn exam drops out and comes back', async () => {
      const lead = await fx.mkLead(ids.A, ids.c1, 'مريضة مجدولة', { owner_user_id: ids.s2, status: 'booked' });
      const bk = await h.db.getRepository(Booking).save({
        company_id: ids.A, lead_id: lead.id, booked_by_user_id: ids.s2, reminder_owner_user_id: ids.s2,
        contacted_at: new Date(), scheduled_for: cairoDateTime(today, '10:00'), status: 'examined',
      } as any);
      ids.bk = bk.id;
      const s = (await h.post('admin_A', '/finance/sync', {})).body;
      expect(s.added).toBe(1);
      const sys = (await h.get('admin_A', '/finance/cases?plan=0')).body.cases.find((c: any) => c.bookingId === ids.bk);
      expect(sys).toMatchObject({ source: 'system', caseName: 'مريضة مجدولة', arrived: true, day: today });
      ids.sys = sys.id;
      const emps = (await h.get('admin_A', '/finance/employees')).body.employees;
      expect(emps.find((e: any) => e.userId === ids.s2)).toMatchObject({ name: expect.any(String), needsData: true });
      expect((await h.post('admin_A', '/finance/sync', {})).body.added).toBe(0); // once

      expect((await h.del('admin_A', `/finance/cases/${ids.sys}`)).status).toBe(400);

      await h.db.getRepository(Booking).update({ id: ids.bk }, { status: 'scheduled' } as any);
      await h.post('admin_A', '/finance/sync', {});
      const gone = (await h.get('admin_A', `/finance/cases/${ids.sys}`)).body.case;
      expect(gone.arrived).toBe(false);
      expect(gone.flags).toContain('attendance_cleared');

      await h.db.getRepository(Booking).update({ id: ids.bk }, { status: 'examined' } as any);
      await h.post('admin_A', '/finance/sync', {});
      expect((await h.get('admin_A', `/finance/cases/${ids.sys}`)).body.case).toMatchObject({ arrived: true, flags: null });
    });

    it('a started system case counts toward its rep', async () => {
      const r = await h.patch('admin_A', `/finance/cases/${ids.sys}`, { planStarted: true });
      expect(r.body.case.planStarted).toBe(true);
      const p = (await h.get('admin_A', `/finance/payroll?month=${month}`)).body;
      expect(p.totals.planStarted).toBe(2);
    });
  });

  describe('export', () => {
    it('payroll and cases come out as xlsx; a bad kind is refused', async () => {
      for (const kind of ['payroll', 'cases']) {
        const r = await h.get('admin_A', `/finance/export?kind=${kind}&month=${month}`);
        expect(r.status).toBe(200);
        expect(String(r.headers?.['content-type'] ?? '')).toContain('spreadsheetml');
      }
      expect((await h.get('admin_A', '/finance/export?kind=nope')).status).toBe(400);
      expect((await h.get('s1', '/finance/export?kind=payroll')).status).toBe(403);
    });
  });
});
