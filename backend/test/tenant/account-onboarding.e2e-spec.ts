/** Phase 4e: stopping an account without losing its work, the follow-ups header counts, the set-up checklist, and finding a lead by its case name. */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { addDays, cairoDateTime, cairoDay } from '../../src/common/clock/cairo-clock';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { Reminder } from '../../src/domain/history/reminder.entity';
import { DoctorSheet } from '../../src/domain/core/doctor-sheet.entity';

describe('Account exit, follow-up counts, onboarding', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const today = cairoDay();
  const tomorrow = new Date(Date.now() + 864e5);

  const mkBooking = (lead: any, rep: string, extra: any = {}) => h.db.getRepository(Booking).save({
    company_id: ids.A, lead_id: lead.id, booked_by_user_id: ids[rep], reminder_owner_user_id: ids[rep], contacted_at: new Date(),
    scheduled_for: cairoDateTime(addDays(today, 3), '10:00'), status: 'scheduled', ...extra,
  } as any);
  const mkReminder = (lead: any, rep: string, at: Date) => h.db.getRepository(Reminder).save({ company_id: ids.A, lead_id: lead.id, user_id: ids[rep], remind_at: at } as any);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Exit A'); const K = await h.mkCompany('Exit Kitchens');
    await h.subscribe(A.id); await h.subscribe(K.id);
    ids.A = A.id; ids.K = K.id;
    await h.db.getRepository(Company).update({ id: K.id }, { industry: 'kitchens' } as any);
    ids.owner = (await h.mkUser('owner', 'owner@e.test', A.id, 'owner')).id; h.tokenFor('owner', ids.owner);
    ids.admin = (await h.mkUser('admin', 'admin@e.test', A.id, 'admin')).id; h.tokenFor('admin', ids.admin);
    ids.adminK = (await h.mkUser('adminK', 'admin-k@e.test', K.id, 'admin')).id; h.tokenFor('adminK', ids.adminK);
    ids.t1 = (await h.post('owner', '/teams', { name: 'فريق 1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner', '/teams', { name: 'فريق 2', code: 'B' })).body.id;
    for (const [key, role, team] of [['tl1', 'team_lead', 1], ['tl2', 'team_lead', 2], ['rep1', 'sales', 1], ['rep2', 'sales', 1], ['rep3', 'sales', 2]] as const) {
      ids[key] = (await h.mkUser(key, `${key}@e.test`, A.id, role)).id;
      await h.db.getRepository(CompanyMembership).update({ company_id: A.id, user_id: ids[key] }, { team_id: team === 1 ? ids.t1 : ids.t2 });
      h.tokenFor(key, ids[key]);
    }
    ids.d1 = await fx.mkDoctor(A.id, 'د. التجهيز', { team_id: ids.t1 });
    ids.camp = await fx.mkCampaign(A.id, ids.d1);
    ids.d2 = await fx.mkDoctor(A.id, 'د. فريق تاني', { team_id: ids.t2 });
    ids.camp2 = await fx.mkCampaign(A.id, ids.d2);
    ids.dK = await fx.mkDoctor(K.id, 'مشروع المطابخ');
  });
  afterAll(async () => { await h.app?.close(); });

  describe('the follow-ups header counts', () => {
    it('counts per rep, inside the caller\'s reach', async () => {
      const l1 = await fx.mkLead(ids.A, ids.camp, 'f1', { owner_user_id: ids.rep2, status: 'new', claimed_at: new Date(Date.now() - 2 * 864e5) });
      const l2 = await fx.mkLead(ids.A, ids.camp, 'f2', { owner_user_id: ids.rep2, status: 'interested' });
      await mkReminder(l2, 'rep2', cairoDateTime(today, '15:00'));
      await mkBooking(l2, 'rep2', { scheduled_for: cairoDateTime(today, '17:00') });
      const l3 = await fx.mkLead(ids.A, ids.camp2, 'f3', { owner_user_id: ids.rep3, status: 'interested' });
      await mkReminder(l3, 'rep3', cairoDateTime(today, '12:00'));
      expect(l1.id).toBeTruthy();

      const all = (await h.get('admin', '/followups/counts')).body;
      expect(all.date).toBe(today);
      const rep2 = all.reps.find((r: any) => r.id === ids.rep2);
      expect(rep2).toMatchObject({ scheduled: 1, bookings: 1, untouched: 1, secondDay: 0, total: 3, teamId: ids.t1 });
      expect(all.reps.find((r: any) => r.id === ids.rep3)).toMatchObject({ scheduled: 1, total: 1 });
      expect(all.totals.total).toBe(all.reps.reduce((a: number, r: any) => a + r.total, 0));

      const mine = (await h.get('tl1', '/followups/counts')).body;
      expect(mine.reps.map((r: any) => r.id).sort()).toEqual([ids.rep1, ids.rep2].sort());
      expect((await h.get('rep2', '/followups/counts')).status).toBe(403);
      const other = (await h.get('admin', `/followups/counts?date=${addDays(today, 30)}`)).body;
      expect(other.date).toBe(addDays(today, 30));
      expect(other.reps.find((r: any) => r.id === ids.rep2).scheduled).toBe(0);
    });
  });

  describe('stopping an account', () => {
    it('shows what would move, and who may take it', async () => {
      ids.n1 = await fx.mkLead(ids.A, ids.camp, 'n1', { owner_user_id: ids.rep1, status: 'new' });
      ids.n2 = await fx.mkLead(ids.A, ids.camp, 'n2', { owner_user_id: ids.rep1, status: 'no_answer' });
      ids.i1 = await fx.mkLead(ids.A, ids.camp, 'i1', { owner_user_id: ids.rep1, status: 'interested' });
      ids.i2 = await fx.mkLead(ids.A, ids.camp, 'i2', { owner_user_id: ids.rep1, status: 'booked' });
      ids.c1 = await fx.mkLead(ids.A, ids.camp, 'c1', { owner_user_id: ids.rep1, status: 'not_interested' });
      await mkReminder(ids.i1, 'rep1', tomorrow); await mkReminder(ids.i2, 'rep1', tomorrow);
      await mkReminder(ids.i2, 'rep2', tomorrow); // the receiver already has a promise on i2
      await mkBooking(ids.i2, 'rep1');
      const r = await h.get('owner', `/users/${ids.rep1}/deactivation-preview`);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ id: ids.rep1, name: 'rep1', role: 'sales', returnable: 2, transferable: 2, closed: 1, pendingReminderCalls: 1, pendingFollowUps: 2 });
      expect(r.body.candidates.map((c: any) => c.id)).toEqual([ids.rep2]);
      expect((await h.get('tl1', `/users/${ids.rep1}/deactivation-preview`)).status).toBe(403);
      expect((await h.get('owner', `/users/${ids.adminK}/deactivation-preview`)).status).toBe(404);
    });

    it('refuses the wrong hand-overs and the self-lockout', async () => {
      const go = (id: string, body: any = {}) => h.post('owner', `/users/${id}/deactivate`, body);
      expect((await go(ids.rep1, { transferToUserId: ids.rep3 })).status).toBe(400); // another team
      expect((await go(ids.rep1, { transferToUserId: ids.rep1 })).status).toBe(400);
      expect((await go(ids.rep1, { transferToUserId: ids.tl1 })).status).toBe(400); // not a sales rep
      expect((await go(ids.rep1, { transferToUserId: '00000000-0000-0000-0000-000000000000' })).status).toBe(400);
      expect((await go(ids.owner)).status).toBe(400); // yourself (and the last owner)
      expect((await h.post('tl1', `/users/${ids.rep1}/deactivate`, {})).status).toBe(403);
      expect((await go(ids.adminK)).status).toBe(404); // another company's account
      const [u] = await h.db.query('SELECT status FROM users WHERE id = ?', [ids.rep1]);
      expect(u.status).toBe('active');
    });

    it('returns the fresh leads to the pool and hands the rest over, doubled promises dropped', async () => {
      const r = await h.post('owner', `/users/${ids.rep1}/deactivate`, { transferToUserId: ids.rep2 });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ ok: true, returned: 2, transferred: 2, kept: 0, movedReminders: 1, movedReminderCalls: 1, to: 'rep2' });
      const owner = async (lead: any) => (await h.db.query('SELECT owner_user_id AS o FROM leads WHERE company_id = ? AND id = ?', [ids.A, lead.id]))[0].o;
      expect(await owner(ids.n1)).toBeNull();
      expect(await owner(ids.n2)).toBeNull();
      expect(await owner(ids.i1)).toBe(ids.rep2);
      expect(await owner(ids.i2)).toBe(ids.rep2);
      expect(await owner(ids.c1)).toBe(ids.rep1); // closed work is history
      const rem = await h.db.query('SELECT lead_id, user_id FROM reminders WHERE company_id = ? AND lead_id IN (?, ?) ORDER BY lead_id, user_id', [ids.A, ids.i1.id, ids.i2.id]);
      expect(rem.filter((x: any) => x.user_id === ids.rep1)).toHaveLength(0);
      expect(rem).toHaveLength(2); // one per lead
      const [b] = await h.db.query('SELECT reminder_owner_user_id AS o FROM bookings WHERE company_id = ? AND lead_id = ?', [ids.A, ids.i2.id]);
      expect(b.o).toBe(ids.rep2);
      const ho = await h.db.query('SELECT reason FROM lead_handovers WHERE company_id = ? AND from_user_id = ? ORDER BY id', [ids.A, ids.rep1]);
      expect(ho.map((x: any) => x.reason).sort()).toEqual(['redistributed', 'redistributed', 'returned', 'returned']);
      const [u] = await h.db.query('SELECT status FROM users WHERE id = ?', [ids.rep1]);
      expect(u.status).toBe('inactive');
      expect((await h.post('owner', `/users/${ids.rep1}/deactivate`, {})).status).toBe(400); // already stopped
    });

    it('without a receiver the in-progress leads stay, and the answer says how many', async () => {
      const a = await fx.mkLead(ids.A, ids.camp2, 'x-new', { owner_user_id: ids.rep3, status: 'new' });
      const b = await fx.mkLead(ids.A, ids.camp2, 'x-int', { owner_user_id: ids.rep3, status: 'interested' });
      const r = await h.post('owner', `/users/${ids.rep3}/deactivate`, {});
      expect(r.body).toMatchObject({ returned: 1, transferred: 0, kept: 2, to: null }); // f3 (interested) + x-int
      const [lb] = await h.db.query('SELECT owner_user_id AS o FROM leads WHERE company_id = ? AND id = ?', [ids.A, b.id]);
      expect(lb.o).toBe(ids.rep3);
      expect(a.id).toBeTruthy();
    });
  });

  describe('finding a lead by the name its booking was made under', () => {
    it('matches the case name', async () => {
      const lead = await fx.mkLead(ids.A, ids.camp, 'عميل بحث', { owner_user_id: ids.rep2, status: 'booked' });
      await mkBooking(lead, 'rep2', { case_name: 'مريم أحمد' });
      const r = await h.get('admin', '/leads?q=' + encodeURIComponent('مريم'));
      expect(r.status).toBe(200);
      expect(JSON.stringify(r.body)).toContain('عميل بحث');
      expect(JSON.stringify((await h.get('admin', '/leads?q=' + encodeURIComponent('لا يوجد أبداً'))).body)).not.toContain('عميل بحث');
    });
  });

  describe('the set-up checklist', () => {
    const one = (who: string, id: number) => h.get(who, `/doctors/${id}/onboarding`);
    const step = (body: any, key: string) => body.steps.find((s: any) => s.key === key);

    it('starts with what is missing, split into required and nice-to-have', async () => {
      const r = (await one('admin', ids.d1)).body;
      expect(r).toMatchObject({ doctorId: ids.d1, doctorName: 'د. التجهيز', complete: false, missingRequired: 2 });
      expect(r.steps.map((s: any) => s.key)).toEqual(['basics', 'sheet', 'messages', 'reps', 'portal']);
      expect(step(r, 'basics').done).toBe(true);
      expect(step(r, 'sheet').done).toBe(false);
      expect(r.missingCount).toBe(4);
    });

    it('is scoped to the unit\'s own team', async () => {
      expect((await one('tl1', ids.d1)).status).toBe(200);
      expect((await one('tl2', ids.d1)).status).toBe(403);
      expect((await one('admin', 999999)).status).toBe(404);
      expect((await one('rep2', ids.d1)).status).toBe(403);
      const all1 = (await h.get('tl1', '/onboarding')).body.doctors.map((d: any) => d.doctorId);
      expect(all1).toEqual([ids.d1]);
      expect((await h.get('admin', '/onboarding')).body.doctors.map((d: any) => d.doctorId).sort()).toEqual([ids.d1, ids.d2].sort());
    });

    it('is worked out from the data, step by step', async () => {
      await fx.link(ids.A, ids.rep2, ids.d1, 'primary');
      expect(step((await one('admin', ids.d1)).body, 'reps')).toMatchObject({ done: true, detail: 'rep2' });
      await h.post('admin', `/doctors/${ids.d1}/messages`, { title: 'العنوان', body: 'x' });
      expect(step((await one('admin', ids.d1)).body, 'messages')).toMatchObject({ done: true, detail: '1 رسالة' });
      const sheet = await h.db.getRepository(DoctorSheet).save({
        company_id: ids.A, doctor_id: ids.d1, campaign_id: ids.camp, label: 'شيت', sheet_url: 'https://docs.google.com/spreadsheets/d/abc/edit',
        columns_json: '{}', interval_minutes: 5, enabled: false,
      } as any);
      expect(step((await one('admin', ids.d1)).body, 'sheet')).toMatchObject({ done: true, warn: 'الفحص متوقف' });
      await h.db.query("UPDATE doctor_sheets SET last_status = 'error', enabled = 1, next_poll_at = NULL WHERE id = ?", [sheet.id]);
      expect(step((await one('admin', ids.d1)).body, 'sheet').warn).toBe('آخر فحص للشيت فشل');
      await h.db.query("UPDATE doctor_sheets SET enabled = 0 WHERE id = ?", [sheet.id]);
      const mid = (await one('admin', ids.d1)).body;
      expect(mid).toMatchObject({ complete: false, missingRequired: 0, missingCount: 1 });
      await h.db.query('UPDATE doctors SET slug = ? WHERE company_id = ? AND id = ?', ['dr-setup', ids.A, ids.d1]);
      expect((await h.http().put(`/api/doctors/${ids.d1}/portal`).set(h.as('admin')).send({ password: 'secret1' })).status).toBe(200);
      const done = (await one('admin', ids.d1)).body;
      expect(step(done, 'portal')).toMatchObject({ done: true });
      expect(done).toMatchObject({ complete: true, missingCount: 0 });
    });

    it('leaves out the clinic links for an industry that has none', async () => {
      const r = (await h.get('adminK', `/doctors/${ids.dK}/onboarding`)).body;
      expect(r.steps.map((s: any) => s.key)).toEqual(['basics', 'sheet', 'messages', 'reps']);
      expect((await h.get('admin', `/doctors/${ids.dK}/onboarding`)).status).toBe(404);
    });
  });
});
