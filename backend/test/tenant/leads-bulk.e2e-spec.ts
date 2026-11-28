/**
 * The leads table's bulk actions (close, delete, assign — each with a dry run) and the Excel export, ported from
 * the original /admin/leads/bulk-* and /export: what is skipped and why, what moves with a lead, and isolation.
 */
import * as ExcelJS from 'exceljs';
import { bootstrap } from './harness';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { CallResult } from '../../src/domain/history/call-result.entity';
import { LeadHandover } from '../../src/domain/history/lead-handover.entity';
import { Reminder } from '../../src/domain/history/reminder.entity';

describe('Leads: bulk actions and export', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  const ids: Record<string, any> = {};
  let phone = 1000;
  const mk = async (name: string, campaign: number, owner?: string) =>
    (await h.post('owner_A', '/leads', { name, phone: `0100${String(++phone).padStart(7, '0')}`, campaign_id: campaign, owner_user_id: owner ?? null })).body.id as number;
  const statusOf = async (id: number) => (await h.db.getRepository(Lead).findOneByOrFail({ id })).status;

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    const A = await h.mkCompany('Bulk A');
    const B = await h.mkCompany('Bulk B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    Object.assign(ids, { A: A.id, B: B.id });
    for (const [co, t] of [[A.id, 'A'], [B.id, 'B']] as const) {
      for (const r of ['owner', 'team_lead', 'sales']) {
        ids[`${r}_${t}`] = (await h.mkUser(r, `${r}-${t}@bulk.test`, co, r)).id;
        h.tokenFor(`${r}_${t}`, ids[`${r}_${t}`]);
      }
    }
    ids.sales2_A = (await h.mkUser('Rep Two', 'sales2-a@bulk.test', A.id, 'sales')).id;
    ids.t1 = (await h.post('owner_A', '/teams', { name: 'T1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner_A', '/teams', { name: 'T2', code: 'B' })).body.id;
    ids.c1 = (await h.post('owner_A', `/doctors/${(await h.post('owner_A', '/doctors', { name: 'U1', team_id: ids.t1 })).body.id}/campaigns`, { name: 'C1' })).body.id;
    ids.c2 = (await h.post('owner_A', `/doctors/${(await h.post('owner_A', '/doctors', { name: 'U2', team_id: ids.t2 })).body.id}/campaigns`, { name: 'C2' })).body.id;
    for (const [k, team] of [['team_lead_A', ids.t1], ['sales_A', ids.t1], ['sales2_A', ids.t1]] as const) {
      await h.db.getRepository(CompanyMembership).update({ user_id: ids[k] }, { team_id: team });
    }
    const tb = (await h.post('owner_B', '/teams', { name: 'B', code: 'A' })).body.id;
    ids.cB = (await h.post('owner_B', `/doctors/${(await h.post('owner_B', '/doctors', { name: 'UB', team_id: tb })).body.id}/campaigns`, { name: 'CB' })).body.id;
    ids.foreign = (await h.post('owner_B', '/leads', { name: 'foreign', phone: '01099998888', campaign_id: ids.cB })).body.id;
  });
  afterAll(async () => { await h.app?.close(); });

  it('close: a dry run only counts; the real run closes as unreachable, notes it, and leaves booked and foreign leads', async () => {
    const free = await mk('free', ids.c1);
    const booked = await mk('booked', ids.c1, ids.sales_A);
    const done = await mk('done', ids.c1);
    await h.db.getRepository(Lead).update({ id: done }, { status: 'unreachable' });
    const now = new Date();
    await h.db.getRepository(Booking).save({ company_id: ids.A, lead_id: booked, booked_by_user_id: ids.sales_A, reminder_owner_user_id: ids.sales_A, contacted_at: now, scheduled_for: new Date(now.getTime() + 864e5), status: 'scheduled' } as any);
    const sel = [free, booked, done, ids.foreign];

    const dry = await h.post('owner_A', '/leads/bulk-close', { ids: sel, dry_run: true });
    expect(dry.status).toBe(200);
    expect(dry.body).toEqual({ dry_run: true, affected: 1, skipped_booked: 1, skipped: 2 });
    expect(await statusOf(free)).toBe('new');

    expect((await h.post('owner_A', '/leads/bulk-close', { ids: sel })).body).toMatchObject({ affected: 1, skipped_booked: 1, skipped: 2 });
    expect(await statusOf(free)).toBe('unreachable');
    expect(await statusOf(booked)).toBe('new');
    expect(await h.db.getRepository(CallResult).findOneByOrFail({ lead_id: free })).toMatchObject({ outcome: 'unreachable', kind: 'manual', user_id: ids.owner_A });
    expect((await h.db.getRepository(Lead).findOneByOrFail({ id: ids.foreign })).status).toBe('new');
  });

  it('delete: never removes a lead; the selection moves to the archived ones with its history, a standing booking holds one back', async () => {
    const fresh = await mk('fresh', ids.c1);
    const worked = await mk('worked', ids.c1, ids.sales_A);
    await h.db.getRepository(Reminder).save({ company_id: ids.A, lead_id: worked, user_id: ids.sales_A, remind_at: new Date(), reason: 'x' } as any);
    const booked = await mk('booked', ids.c1, ids.sales_A);
    const now = new Date();
    await h.db.getRepository(Booking).save({ company_id: ids.A, lead_id: booked, booked_by_user_id: ids.sales_A, reminder_owner_user_id: ids.sales_A, contacted_at: now, scheduled_for: new Date(now.getTime() + 864e5), status: 'scheduled' } as any);
    const dry = (await h.post('owner_A', '/leads/bulk-delete', { ids: [fresh, worked, booked, ids.foreign], dry_run: true })).body;
    expect(dry).toMatchObject({ dry_run: true, affected: 2, skipped_worked: [booked], skipped: 2 });
    expect(await statusOf(fresh)).toBe('new');
    const real = (await h.post('owner_A', '/leads/bulk-delete', { ids: [fresh, worked, booked, ids.foreign] })).body;
    expect(real).toMatchObject({ affected: 2, skipped_worked: [booked] });
    for (const id of [fresh, worked]) {
      expect(await h.db.getRepository(Lead).findOneByOrFail({ id })).toMatchObject({ status: 'archived', archived_by: ids.owner_A });
    }
    expect(await h.db.getRepository(Reminder).count({ where: { lead_id: worked } })).toBe(1); // the history stays
    expect(await statusOf(booked)).toBe('new');
    expect((await h.db.getRepository(Lead).findOneByOrFail({ id: ids.foreign })).status).toBe('new');
  });

  it('assign: moves the selection to one rep with its follow-ups and reminder calls, never across teams', async () => {
    const a = await mk('a', ids.c1, ids.sales_A);
    const b = await mk('b', ids.c1);
    const other = await mk('other team', ids.c2);
    const now = new Date();
    await h.db.getRepository(Reminder).save({ company_id: ids.A, lead_id: a, user_id: ids.sales_A, remind_at: now, reason: 'y' } as any);
    await h.db.getRepository(Booking).save({ company_id: ids.A, lead_id: a, booked_by_user_id: ids.sales_A, reminder_owner_user_id: ids.sales_A, contacted_at: now, scheduled_for: new Date(now.getTime() + 864e5), status: 'scheduled' } as any);

    const dry = (await h.post('owner_A', '/leads/bulk-assign', { ids: [a, b, other], user_id: ids.sales2_A, dry_run: true })).body;
    expect(dry).toEqual({ dry_run: true, affected: 2, skipped: 1, rep_name: 'Rep Two' });
    expect((await h.db.getRepository(Lead).findOneByOrFail({ id: a })).owner_user_id).toBe(ids.sales_A);

    expect((await h.post('owner_A', '/leads/bulk-assign', { ids: [a, b, other], user_id: ids.sales2_A })).body).toMatchObject({ affected: 2, skipped: 1 });
    for (const id of [a, b]) expect((await h.db.getRepository(Lead).findOneByOrFail({ id })).owner_user_id).toBe(ids.sales2_A);
    expect((await h.db.getRepository(Lead).findOneByOrFail({ id: other })).owner_user_id).toBeNull();
    expect((await h.db.getRepository(Reminder).findOneByOrFail({ lead_id: a })).user_id).toBe(ids.sales2_A);
    expect((await h.db.getRepository(Booking).findOneByOrFail({ lead_id: a })).reminder_owner_user_id).toBe(ids.sales2_A);
    expect(await h.db.getRepository(LeadHandover).count({ where: { lead_id: a } })).toBe(1);
    expect((await h.post('owner_A', '/leads/bulk-assign', { ids: [a], user_id: ids.sales_B })).body.code).toBe('OWNER_NOT_FOUND');
  });

  it('only leads.manage may act; a team lead acts only inside their team; input is bounded', async () => {
    const x = await mk('x', ids.c1);
    const y = await mk('y', ids.c2);
    expect((await h.post('sales_A', '/leads/bulk-close', { ids: [x] })).status).toBe(403);
    expect((await h.post('team_lead_A', '/leads/bulk-close', { ids: [x, y], dry_run: true })).body).toMatchObject({ affected: 1, skipped: 1 });
    expect((await h.post('owner_A', '/leads/bulk-close', { ids: [] })).status).toBe(400);
    expect((await h.post('owner_A', '/leads/bulk-close', { ids: Array.from({ length: 501 }, (_, i) => i + 1) })).status).toBe(400);
    expect((await h.post('owner_A', '/leads/bulk-close', { ids: ['1'] })).status).toBe(400);
  });

  it('export: the filtered list as a right-to-left .xlsx with Arabic headers, in Cairo time; only the caller\'s leads', async () => {
    const res = await h.http().get('/api/leads/export?status=unreachable').set(h.as('owner_A')).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="leads-\d{4}-\d{2}-\d{2}\.xlsx"/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const ws = wb.worksheets[0];
    expect(ws.views[0]).toMatchObject({ rightToLeft: true });
    expect(ws.getRow(1).values).toEqual(expect.arrayContaining(['الاسم', 'رقم الهاتف', 'الحالة', 'تاريخ الإضافة']));
    const names = ws.getColumn(1).values.slice(2);
    expect(names.sort()).toEqual(['done', 'free']);
    expect(ws.getRow(2).getCell(7).value).toBe('مقفول - مبيردش');
    expect(String(ws.getRow(2).getCell(11).value)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    // another company exports its own leads only
    const other = await h.http().get('/api/leads/export').set(h.as('owner_B')).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(other.body);
    expect(wb2.worksheets[0].getColumn(1).values.slice(2)).toEqual(['foreign']);
  });
});
