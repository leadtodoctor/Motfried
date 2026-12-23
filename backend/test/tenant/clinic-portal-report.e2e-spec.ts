/** Phase 4c: the clinic's own read-only page (link + password) and the doctor's report. Both are for clinics only. */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { addDays, cairoDateTime, cairoDay } from '../../src/common/clock/cairo-clock';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { FinCase, FinCaseFollowup } from '../../src/domain/finance/finance.entities';
import { ReportAi } from '../../src/features/doctor-report/report-ai';
import { summariseNotes } from '../../src/features/doctor-report/report-notes';

describe('Clinic portal + doctor report', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const today = cairoDay();
  const put = (who: string, url: string, body: any) => h.http().put('/api' + url).set(h.as(who)).send(body);
  const login = (slug: string, password: any) => h.http().post(`/api/clinic/${slug}/login`).send({ password });
  const list = (slug: string, token?: string) => { const r = h.http().get(`/api/clinic/${slug}/bookings`); return token ? r.set('Authorization', `Bearer ${token}`) : r; };

  const mkBooking = async (label: string, status: string, day: string, time = '10:00', extra: any = {}, leadExtra: any = {}) => {
    const lead = await fx.mkLead(ids.A, ids.camp, label, { status: 'booked', ...leadExtra });
    const b = await h.db.getRepository(Booking).save({
      company_id: ids.A, lead_id: lead.id, booked_by_user_id: ids.rep1, reminder_owner_user_id: ids.rep1,
      contacted_at: new Date(), scheduled_for: cairoDateTime(day, time), status, ...extra,
    } as any);
    ids[label] = Number(b.id);
    return lead;
  };

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Portal A');
    const K = await h.mkCompany('Portal Kitchens');
    await h.subscribe(A.id); await h.subscribe(K.id);
    ids.A = A.id; ids.K = K.id;
    await h.db.getRepository(Company).update({ id: K.id }, { industry: 'kitchens' } as any);
    for (const r of ['owner', 'admin']) { ids[`${r}_A`] = (await h.mkUser(r, `${r}-a@c.test`, A.id, r)).id; h.tokenFor(`${r}_A`, ids[`${r}_A`]); }
    ids.admin_K = (await h.mkUser('admin', 'admin-k@c.test', K.id, 'admin')).id; h.tokenFor('admin_K', ids.admin_K);
    ids.t1 = (await h.post('owner_A', '/teams', { name: 'فريق 1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner_A', '/teams', { name: 'فريق 2', code: 'B' })).body.id;
    for (const [key, role, team] of [['tl1', 'team_lead', 1], ['tl2', 'team_lead', 2], ['rep1', 'sales', 1]] as const) {
      ids[key] = (await h.mkUser(key, `${key}@c.test`, A.id, role)).id;
      await h.db.getRepository(CompanyMembership).update({ company_id: A.id, user_id: ids[key] }, { team_id: team === 1 ? ids.t1 : ids.t2 });
      h.tokenFor(key, ids[key]);
    }
    ids.d1 = await fx.mkDoctor(A.id, 'د. البوابة', { team_id: ids.t1, city: 'القاهرة' });
    ids.camp = await fx.mkCampaign(A.id, ids.d1);
    ids.dK = await fx.mkDoctor(K.id, 'وحدة المطابخ');
  });
  afterAll(async () => { await h.app?.close(); });

  describe('the clinic portal', () => {
    let slug: string; let token: string;

    it('is closed for a company whose industry has no unit portal', async () => {
      expect((await put('admin_K', `/doctors/${ids.dK}/portal`, { password: 'secret1' })).status).toBe(400);
      expect((await h.get('admin_K', `/doctors/${ids.dK}/portal`)).status).toBe(400);
    });

    it('needs the doctors permission, and a doctor of the same company', async () => {
      expect((await put('tl1', `/doctors/${ids.d1}/portal`, { password: 'secret1' })).status).toBe(403);
      expect((await put('admin_A', `/doctors/${ids.dK}/portal`, { password: 'secret1' })).status).toBe(404);
      expect((await h.get('admin_A', `/doctors/${ids.d1}/portal`)).body.portal).toBeNull();
    });

    it('the first PUT needs a password and creates the link', async () => {
      expect((await put('admin_A', `/doctors/${ids.d1}/portal`, {})).status).toBe(400);
      const r = await put('admin_A', `/doctors/${ids.d1}/portal`, { password: 'secret1' });
      expect(r.status).toBe(200);
      expect(r.body.created).toBe(true);
      slug = r.body.portal.slug;
      expect(slug).toBe('dr-elbwaba'); // the doctor's name, readable
      expect(JSON.stringify(r.body)).not.toContain('secret1');
      expect(JSON.stringify(r.body)).not.toContain('password_hash');
    });

    it('a wrong password, an unknown address and a stopped link all answer alike', async () => {
      const wrong = await login(slug, 'nope');
      const unknown = await login('0000000000000000', 'secret1');
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(unknown.body.message).toBe(wrong.body.message);
      expect((await login(slug, '')).status).toBe(400);
    });

    it('logs in and lists the clinic\'s bookings with their states', async () => {
      const lg = await login(slug, 'secret1');
      expect(lg.status).toBe(200);
      expect(lg.body.clinic).toMatchObject({ name: 'د. البوابة', city: 'القاهرة' });
      token = lg.body.token;

      const yesterday = addDays(today, -1);
      await mkBooking('s_att', 'examined', yesterday);
      await mkBooking('s_ns', 'no_show', yesterday);
      await mkBooking('s_can', 'cancelled', addDays(today, 2));
      await mkBooking('s_over', 'scheduled', yesterday, '11:00');
      await mkBooking('s_conf', 'scheduled', addDays(today, 3), '10:00', { reminder_outcome: 'reminder_confirmed' });
      await mkBooking('s_mov', 'scheduled', addDays(today, 3), '12:00', { reminder_outcome: 'reminder_rescheduled' });
      await mkBooking('s_unr', 'scheduled', addDays(today, 4), '10:00', { reminder_outcome: 'reminder_no_answer' });
      await mkBooking('s_pen', 'scheduled', addDays(today, 5));
      await h.db.getRepository(FinCase).save({ company_id: ids.A, doctor_id: ids.d1, day: yesterday, case_name: 'حالة يدوية', phone: '01099999999', arrived: true, source: 'manual' } as any);
      // another clinic's booking must never show
      const other = await fx.mkDoctor(ids.A, 'د. تاني', { team_id: ids.t1 });
      const oc = await fx.mkCampaign(ids.A, other);
      const ol = await fx.mkLead(ids.A, oc, 'غريب', { status: 'booked' });
      await h.db.getRepository(Booking).save({ company_id: ids.A, lead_id: ol.id, booked_by_user_id: ids.rep1, reminder_owner_user_id: ids.rep1, contacted_at: new Date(), scheduled_for: cairoDateTime(addDays(today, 6), '10:00'), status: 'scheduled' } as any);

      const r = await list(slug, token);
      expect(r.status === 200 ? 'ok' : JSON.stringify(r.body)).toBe('ok');
      const byName = (n: string) => r.body.bookings.find((b: any) => b.leadName === n);
      expect(byName('s_att').state).toBe('attended');
      expect(byName('s_ns').state).toBe('no_show');
      expect(byName('s_can').state).toBe('cancelled');
      expect(byName('s_over').state).toBe('overdue');
      expect(byName('s_conf').state).toBe('confirmed');
      expect(byName('s_mov').state).toBe('moved');
      expect(byName('s_unr').state).toBe('unreached');
      expect(byName('s_pen').state).toBe('pending');
      expect(byName('غريب')).toBeUndefined();
      const manual = r.body.bookings.find((b: any) => b.fromCases);
      expect(manual).toMatchObject({ state: 'attended', caseName: 'حالة يدوية' });
      expect(manual.id).toBeLessThan(0);
      expect(r.body.bookings).toHaveLength(9);
    });

    it('works through the doctor\'s own readable slug too', async () => {
      await h.db.query('UPDATE doctors SET slug = ? WHERE company_id = ? AND id = ?', ['dr-portal', ids.A, ids.d1]);
      const lg = await login('dr-portal', 'secret1');
      expect(lg.status).toBe(200);
      const ls = await list('dr-portal', lg.body.token);
      expect(ls.status === 200 ? 'ok' : JSON.stringify(ls.body)).toBe('ok');
      // a session for one address does not open another doctor's address
      expect((await list('0000000000000000', lg.body.token)).status).toBe(401);
    });

    it('needs a session, and a staff session is not one', async () => {
      expect((await list(slug)).status).toBe(401);
      expect((await list(slug, 'garbage')).status).toBe(401);
      expect((await list(slug, h.tok.admin_A)).status).toBe(401);
    });

    it('a clinic session opens no staff route', async () => {
      for (const url of [`/doctors/${ids.d1}/report`, `/doctors/${ids.d1}/portal`, '/leads']) {
        const r = await h.http().get('/api' + url).set('Authorization', `Bearer ${token}`);
        expect([401, 403]).toContain(r.status);
      }
    });

    it('changing the password revokes the old sessions', async () => {
      const r = await put('admin_A', `/doctors/${ids.d1}/portal`, { password: 'secret2' });
      expect(r.status).toBe(200);
      expect(r.body.created).toBe(false);
      expect((await list(slug, token)).status).toBe(401);
      expect((await login(slug, 'secret1')).status).toBe(401);
      const lg = await login(slug, 'secret2');
      expect(lg.status).toBe(200);
      token = lg.body.token;
      expect((await list(slug, token)).status).toBe(200);
    });

    it('rotating the link kills the old address and its sessions', async () => {
      const r = await h.post('admin_A', `/doctors/${ids.d1}/portal/rotate`);
      expect(r.status).toBe(200);
      const fresh = r.body.portal.slug;
      expect(fresh).not.toBe(slug);
      expect((await list(slug, token)).status).toBe(401);
      expect((await login(slug, 'secret2')).status).toBe(401);
      expect((await login(fresh, 'secret2')).status).toBe(200);
      slug = fresh;
    });

    it('switching the link off stops logins and sessions; on again restores logins', async () => {
      const lg = await login(slug, 'secret2');
      expect((await put('admin_A', `/doctors/${ids.d1}/portal`, { enabled: false })).status).toBe(200);
      expect((await login(slug, 'secret2')).status).toBe(401);
      expect((await list(slug, lg.body.token)).status).toBe(401);
      expect((await put('admin_A', `/doctors/${ids.d1}/portal`, { enabled: true })).status).toBe(200);
      expect((await login(slug, 'secret2')).status).toBe(200);
    });

    it('a doctor who is switched off has no page', async () => {
      await h.db.query('UPDATE doctors SET active = 0 WHERE company_id = ? AND id = ?', [ids.A, ids.d1]);
      expect((await login(slug, 'secret2')).status).toBe(401);
      await h.db.query('UPDATE doctors SET active = 1 WHERE company_id = ? AND id = ?', [ids.A, ids.d1]);
    });
  });

  describe('the doctor report', () => {
    const url = (extra = '') => `/doctors/${ids.d1}/report${extra}`;
    let aiSpy: jest.SpyInstance;

    beforeAll(async () => {
      ids.svcA = await fx.mkService(ids.A, 'خدمة أ');
      ids.svcB = await fx.mkService(ids.A, 'خدمة ب');
      // a fresh doctor so the figures are exact
      ids.d2 = await fx.mkDoctor(ids.A, 'د. التقرير', { team_id: ids.t1 });
      ids.camp2 = await fx.mkCampaign(ids.A, ids.d2);
      const L = (name: string, status: string, extra: any = {}) => fx.mkLead(ids.A, ids.camp2, name, { status, ...extra });
      await L('r1', 'interested', { service_id: ids.svcA });
      await L('r2', 'very_interested', { service_id: ids.svcA });
      await L('r3', 'not_interested');
      await L('r4', 'new');
      const bk = async (name: string, status: string, leadStatus: string, day: string, extra: any = {}) => {
        const lead = await L(name, leadStatus, extra);
        await h.db.getRepository(Booking).save({ company_id: ids.A, lead_id: lead.id, booked_by_user_id: ids.rep1, reminder_owner_user_id: ids.rep1, contacted_at: new Date(), scheduled_for: cairoDateTime(day, '10:00'), status } as any);
      };
      await bk('r5', 'examined', 'examined', today, { service_id: ids.svcB });
      await bk('r6', 'no_show', 'no_show', today);
      await bk('r7', 'cancelled', 'follow_up', today);
      await bk('r8', 'scheduled', 'booked', addDays(today, 1));
      await L('r9', 'new', { created_at: new Date(Date.now() - 60 * 864e5) });
      const c1 = await h.db.getRepository(FinCase).save({ company_id: ids.A, doctor_id: ids.d2, day: today, case_name: 'c1', arrived: true, plan_started: true, plan_started_on: today, source: 'manual' } as any);
      await h.db.getRepository(FinCase).save({ company_id: ids.A, doctor_id: ids.d2, day: today, case_name: 'c2', arrived: true, source: 'manual' } as any);
      for (const note of ['السعر غالي', 'السعر غالي جدا', 'مش محتاج دلوقتي']) {
        await h.db.getRepository(FinCaseFollowup).save({ company_id: ids.A, case_id: c1.id, user_id: ids.rep1, outcome: 'undecided', note } as any);
      }
      aiSpy = jest.spyOn(h.app.get(ReportAi, { strict: false }), 'summarise').mockResolvedValue({ status: 'ok', provider: 'anthropic', summary: 'ملخص' });
    });
    afterAll(() => aiSpy?.mockRestore());

    it('is closed for other industries, for reps, and across companies (a company is one group: every manager reaches every doctor)', async () => {
      expect((await h.get('admin_K', `/doctors/${ids.dK}/report`)).status).toBe(403);
      expect((await h.get('rep1', `/doctors/${ids.d2}/report`)).status).toBe(403);
      expect((await h.get('tl2', `/doctors/${ids.d2}/report?ai=0`)).status).toBe(200);
      expect((await h.get('tl1', `/doctors/${ids.d2}/report?ai=0`)).status).toBe(200);
      expect((await h.get('admin_A', `/doctors/${ids.dK}/report`)).status).toBe(404);
      expect((await h.get('admin_A', '/doctors/999999/report')).status).toBe(404);
    });

    it('the note under the report is saved per doctor, shared by the managers, and kept out of the doctor itself', async () => {
      const at = `/doctors/${ids.d2}/report/note`;
      expect((await h.get('admin_A', at)).body).toEqual({ note: '' });
      const text = 'سطر أول\nسطر ثانٍ 😀';
      expect((await put('admin_A', at, { note: text })).status).toBe(200);
      expect((await h.get('owner_A', at)).body).toEqual({ note: text });
      expect((await h.get('tl2', at)).body).toEqual({ note: text });
      expect((await h.get('admin_A', `/doctors/${ids.d1}/report/note`)).body).toEqual({ note: '' });
      expect(JSON.stringify((await h.get('rep1', '/doctors')).body)).not.toContain('سطر أول');
      expect((await put('admin_A', at, { note: '  ' })).body).toEqual({ note: '' });
      for (const bad of [{}, { note: 5 }, { note: 'x'.repeat(10001) }]) expect((await put('admin_A', at, bad)).status).toBe(400);
      expect((await put('rep1', at, { note: 'x' })).status).toBe(403);
      expect((await put('admin_K', `/doctors/${ids.dK}/report/note`, { note: 'x' })).status).toBe(403);
      expect((await put('admin_A', `/doctors/${ids.dK}/report/note`, { note: 'x' })).status).toBe(404);
      expect((await h.get('admin_K', at)).status).toBe(403);
    });

    it('rejects a period that runs backwards, and defaults to this month', async () => {
      expect((await h.get('admin_A', `/doctors/${ids.d2}/report?from=${today}&to=${addDays(today, -1)}`)).status).toBe(400);
      const r = (await h.get('admin_A', `/doctors/${ids.d2}/report?ai=0&from=nonsense`)).body;
      expect(r.period).toEqual({ from: `${today.slice(0, 7)}-01`, to: today });
    });

    it('counts the period\'s leads, visits, cases and funnel', async () => {
      const r = (await h.get('admin_A', `/doctors/${ids.d2}/report`)).body;
      expect(r.doctor).toMatchObject({ id: ids.d2, name: 'د. التقرير', active: true });
      expect(r.leads.total).toBe(8);
      expect(r.leads.allTime).toBe(9);
      const st = Object.fromEntries(r.leads.byStatus.map((s: any) => [s.status, s.n]));
      expect(st).toMatchObject({ interested: 1, very_interested: 1, not_interested: 1, new: 1, examined: 1, no_show: 1, follow_up: 1, booked: 1 });
      expect(r.leads.interested).toBe(2);
      expect(r.leads.notInterested).toBe(1);
      expect(r.bookings.made).toBe(4);
      expect(r.bookings.madeCancelled).toBe(1);
      expect(r.bookings.visits).toEqual({ total: 3, examined: 1, noShow: 1, cancelled: 1, unrecorded: 0 });
      expect(r.cases).toMatchObject({ examined: 2, startedOfThese: 1, started: 1 });
      // the ones who started are named, each with the service they came for (a case typed by hand with no lead: neutral name)
      expect(r.cases.startedList).toEqual([expect.objectContaining({ name: 'c1', startedOn: today, service: 'غير محدد' })]);
      expect(r.services.find((s: any) => s.name === 'غير محدد').started).toBe(1);
      expect(r.funnel).toEqual({ bookedPct: 50, examinedPct: 33, startedPct: 50 });
      // a clinic lists each examination: service, doctor, day, lead and the call-centre rep (the booker when nobody owns the lead)
      expect(r.examinations).toEqual([expect.objectContaining({ name: 'r5', service: 'خدمة ب', doctor: 'د. التقرير', day: today, rep: 'rep1' })]);
    });

    it('an examined client\'s whole story: the phones\' calls and the booking\'s note come only when asked in full', async () => {
      const { leadId } = (await h.get('admin_A', `/doctors/${ids.d2}/report?ai=0`)).body.examinations[0];
      await h.db.query('UPDATE bookings SET notes = ? WHERE company_id = ? AND lead_id = ?', ['يفضل المساء', ids.A, leadId]);
      await h.db.query('INSERT INTO call_log_entries (company_id, user_id, phone_number, lead_id, direction, duration_seconds, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [ids.A, ids.rep1, '01000000000', leadId, 'outbound', 75, Date.now()]);
      const plain = (await h.get('admin_A', `/leads/${leadId}/activity`)).body;
      expect(plain.some((e: any) => e.kind === 'phone_call')).toBe(false);
      const full = await h.get('admin_A', `/leads/${leadId}/activity?full=1`);
      expect(full.status).toBe(200);
      expect(full.body.find((e: any) => e.kind === 'phone_call')).toMatchObject({ direction: 'outbound', duration: 75, by: 'rep1' });
      expect(full.body.find((e: any) => e.kind === 'booking')).toMatchObject({ status: 'examined', note: 'يفضل المساء' });
      expect((await h.get('admin_K', `/leads/${leadId}/activity?full=1`)).status).toBe(404);
    });

    it('counts the services, with a neutral name for the ones nobody wrote', async () => {
      const r = (await h.get('admin_A', `/doctors/${ids.d2}/report?ai=0`)).body;
      const svc = (n: string) => r.services.find((s: any) => s.name === n);
      expect(svc('خدمة أ')).toMatchObject({ name: 'خدمة أ', leads: 2, booked: 0, examined: 0 });
      expect(svc('خدمة ب')).toMatchObject({ name: 'خدمة ب', leads: 1, booked: 1, examined: 1 });
      // every service also says how its leads split by status, and the split always adds up to its leads
      for (const s of r.services) expect(Object.values<number>(s.byStatus).reduce((a, b) => a + b, 0)).toBe(s.leads);
      expect(svc('غير محدد')).toMatchObject({ leads: 5, booked: 1, examined: 0 });
      expect(svc('تقويم')).toBeUndefined();
      expect(r.doctor.services).toEqual(['خدمة أ', 'خدمة ب']);
    });

    it('summarises the follow-up notes, and hands only the notes to the AI', async () => {
      aiSpy.mockClear();
      const r = (await h.get('admin_A', `/doctors/${ids.d2}/report`)).body;
      expect(r.notes.total).toBe(3);
      expect(r.notes.themes.find((t: any) => t.key === 'price').count).toBe(2);
      expect(r.ai).toEqual({ status: 'ok', provider: 'anthropic', summary: 'ملخص' });
      expect(aiSpy).toHaveBeenCalledTimes(1);
      const [name, period, notes] = aiSpy.mock.calls[0];
      expect(name).toBe('د. التقرير');
      expect(period.to).toBe(today);
      expect([...notes].sort()).toEqual(['السعر غالي', 'السعر غالي جدا', 'مش محتاج دلوقتي'].sort());
      aiSpy.mockClear();
      expect((await h.get('admin_A', `/doctors/${ids.d2}/report?ai=0`)).body.ai).toEqual({ status: 'skipped' });
      expect(aiSpy).not.toHaveBeenCalled();
    });

    it('a period with nothing in it reports zeros, not errors', async () => {
      const r = (await h.get('admin_A', `/doctors/${ids.d2}/report?ai=0&from=2020-01-01&to=2020-01-31`)).body;
      expect(r.leads.total).toBe(0);
      expect(r.leads.byStatus.every((s: any) => s.pct === null)).toBe(true);
      expect(r.funnel).toEqual({ bookedPct: null, examinedPct: null, startedPct: null });
      expect(r.notes.total).toBe(0);
    });

    it('the AI provider answers plainly without a key', async () => {
      aiSpy.mockRestore();
      const ai = h.app.get(ReportAi, { strict: false });
      const keep = [process.env.ANTHROPIC_API_KEY, process.env.GEMINI_API_KEY];
      delete process.env.ANTHROPIC_API_KEY; delete process.env.GEMINI_API_KEY;
      try {
        expect(await ai.summarise('x', { from: today, to: today }, ['a', 'b'])).toEqual({ status: 'too_few' });
        expect(await ai.summarise('x', { from: today, to: today }, ['سعر غالي', 'بعيد', 'بيفكر'])).toEqual({ status: 'no_key' });
      } finally {
        if (keep[0] !== undefined) process.env.ANTHROPIC_API_KEY = keep[0];
        if (keep[1] !== undefined) process.env.GEMINI_API_KEY = keep[1];
      }
    });
  });

  describe('the notes summary', () => {
    it('groups by theme and ignores noise', () => {
      const s = summariseNotes(['السعر غالي', 'غالي أوي', 'ab', '', null, 'بعيد عنه']);
      expect(s.total).toBe(3);
      expect(s.themes[0]).toMatchObject({ key: 'price', count: 2 });
      expect(s.themes.map((t) => t.key)).toContain('distance');
    });
  });
});
