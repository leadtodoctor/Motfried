/**
 * The lead worksheet (the original's /admin/worksheet and its export), on the rebuilt schema: every column
 * derived from the lead, its 'lead' calls and its bookings; the leads list's filters and team scope; isolation;
 * and the .xlsx in the company's words. The column rules themselves are unit-tested in worksheet.spec.ts.
 */
import * as ExcelJS from 'exceljs';
import { bootstrap } from './harness';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { CallResult } from '../../src/domain/history/call-result.entity';

describe('Worksheet', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  const ids: Record<string, any> = {};
  const rowOf = (rows: any[], id: number) => rows.find((r) => r.leadId === id);
  const xlsx = async (who: string, query = '') => {
    const res = await h.http().get(`/api/worksheet/export${query}`).set(h.as(who)).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    return res;
  };

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    const A = await h.mkCompany('Sheet A');
    const B = await h.mkCompany('Sheet B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    Object.assign(ids, { A: A.id, B: B.id });
    for (const [co, t] of [[A.id, 'A'], [B.id, 'B']] as const) {
      for (const r of ['owner', 'team_lead', 'sales']) {
        ids[`${r}_${t}`] = (await h.mkUser(r === 'sales' ? 'Rep One' : r, `${r}-${t}@sheet.test`, co, r)).id;
        h.tokenFor(`${r}_${t}`, ids[`${r}_${t}`]);
      }
    }
    ids.t1 = (await h.post('owner_A', '/teams', { name: 'T1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner_A', '/teams', { name: 'T2', code: 'B' })).body.id;
    ids.d1 = (await h.post('owner_A', '/doctors', { name: 'د. سارة', team_id: ids.t1 })).body.id;
    ids.c1 = (await h.post('owner_A', `/doctors/${ids.d1}/campaigns`, { name: 'فيسبوك' })).body.id;
    ids.c2 = (await h.post('owner_A', `/doctors/${(await h.post('owner_A', '/doctors', { name: 'U2', team_id: ids.t2 })).body.id}/campaigns`, { name: 'C2' })).body.id;
    for (const k of ['team_lead_A', 'sales_A']) await h.db.getRepository(CompanyMembership).update({ user_id: ids[k] }, { team_id: ids.t1 });

    ids.fresh = (await h.post('owner_A', '/leads', { name: 'جديد', phone: '01011110001', campaign_id: ids.c1 })).body.id;
    ids.booked = (await h.post('owner_A', '/leads', { name: 'محجوز', phone: '01011110002', campaign_id: ids.c1, owner_user_id: ids.sales_A, notes: 'عايز الصبح' })).body.id;
    ids.other = (await h.post('owner_A', '/leads', { name: 'فريق تاني', phone: '01011110003', campaign_id: ids.c2 })).body.id;
    const tb = (await h.post('owner_B', '/teams', { name: 'B', code: 'A' })).body.id;
    const cB = (await h.post('owner_B', `/doctors/${(await h.post('owner_B', '/doctors', { name: 'UB', team_id: tb })).body.id}/campaigns`, { name: 'CB' })).body.id;
    ids.foreign = (await h.post('owner_B', '/leads', { name: 'foreign', phone: '01099998888', campaign_id: cB })).body.id;

    const results = h.db.getRepository(CallResult);
    const t0 = new Date(Date.now() - 2 * 864e5);
    await results.save([
      results.create({ company_id: ids.A, lead_id: ids.booked, user_id: ids.sales_A, outcome: 'no_answer', kind: 'lead', direction: 'outbound', duration_seconds: 0, created_at: t0 }),
      results.create({ company_id: ids.A, lead_id: ids.booked, user_id: ids.sales_A, outcome: 'booked', kind: 'lead', direction: 'outbound', duration_seconds: 125, created_at: new Date(t0.getTime() + 3600e3) }),
      // a manual outcome is not a call attempt
      results.create({ company_id: ids.A, lead_id: ids.booked, user_id: ids.owner_A, outcome: 'interested', kind: 'manual' }),
    ]);
    await h.db.getRepository(Lead).update({ id: ids.booked }, { status: 'booked', claimed_at: new Date(t0.getTime() - 60e3), first_claimed_at: new Date(t0.getTime() - 60e3) });
    await h.db.getRepository(Booking).save({
      company_id: ids.A, lead_id: ids.booked, booked_by_user_id: ids.sales_A, reminder_owner_user_id: ids.sales_A, contacted_at: new Date(),
      scheduled_for: new Date('2030-01-05T14:30:00Z'), status: 'scheduled', case_name: 'ابنها', notes: 'أول زيارة',
    } as any);
  });
  afterAll(async () => { await h.app?.close(); });

  it('derives every column from the records', async () => {
    const res = await h.get('owner_A', '/worksheet');
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(3);
    expect(rowOf(res.body.rows, ids.fresh)).toMatchObject({ called: 'لا', statusKey: 'needs_call', status: 'يحتاج اتصالًا', source: 'فيسبوك', doctor: 'د. سارة', rep: '' });
    const b = rowOf(res.body.rows, ids.booked);
    expect(b).toMatchObject({
      name: 'محجوز', called: 'نعم', answered: 'نعم', booked: 'نعم', statusKey: 'booked', status: 'حجز موعد',
      appointmentDate: '2030-01-05', appointmentTime: '4:30 م', caseName: 'ابنها', bookingNotes: 'أول زيارة', notes: 'عايز الصبح',
      lastCallDirection: 'صادرة', lastCallDuration: '2د 5ث', calledBy: 'Rep One', rep: 'Rep One', interest: 'مهتم',
    });
    expect(b.attempts.filter(Boolean)).toHaveLength(2);
    expect(rowOf(res.body.rows, ids.foreign)).toBeUndefined();
  });

  it('follows the leads list filters; a team lead sees the whole company', async () => {
    expect((await h.get('owner_A', `/worksheet?campaign_id=${ids.c2}`)).body.rows.map((r: any) => r.leadId)).toEqual([ids.other]);
    expect((await h.get('owner_A', `/worksheet?q=${encodeURIComponent('محجوز')}`)).body.rows.map((r: any) => r.leadId)).toEqual([ids.booked]);
    const tl = (await h.get('team_lead_A', '/worksheet')).body.rows.map((r: any) => r.leadId).sort();
    expect(tl).toEqual([ids.fresh, ids.booked, ids.other].sort());
    expect((await h.get('owner_B', '/worksheet')).body.rows.map((r: any) => r.leadId)).toEqual([ids.foreign]);
  });

  it('searches the notes and the status column too', async () => {
    const ids_ = async (q: string) => (await h.get('owner_A', `/worksheet?q=${encodeURIComponent(q)}`)).body.rows.map((r: any) => r.leadId);
    expect(await ids_('عايز الصبح')).toEqual([ids.booked]);
    expect(await ids_('أول زيارة')).toEqual([ids.booked]);
    expect(await ids_('حجز موعد')).toEqual([ids.booked]);
    expect(await ids_('يحتاج اتصال')).toContain(ids.fresh);
    expect(await ids_('يحتاج اتصال')).not.toContain(ids.booked);
  });

  it('pages a big sheet by page and limit instead of refusing it', async () => {
    const all = [ids.fresh, ids.booked, ids.other].sort((a, b) => a - b);
    const p1 = (await h.get('owner_A', '/worksheet?limit=2')).body;
    expect(p1).toMatchObject({ total: 3, page: 1, pages: 2, limit: 2, count: 2 });
    const p2 = (await h.get('owner_A', '/worksheet?limit=2&page=2')).body;
    expect(p2).toMatchObject({ total: 3, page: 2, pages: 2, count: 1 });
    expect([...p1.rows, ...p2.rows].map((r: any) => r.leadId)).toEqual(all);
    expect((await h.get('owner_A', '/worksheet?limit=10001')).status).toBe(400);
  });

  it('exports the sheet as a right-to-left .xlsx with the original 29 columns', async () => {
    const res = await xlsx('owner_A', `?campaign_id=${ids.c1}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="worksheet-\d{4}-\d{2}-\d{2}\.xlsx"/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const ws = wb.worksheets[0];
    expect(ws.views[0]).toMatchObject({ rightToLeft: true });
    const header = (ws.getRow(1).values as any[]).slice(1);
    expect(header).toHaveLength(29);
    expect(header[0]).toBe('#');
    expect(header).toEqual(expect.arrayContaining(['حجز موعد؟', 'الدكتور', 'الحالة']));
    expect(ws.rowCount).toBe(3);
    const statusCol = header.indexOf('الحالة') + 1;
    expect([ws.getRow(2).getCell(statusCol).value, ws.getRow(3).getCell(statusCol).value].sort()).toEqual(['حجز موعد', 'يحتاج اتصالًا'].sort());
  });

  it('uses the company\'s own words', async () => {
    await h.db.getRepository(Company).update({ id: ids.A }, { industry: 'kitchens' } as any);
    try {
      expect(rowOf((await h.get('owner_A', '/worksheet')).body.rows, ids.booked).status).toBe('لديه معاينة');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await xlsx('owner_A')).body);
      expect(wb.worksheets[0].getRow(1).values).toEqual(expect.arrayContaining(['معاينة؟', 'الفرع']));
    } finally {
      await h.db.getRepository(Company).update({ id: ids.A }, { industry: 'clinic' } as any);
    }
  });

  it('needs the dashboard (a rep has their own list on the phone)', async () => {
    expect((await h.get('sales_A', '/worksheet')).status).toBe(403);
    expect((await xlsx('sales_A')).status).toBe(403);
    expect((await h.http().get('/api/worksheet')).status).toBe(401);
  });
});
