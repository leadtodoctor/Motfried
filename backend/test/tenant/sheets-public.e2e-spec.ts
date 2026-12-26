/** Phase 2: automatic Google Sheets (setup, poll, pause) and the doctor's public registration form. */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { Lead } from '../../src/domain/core/lead.entity';
import { Service } from '../../src/domain/core/service.entity';
import { LeadPhone } from '../../src/domain/core/lead-phone.entity';
import { DoctorSheet } from '../../src/domain/core/doctor-sheet.entity';
import { SheetSource } from '../../src/features/uploads/sheet-source';
import { DoctorSheetsService } from '../../src/features/uploads/doctor-sheets.service';
import { botSignal, validateSubmission } from '../../src/features/public-form/public-form.rules';
import { guessSheetColumns } from '../../src/common/sheet/guess-columns';
import { parseSheetUrl } from '../../src/common/sheet/google-sheet';

const URL1 = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0';

describe('Sheets and public form', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  let content = '';
  const ids: Record<string, any> = {};

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    jest.spyOn(h.app.get(SheetSource, { strict: false }), 'fetch').mockImplementation(async () => Buffer.from(content, 'utf8'));
    const A = await h.mkCompany('Sh A');
    const B = await h.mkCompany('Sh B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    ids.A = A.id;
    ids.B = B.id;
    for (const [co, t] of [[A.id, 'A'], [B.id, 'B']] as const) {
      for (const r of ['admin', 'sales']) {
        ids[`${r}_${t}`] = (await h.mkUser(r, `${r}-${t}@sh.test`, co, r)).id;
        h.tokenFor(`${r}_${t}`, ids[`${r}_${t}`]);
      }
    }
    ids.docA = await fx.mkDoctor(A.id, 'د. سامي', { slug: 'dr-sami', city: 'القاهرة' });
    ids.docB = await fx.mkDoctor(B.id, 'د. بسمة', { slug: 'dr-basma' });
    ids.docOff = await fx.mkDoctor(A.id, 'د. موقوف', { slug: 'dr-off', active: false });
  });
  afterAll(async () => { await h.app?.close(); });

  describe('helpers', () => {
    it('recognises Google Sheets links only', () => {
      expect(parseSheetUrl(URL1)).toEqual({ id: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789', gid: '0' });
      expect(parseSheetUrl('https://evil.example/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789')).toBeNull();
    });
    it('guesses the columns from Arabic and English headers', () => {
      expect(guessSheetColumns(['الاسم', 'رقم الموبايل', 'واتساب', 'ملاحظات'])).toEqual({ phone: 'رقم الموبايل', name: 'الاسم', whatsapp: 'واتساب' });
      expect(guessSheetColumns(['Full Name', 'Phone'])).toEqual({ phone: 'Phone', name: 'Full Name' });
    });
    it('form rules: strict fields, all errors at once, whatsapp defaults to the phone, bot signals', () => {
      expect(validateSubmission({ name: '01012345678', phone: 'احمد' })).toMatchObject({ ok: false, errors: { name: expect.any(String), phone: expect.any(String) } });
      expect(validateSubmission({ name: ' منى   علي ', phone: '٠١٠١٢٣٤٥٦٧٨' })).toMatchObject({ ok: true, values: { name: 'منى علي', phone: '01012345678', whatsapp: '01012345678' } });
      expect(botSignal({ website: 'x' })).toBe('honeypot');
      expect(botSignal({ openedAt: 10000 }, 11000)).toBe('too_fast');
      expect(botSignal({ openedAt: 10000 }, 10000 + 13 * 3600e3)).toBe('stale');
      expect(botSignal({ openedAt: 10000 }, 20000)).toBeNull();
      expect(botSignal({})).toBeNull();
    });
  });

  describe('automatic sheets', () => {
    const body = (extra: any = {}) => ({ label: 'شيت فيسبوك', sheetUrl: URL1, columns: { phone: 'الرقم', name: 'الاسم' }, ...extra });

    it('needs uploads.manage and the doctor in scope', async () => {
      expect((await h.post('sales_A', `/doctors/${ids.docA}/sheets`, body())).status).toBe(403);
      expect((await h.post('admin_B', `/doctors/${ids.docA}/sheets`, body())).status).toBe(404);
      expect((await h.get('sales_A', `/doctors/${ids.docA}/sheets`)).status).toBe(403);
    });
    it('sheet-headers returns headers, a sample and a guess', async () => {
      content = 'الاسم,الرقم\nأحمد,01011110001\n';
      const res = await h.post('admin_A', '/sheet-headers', { sheetUrl: URL1 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ headers: ['الاسم', 'الرقم'], totalRows: 1, guess: { phone: 'الرقم', name: 'الاسم' } });
    });
    it('refuses unknown columns; adding a sheet polls it at once into the doctor\'s automatic campaign', async () => {
      content = 'الاسم,الرقم\nأحمد,01011110001\nمنى,01011110002\nبدون,xx\n';
      expect((await h.post('admin_A', `/doctors/${ids.docA}/sheets`, body({ columns: { phone: 'nope' } }))).status).toBe(400);
      expect((await h.post('admin_A', `/doctors/${ids.docA}/sheets`, body({ columns: {} }))).status).toBe(400);
      const res = await h.post('admin_A', `/doctors/${ids.docA}/sheets`, body());
      expect(res.status).toBe(201);
      expect(res.body.firstPoll).toMatchObject({ status: 'ok', added: 2 });
      expect(res.body).toMatchObject({ label: 'شيت فيسبوك', intervalMinutes: 30, enabled: true, lastStatus: 'ok', lastAdded: 2, totalAdded: 2 });
      ids.sheet = res.body.id;
      const leads = await h.db.getRepository(Lead).find({ where: { company_id: ids.A, campaign_id: res.body.campaignId }, order: { id: 'ASC' } });
      expect(leads.map((l) => [l.name, l.phone, l.source, l.owner_user_id])).toEqual([['أحمد', '01011110001', 'sheet', null], ['منى', '01011110002', 'sheet', null]]);
      expect(await h.db.getRepository(LeadPhone).count({ where: { company_id: ids.A } })).toBe(2);
    });
    it('"check now" adds only the new numbers; an unreachable sheet is recorded, not thrown', async () => {
      content += 'سارة,01011110003\n';
      const res = await h.post('admin_A', `/sheets/${ids.sheet}/poll`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'ok', added: 1, sheet: { totalAdded: 3, lastAdded: 1 } });
      expect((await h.post('admin_A', `/sheets/${ids.sheet}/poll`)).body.added).toBe(0);
      content = 'غير,ذلك\n1,2\n';
      const bad = await h.post('admin_A', `/sheets/${ids.sheet}/poll`);
      expect(bad.body).toMatchObject({ status: 'error', added: 0, sheet: { lastStatus: 'error' } });
      expect(bad.body.message).toContain('اختفى');
    });
    it('the background tick polls only enabled sheets that are due', async () => {
      content = 'الاسم,الرقم\nهدى,01011110004\n';
      const svc = h.app.get(DoctorSheetsService);
      await h.db.getRepository(DoctorSheet).update({ id: ids.sheet }, { next_poll_at: new Date(Date.now() + 3600e3) });
      expect(await svc.pollDue()).toBe(0);
      await h.db.getRepository(DoctorSheet).update({ id: ids.sheet }, { next_poll_at: new Date(Date.now() - 1000) });
      expect(await svc.pollDue()).toBe(1);
      expect(await h.db.getRepository(Lead).count({ where: { company_id: ids.A, phone: '01011110004' } })).toBe(1);
      const row = await h.db.getRepository(DoctorSheet).findOneByOrFail({ id: ids.sheet });
      expect(row.next_poll_at!.getTime()).toBeGreaterThan(Date.now() + 25 * 60000);
      const paused = await h.patch('admin_A', `/sheets/${ids.sheet}`, { enabled: false, intervalMinutes: 60 });
      expect(paused.body).toMatchObject({ enabled: false, intervalMinutes: 60 });
      await h.db.getRepository(DoctorSheet).update({ id: ids.sheet }, { next_poll_at: new Date(Date.now() - 1000) });
      expect(await svc.pollDue()).toBe(0);
    });
    it('lists, validates updates, is scoped to the company, and deletes', async () => {
      expect((await h.get('admin_A', `/doctors/${ids.docA}/sheets`)).body).toHaveLength(1);
      expect((await h.patch('admin_A', `/sheets/${ids.sheet}`, { intervalMinutes: 5 })).status).toBe(400);
      expect((await h.patch('admin_B', `/sheets/${ids.sheet}`, { label: 'x' })).status).toBe(404);
      expect((await h.del('admin_B', `/sheets/${ids.sheet}`)).status).toBe(404);
      expect((await h.del('admin_A', `/sheets/${ids.sheet}`)).status).toBe(200);
      expect((await h.get('admin_A', `/doctors/${ids.docA}/sheets`)).body).toEqual([]);
    });
    it('can feed a campaign the admin names (it must be this doctor\'s), and a new interval counts from the last check', async () => {
      content = 'الاسم,الرقم\nنهى,01011110010\n';
      const camp = (await h.post('admin_A', `/doctors/${ids.docA}/campaigns`, { name: 'حملة المزامنة' })).body.id;
      const other = (await h.post('admin_B', `/doctors/${ids.docB}/campaigns`, { name: 'حملة شركة تانية' })).body.id;
      expect((await h.post('admin_A', `/doctors/${ids.docA}/sheets`, body({ campaignId: other }))).status).toBe(400);
      expect((await h.post('admin_A', `/doctors/${ids.docA}/sheets`, body({ campaignId: 999999 }))).status).toBe(400);
      const res = await h.post('admin_A', `/doctors/${ids.docA}/sheets`, body({ campaignId: camp, intervalMinutes: 15 }));
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ campaignId: camp, intervalMinutes: 15 });
      expect(await h.db.getRepository(Lead).count({ where: { company_id: ids.A, campaign_id: camp, phone: '01011110010' } })).toBe(1);
      const upd = await h.patch('admin_A', `/sheets/${res.body.id}`, { intervalMinutes: 60 });
      const gap = new Date(upd.body.nextPollAt).getTime() - new Date(upd.body.lastPolledAt).getTime();
      expect(upd.body.intervalMinutes).toBe(60);
      expect(Math.abs(gap - 60 * 60000)).toBeLessThan(2000);
      expect((await h.del('admin_A', `/sheets/${res.body.id}`)).status).toBe(200);
    });
  });

  describe('the service of a sheet\'s leads is its own, else its campaign\'s', () => {
    let ortho: number;
    let implants: number;
    const mkService = async (name: string) => Number((await h.db.getRepository(Service).save(h.db.getRepository(Service).create({ company_id: ids.A, name, active: true }))).id);
    const sheetOf = (id: number) => h.db.getRepository(DoctorSheet).findOneByOrFail({ id });
    const sheetService = async (id: number) => { const v = (await sheetOf(id)).service_id; return v === null ? null : Number(v); };
    const setSheetService = (id: number, service_id: number | null) => h.db.getRepository(DoctorSheet).update({ id }, { service_id });
    const serviceOfLead = async (phone: string) => {
      const l = await h.db.getRepository(Lead).findOneOrFail({ where: { company_id: ids.A, phone }, order: { id: 'DESC' } });
      return l.service_id === null ? null : Number(l.service_id);
    };
    const mkCampaign = async (name: string, serviceId?: number) => {
      const res = await h.post('admin_A', '/campaigns', { name, ...(serviceId ? { serviceId } : {}) });
      expect(res.status).toBe(201);
      return Number(res.body.id);
    };
    const link = async (campaignId: number, serviceId?: number) => {
      const res = await h.post('admin_A', `/campaigns/${campaignId}/sheets`, { label: 'شيت', sheetUrl: URL1, columns: { phone: 'الرقم', name: 'الاسم' }, ...(serviceId ? { serviceId } : {}) });
      expect(res.status).toBe(201);
      return res.body as { id: number; serviceId: number | null };
    };
    const poll = async (sheetId: number, rows: string, header = 'الاسم,الرقم') => {
      content = `${header}\n${rows}\n`;
      const res = await h.post('admin_A', `/sheets/${sheetId}/poll`);
      expect(res.body.status).toBe('ok');
      return res.body;
    };

    beforeAll(async () => {
      ortho = await mkService('تقويم');
      implants = await mkService('زراعة');
    });

    it('an implants sheet in an orthodontics campaign keeps its service, beside a sheet that follows the campaign', async () => {
      content = 'الاسم,الرقم\nأ,01022220001\n';
      const camp = await mkCampaign('تقويم 1', ortho);
      const own = await link(camp, implants);
      expect(own.serviceId).toBe(implants);
      expect(await serviceOfLead('01022220001')).toBe(implants);
      await poll(own.id, 'ب,01022220002');
      expect(await serviceOfLead('01022220002')).toBe(implants);
      const s = await link(camp);
      await poll(s.id, 'ج,01022220003');
      expect(await serviceOfLead('01022220003')).toBe(ortho);
    });
    it('a sheet with no service of its own takes the campaign\'s as it is now; with neither, none', async () => {
      content = 'الاسم,الرقم\n';
      const camp = await mkCampaign('تقويم بلا نسخة', ortho);
      const s = await link(camp);
      await setSheetService(s.id, null);
      await poll(s.id, 'أ,01022220011');
      expect(await serviceOfLead('01022220011')).toBe(ortho);
      await h.patch('admin_A', `/campaigns/${camp}/info`, { serviceId: implants });
      expect((await sheetOf(s.id)).service_id).toBeNull();
      await poll(s.id, 'ب,01022220012');
      expect(await serviceOfLead('01022220012')).toBe(implants);
      const none = await link(await mkCampaign('بلا خدمة'));
      await poll(none.id, 'ج,01022220013');
      expect(await serviceOfLead('01022220013')).toBeNull();
    });
    it('a repeat registration follows the same rule', async () => {
      const header = 'الاسم,الرقم,created_time';
      const at = (ms: number) => new Date(Date.now() + ms).toISOString();
      const first = await mkCampaign('أولى', ortho);
      content = `${header}\nأ,01022220021,${at(-60000)}\nب,01022220022,${at(-60000)}\n`;
      await link(first);
      for (const [phone, own, expected] of [['01022220021', null, ortho], ['01022220022', implants, implants]] as const) {
        const camp = await mkCampaign(`ثانية ${phone}`, ortho);
        content = `${header}\n`;
        const s = await link(camp);
        await setSheetService(s.id, own);
        // further down the sheet than the rows the first leads came from: the same row would be their own registration
        await poll(s.id, `-,x,\n-,x,\n-,x,\nأ,${phone},${at(60000)}`, header);
        const v2 = await h.db.getRepository(Lead).findOneByOrFail({ company_id: ids.A, campaign_id: camp, phone });
        expect([Number(v2.version), Number(v2.service_id)]).toEqual([2, expected]);
      }
    });
    it('editing the campaign\'s service moves only the sheets on its old one, and no lead already in', async () => {
      content = 'الاسم,الرقم\nأ,01022220031\n';
      const whitening = await mkService('تبييض');
      const camp = await mkCampaign('تتغير', ortho);
      const same = await link(camp);
      const other = await link(camp, implants);
      expect((await h.patch('admin_A', `/campaigns/${camp}/info`, { serviceId: whitening })).status).toBe(200);
      expect(await sheetService(same.id)).toBe(whitening);
      expect(await sheetService(other.id)).toBe(implants);
      expect(await serviceOfLead('01022220031')).toBe(ortho);
      await h.patch('admin_A', `/campaigns/${camp}/info`, { name: 'اسم آخر' });
      expect(await sheetService(same.id)).toBe(whitening);
    });
    it('a moved sheet, alone or with all of its campaign\'s, leaves the old campaign\'s service but keeps its own; moved leads keep theirs', async () => {
      content = 'الاسم,الرقم\nأ,01022220041\n';
      const whitening = await mkService('تبييض 2');
      const a = await mkCampaign('من', ortho);
      const b = await mkCampaign('إلى', whitening);
      const none = await mkCampaign('بلا خدمة 2');
      const same = await link(a);
      const own = await link(a, implants);
      const services = async () => [await sheetService(same.id), await sheetService(own.id)];
      for (const s of [same, own]) expect((await h.post('admin_A', `/sheets/${s.id}/move`, { campaignId: b })).status).toBe(200);
      expect(await services()).toEqual([whitening, implants]);
      const moveAll = async (from: number, toCampaignId: number) => expect((await h.post('admin_A', `/campaigns/${from}/move`, { toCampaignId })).body).toMatchObject({ ok: true, sheets: 2 });
      await moveAll(b, a);
      expect(await services()).toEqual([ortho, implants]);
      await moveAll(a, none);
      expect(await services()).toEqual([null, implants]);
      await moveAll(none, b); // from a campaign with no service nothing is replaced: an empty one reads the new campaign's
      expect(await services()).toEqual([null, implants]);
      expect(await serviceOfLead('01022220041')).toBe(ortho);
    });
  });

  describe('public registration form', () => {
    const lead = (slug: string, body: any) => h.http().post(`/api/dr/${slug}/lead`).send({ openedAt: Date.now() - 10000, ...body });

    it('info needs no login and says nothing about an unknown or stopped link', async () => {
      const ok = await h.http().get('/api/dr/dr-sami/info');
      expect(ok.status).toBe(200);
      expect(ok.body.doctor).toEqual({ name: 'د. سامي', city: 'القاهرة' });
      expect(typeof ok.body.issuedAt).toBe('number');
      expect((await h.http().get('/api/dr/nobody/info')).status).toBe(404);
      expect((await h.http().get('/api/dr/dr-off/info')).status).toBe(404);
      expect((await lead('dr-off', { name: 'منى علي', phone: '01099990001' })).status).toBe(404);
    });
    it('creates an unowned lead in the doctor\'s registration campaign', async () => {
      const res = await lead('dr-sami', { name: 'منى علي', phone: '01099990001', note: 'عايزة تقويم' });
      expect(res.status).toBe(201);
      expect(res.body).toEqual({ ok: true });
      const l = await h.db.getRepository(Lead).findOneByOrFail({ company_id: ids.A, phone: '01099990001' });
      expect(l).toMatchObject({ name: 'منى علي', whatsapp_phone: '01099990001', source: 'public_form', owner_user_id: null, status: 'new', notes: 'عايزة تقويم' });
      expect(await h.db.getRepository(LeadPhone).count({ where: { company_id: ids.A, lead_id: l.id } })).toBe(1);
      await lead('dr-sami', { name: 'كريم حسن', phone: '01099990002' });
      const camps = new Set((await h.db.getRepository(Lead).find({ where: { company_id: ids.A, source: 'public_form' } })).map((x) => x.campaign_id));
      expect(camps.size).toBe(1);
    });
    it('answers a duplicate exactly like a success and stores nothing, even through the whatsapp number', async () => {
      const dup = await lead('dr-sami', { name: 'اسم تاني', phone: '01099990001' });
      expect(dup.status).toBe(201);
      const viaWa = await lead('dr-sami', { name: 'شخص ثالث', phone: '01099990003', whatsapp: '01099990002' });
      expect(viaWa.status).toBe(201);
      expect(await h.db.getRepository(Lead).count({ where: { company_id: ids.A, source: 'public_form' } })).toBe(2);
    });
    it('shows every field to fix on a bad submission; bots get a silent success and no lead', async () => {
      const bad = await lead('dr-sami', { name: '12', phone: 'abc' });
      expect(bad.status).toBe(400);
      expect(Object.keys(bad.body.fields).sort()).toEqual(['name', 'phone']);
      const before = await h.db.getRepository(Lead).count();
      expect((await lead('dr-sami', { name: 'روبوت اسم', phone: '01099990009', website: 'http://spam' })).status).toBe(201);
      expect((await h.http().post('/api/dr/dr-sami/lead').send({ name: 'سريع جدا', phone: '01099990008', openedAt: Date.now() - 500 })).status).toBe(201);
      expect(await h.db.getRepository(Lead).count()).toBe(before);
    });
    it('the same number can register with a doctor of another company', async () => {
      expect((await lead('dr-basma', { name: 'منى علي', phone: '01099990001' })).status).toBe(201);
      expect(await h.db.getRepository(Lead).count({ where: { company_id: ids.B, phone: '01099990001' } })).toBe(1);
    });
  });
});
