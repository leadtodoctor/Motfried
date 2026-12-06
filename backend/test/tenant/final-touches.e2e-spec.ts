/** Phase 4f: started plans in the overview, the plan chase in a lead's story, and finance speaking the company's own words. */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { cairoDateTime, cairoDay } from '../../src/common/clock/cairo-clock';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { FinCase, FinCaseFollowup } from '../../src/domain/finance/finance.entities';

describe('Final touches', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const today = cairoDay();

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Touch A'); const K = await h.mkCompany('Touch Kitchens');
    await h.subscribe(A.id); await h.subscribe(K.id);
    ids.A = A.id; ids.K = K.id;
    await h.db.getRepository(Company).update({ id: K.id }, { industry: 'kitchens' } as any);
    ids.admin = (await h.mkUser('admin', 'admin@t.test', A.id, 'admin')).id; h.tokenFor('admin', ids.admin);
    ids.owner = (await h.mkUser('owner', 'owner@t.test', A.id, 'owner')).id; h.tokenFor('owner', ids.owner);
    ids.adminK = (await h.mkUser('adminK', 'admin-k@t.test', K.id, 'admin')).id; h.tokenFor('adminK', ids.adminK);
    ids.t1 = (await h.post('owner', '/teams', { name: 'فريق 1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner', '/teams', { name: 'فريق 2', code: 'B' })).body.id;
    ids.tl1 = (await h.mkUser('tl1', 'tl1@t.test', A.id, 'team_lead')).id;
    await h.db.getRepository(CompanyMembership).update({ company_id: A.id, user_id: ids.tl1 }, { team_id: ids.t1 });
    h.tokenFor('tl1', ids.tl1);
    ids.d1 = await fx.mkDoctor(A.id, 'د. أول', { team_id: ids.t1 });
    ids.d2 = await fx.mkDoctor(A.id, 'د. تاني', { team_id: ids.t2 });
    ids.camp = await fx.mkCampaign(A.id, ids.d1);
  });
  afterAll(async () => { await h.app?.close(); });

  describe('plans started, in the overview', () => {
    it('counts the accounts\' started plans in the period, by unit, for the whole company', async () => {
      const mk = (doctor: number, name: string, extra: any = {}) => h.db.getRepository(FinCase).save({
        company_id: ids.A, doctor_id: doctor, day: today, case_name: name, arrived: true, plan_started: true, plan_started_on: today, source: 'manual', employee_name: 'سالي', ...extra } as any);
      await mk(ids.d1, 'a'); await mk(ids.d1, 'b'); await mk(ids.d2, 'c');
      await mk(ids.d1, 'not-started', { plan_started: false, plan_started_on: null });
      await mk(ids.d1, 'not-arrived', { arrived: false });
      const all = (await h.get('admin', '/overview/day')).body.activity;
      expect(all.planStarted).toBe(3);
      expect(all.detail.started.map((r: any) => [r.doctorName, r.n]).sort()).toEqual([['د. أول', 2], ['د. تاني', 1]]);
      expect(all.detail.started[0].repName).toBe('سالي');
      expect((await h.get('tl1', '/overview/day')).body.activity.planStarted).toBe(3); // teams are gone: a team lead sees every unit
      expect((await h.get('admin', `/overview/day?doctorId=${ids.d2}`)).body.activity.planStarted).toBe(1);
      const none = (await h.get('admin', '/overview/day?fromDate=2020-01-01&toDate=2020-01-31')).body.activity;
      expect(none.planStarted).toBe(0);
    });
  });

  describe('a lead\'s story', () => {
    it('carries the plan chase on its examined visit', async () => {
      const lead = await fx.mkLead(ids.A, ids.camp, 'قصة', { status: 'examined' });
      const bk = await h.db.getRepository(Booking).save({
        company_id: ids.A, lead_id: lead.id, booked_by_user_id: ids.admin, reminder_owner_user_id: ids.admin, contacted_at: new Date(),
        scheduled_for: cairoDateTime(today, '10:00'), status: 'examined' } as any);
      const c = await h.db.getRepository(FinCase).save({ company_id: ids.A, doctor_id: ids.d1, booking_id: bk.id, day: today, case_name: 'قصة', arrived: true, source: 'system' } as any);
      await h.db.getRepository(FinCaseFollowup).save({ company_id: ids.A, case_id: c.id, user_id: ids.admin, outcome: 'undecided', note: 'لسه بيفكر' } as any);
      const r = await h.get('admin', `/leads/${lead.id}/activity`);
      expect(r.status).toBe(200);
      const ev = r.body.find((e: any) => e.kind === 'plan_followup');
      expect(ev).toMatchObject({ outcome: 'undecided', note: 'لسه بيفكر', by: 'admin' });
      expect(ev.label).toBeTruthy();
      expect(r.body.some((e: any) => e.kind === 'created')).toBe(true);
    });
  });

  describe('finance in the company\'s own words', () => {
    it('names the unit and the plan the way the company does', async () => {
      const bad = await h.post('adminK', '/finance/cases', { day: today, doctorId: 999999, caseName: 'x', planStarted: false });
      expect(bad.status).toBe(400);
      expect(bad.body.message).toBe('فرع غير موجود');
      const none = await h.post('adminK', '/finance/cases', { day: today, caseName: 'x' });
      expect(none.body.message).toBe('اختار فرع');
      const date = await h.post('adminK', '/finance/cases', { day: today, clinicName: 'ف', caseName: 'x', planStarted: true, planStartedOn: 'nope' });
      expect(date.body.message).toBe('تاريخ بداية متابعة التعاقد غلط');
      const clinic = await h.post('admin', '/finance/cases', { day: today, doctorId: 999999, caseName: 'x' });
      expect(clinic.body.message).toBe('دكتور غير موجود');
    });

    it('labels the flags and the export columns with them too', async () => {
      expect((await h.get('adminK', '/finance/cases')).body.flagLabels).toMatchObject({ unknown_clinic: 'فرع غير مسجّل في النظام', attendance_cleared: 'أُلغي المعاينة' });
      expect((await h.get('admin', '/finance/cases')).body.flagLabels).toMatchObject({ unknown_clinic: 'دكتور غير مسجّل في النظام', attendance_cleared: 'أُلغي الكشف' });
      expect((await h.get('adminK', '/finance/settings')).body.flagLabels.unknown_clinic).toBe('فرع غير مسجّل في النظام');
      expect((await h.post('adminK', '/finance/cases', { day: today, clinicName: 'فرع الهرم', caseName: 'عميل' })).status).toBe(201);
      const month = today.slice(0, 7);
      const res = await h.http().get(`/api/finance/export?kind=cases&month=${month}`).set(h.as('adminK')).buffer().parse((r: any, cb: any) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
      expect(res.status).toBe(200);
      const ExcelJS = await import('exceljs');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as any);
      const header = (wb.worksheets[0].getRow(1).values as any[]).filter(Boolean);
      expect(header).toEqual(expect.arrayContaining(['تاريخ المعاينة', 'فرع', 'بدأت متابعة التعاقد؟']));
      expect(header).not.toContain('العيادة');
    });
  });
});
