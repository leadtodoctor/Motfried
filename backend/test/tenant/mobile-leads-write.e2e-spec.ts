/**
 * Mobile lead writes and messages (/api/mobile): POST/PATCH/DELETE /leads, reopen, written-contact, whatsapp-sent,
 * doctor-messages, message/:key, on the unified lead model. Messages and status codes follow the legacy backend
 * (Egyptian Arabic in `error`).
 */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { Campaign } from '../../src/domain/core/campaign.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { LeadPhone } from '../../src/domain/core/lead-phone.entity';
import { DoctorMessage } from '../../src/domain/core/doctor-message.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { CallResult } from '../../src/domain/history/call-result.entity';
import { MessageTemplate } from '../../src/modules/message-templates/entities/message-template.entity';
import { User, UserStatus } from '../../src/modules/users/entities/user.entity';
import { CompanySetting } from '../../src/modules/company-settings/entities/company-setting.entity';
import { Subscription, SubscriptionStatus } from '../../src/modules/subscriptions/entities/subscription.entity';
import { Plan } from '../../src/modules/plans/entities/plan.entity';
import { PlanPrice, PriceInterval } from '../../src/modules/plan-prices/entities/plan-price.entity';

const DAY = 864e5;
const STAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const hours = (h: number) => new Date(Date.now() - h * 3600e3);
const days = (d: number) => new Date(Date.now() - d * DAY);

describe('Mobile lead writes and messages (/api/mobile)', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let f: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const mob: Record<string, number> = {};
  let phoneSeq = 1000;
  const newPhone = () => `0101${String(++phoneSeq).padStart(7, '0')}`;
  const repo = (e: any) => h.db.getRepository(e);
  const api = {
    get: (who: string, url: string) => h.get(who, `/mobile${url}`),
    post: (who: string, url: string, body: any = {}) => h.post(who, `/mobile${url}`, body),
    patch: (who: string, url: string, body: any) => h.patch(who, `/mobile${url}`, body),
    del: (who: string, url: string) => h.del(who, `/mobile${url}`),
  };
  const row = (label: string) => repo(Lead).findOneByOrFail({ id: ids[label] });

  const mk = async (label: string, company: string, campaign: number, extra: any = {}) => {
    const l = await f.mkLead(company, campaign, label, { phone: newPhone(), ...extra });
    ids[label] = Number(l.id);
    mob[label] = Number(l.id);
    return l;
  };

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    f = mobileFixtures(h);
    const plan = await repo(Plan).save({ name: 'P', slug: `p-${Date.now()}`, is_active: true } as any);
    const price = await repo(PlanPrice).save({ plan_id: plan.id, amount: 1, currency: 'EGP', interval: PriceInterval.MONTH, is_active: true } as any);
    const mkCo = async (name: string, sub: any) => {
      const co = (await repo(Company).save(repo(Company).create({ name, status: 'active' } as any))) as any;
      await repo(Subscription).save({ company_id: co.id, plan_price_id: price.id, starts_at: new Date(), ...sub } as any);
      return co;
    };
    const ok = { status: SubscriptionStatus.ACTIVE, current_period_end: new Date(Date.now() + 30 * DAY) };
    const A = await mkCo('MW A', ok);
    const B = await mkCo('MW B', ok);
    const X = await mkCo('MW Expired', { status: SubscriptionStatus.EXPIRED, current_period_end: days(40) });
    Object.assign(ids, { A: A.id, B: B.id, X: X.id });
    for (const [k, co] of [['repA1', A], ['repA2', A], ['repB', B], ['repX', X]] as const) {
      ids[k] = (await h.mkUser(k, `mw-${k}@t.test`, co.id, 'sales')).id;
      h.tokenFor(k, ids[k]);
    }
    mob.docA1 = ids.docA1 = await f.mkDoctor(A.id, 'د. أحمد');
    mob.docA2 = ids.docA2 = await f.mkDoctor(A.id, 'د. سارة');
    mob.docA3 = ids.docA3 = await f.mkDoctor(A.id, 'د. غير مربوط');
    mob.docB = ids.docB = await f.mkDoctor(B.id, 'Dr B');
    await f.link(A.id, ids.repA1, ids.docA1, 'primary');
    await f.link(A.id, ids.repA1, ids.docA2, 'secondary');
    await f.link(B.id, ids.repB, ids.docB, 'primary');

    ids.srcA1 = await f.mkCampaign(A.id, ids.docA1, 'Campaign A1');
    ids.srcB = await f.mkCampaign(B.id, ids.docB, 'Campaign B');
    ids.srcDoc3 = await f.mkCampaign(A.id, ids.docA3, 'Campaign unlinked doctor');

    // doctor messages: docA1 has two (out of order on purpose), docA2 one, docB one
    await repo(DoctorMessage).save({ company_id: A.id, doctor_id: ids.docA1, title: 'ثانياً', body: 'ثاني {{lead_name}}', sort_order: 2 } as any);
    await repo(DoctorMessage).save({ company_id: A.id, doctor_id: ids.docA1, title: 'ترحيب', body: 'أهلاً {{lead_name}} مع {{doctor_name}} يوم {{scheduled_weekday}} {{scheduled_date}} الساعة {{scheduled_time}}{{booking_notes}}', sort_order: 1 } as any);
    await repo(DoctorMessage).save({ company_id: A.id, doctor_id: ids.docA2, title: 'Other doctor', body: 'should not appear', sort_order: 1 } as any);
    await repo(DoctorMessage).save({ company_id: B.id, doctor_id: ids.docB, title: 'B secret', body: 'B secret body', sort_order: 1 } as any);
    await repo(MessageTemplate).save({ company_id: A.id, key: 'whatsapp_followup', label: 'متابعة A', body: 'تخصيص A: {{lead_name}}' } as any);
    await repo(MessageTemplate).save({ company_id: B.id, key: 'whatsapp_followup', label: 'B', body: 'تخصيص B السري' } as any);

    const claimed = hours(2);
    const mine = { owner_user_id: ids.repA1, claimed_at: claimed, first_claimed_at: claimed };
    await mk('own', A.id, ids.srcA1, { ...mine, whatsapp_phone: '01512345678', source: 'manual_rep', notes: 'n' });
    await mk('imported', A.id, ids.srcA1, { ...mine, source: null });
    await mk('terminal', A.id, ids.srcA1, { owner_user_id: ids.repA1, claimed_at: days(10), first_claimed_at: days(12), status: 'not_interested', whatsapp_sent_at: days(9) });
    await mk('nodoctor', A.id, ids.srcDoc3, { ...mine });
    await mk('colleague', A.id, ids.srcA1, { owner_user_id: ids.repA2, claimed_at: claimed, first_claimed_at: claimed });
    await mk('orphan', A.id, ids.srcA1, { owner_user_id: null, claimed_at: null, status: 'not_interested' }); // in the pool, nobody holds it
    await mk('touchedOwned', A.id, ids.srcA1, { owner_user_id: ids.repA2, claimed_at: days(5), first_claimed_at: days(5), status: 'unreachable' });
    await mk('touchedFree', A.id, ids.srcA1, { owner_user_id: null, claimed_at: null, first_claimed_at: days(5), status: 'unreachable' });
    await mk('stranger', A.id, ids.srcA1, { owner_user_id: ids.repA2, claimed_at: days(5), first_claimed_at: days(5), status: 'unreachable' });
    await mk('otherCo', B.id, ids.srcB, { owner_user_id: ids.repB, claimed_at: claimed, first_claimed_at: claimed });
    await repo(Lead).update({ id: ids.otherCo }, { name: 'B Secret Lead' });
    await mk('delRep', A.id, ids.srcA1, { ...mine, source: 'manual_rep' });
    await mk('delImported', A.id, ids.srcA1, { ...mine, source: null });
    await mk('delBooked', A.id, ids.srcA1, { ...mine, source: 'manual_rep', status: 'booked' });
    await repo(Booking).save({ company_id: A.id, lead_id: ids.delBooked, booked_by_user_id: ids.repA1, reminder_owner_user_id: ids.repA1, contacted_at: new Date(), scheduled_for: new Date(Date.now() + 2 * DAY), status: 'scheduled' } as any);
    const touch = (label: string, user: string, at = days(5)) => f.mkResult(A.id, ids[label], ids[user], 'no_answer', at);
    await touch('touchedOwned', 'repA1');
    await touch('touchedFree', 'repA1');
    await touch('delRep', 'repA1', hours(1));
    // 'stranger' is held by repA2 and repA1 never touched it
  });
  afterAll(async () => { await h.app?.close(); });

  // ───────────────────────────── POST /leads ─────────────────────────────
  describe('POST /leads', () => {
    it('creates a lead held and claimed by the rep, under their primary doctor', async () => {
      const phone = newPhone();
      const res = await api.post('repA1', '/leads', { name: '  عميل جديد  ', phone, notes: 'ملاحظة' });
      expect(res.status).toBe(201);
      expect(res.body.ok).toBe(true);
      expect(res.body.lead).toMatchObject({ name: 'عميل جديد', phone, status: 'new', doctorId: mob.docA1, doctorName: 'د. أحمد', notes: 'ملاحظة', source: 'rep', nextAction: { action: 'call' } });
      expect(res.body.lead.claimed_at).toMatch(STAMP);
      const saved = await repo(Lead).findOneByOrFail({ id: res.body.lead.id });
      expect(saved).toMatchObject({ company_id: ids.A, owner_user_id: ids.repA1, source: 'manual_rep', status: 'new' });
      expect(saved.claimed_at).toBeInstanceOf(Date);
      expect(saved.first_claimed_at).toBeInstanceOf(Date);
      expect(saved.campaign_id).toBe(ids.srcA1); // the doctor's existing campaign
      expect(await repo(LeadPhone).countBy({ company_id: ids.A, lead_id: saved.id })).toBe(1); // its canonical number row
    });

    it('creates the doctor\'s manual source when the doctor has none, and uses a chosen linked doctor', async () => {
      const res = await api.post('repA1', '/leads', { name: 'عند الدكتورة', phone: newPhone(), doctorId: mob.docA2 });
      expect(res.status).toBe(201);
      expect(res.body.lead.doctorId).toBe(mob.docA2);
      const src = await repo(Campaign).findOneByOrFail({ doctor_id: ids.docA2 });
      expect(src).toMatchObject({ company_id: ids.A, name: 'إدخال يدوي' });
    });

    it('a rep in more than one campaign must pick the campaign the client goes into', async () => {
      // the test before gave repA1 a second campaign (the manual one of the other doctor)
      const res = await api.post('repA1', '/leads', { name: 'x', phone: newPhone() });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('اختر الحملة التي يتبعها العميل');
    });

    it('canonicalises numbers typed into free text and the WhatsApp line', async () => {
      const res = await api.post('repA1', '/leads', { campaignId: ids.srcA1, name: 'نص', phone: 'ده رقمي 010 3555 6677', whatsappPhone: '+20 112 345 6789' });
      expect(res.status).toBe(201);
      expect(res.body.lead).toMatchObject({ phone: '01035556677', whatsappPhone: '01123456789' });
    });

    it('a client added while on the line is given a result at once: the call is the contact before the log has it', async () => {
      // results are held to the working hours; this one runs whatever the hour
      for (const [key, value] of [['claim_open_hour', '0'], ['claim_close_hour', '24']]) await repo(CompanySetting).save({ company_id: ids.A, key, value } as any);
      const add = (extra: object) => api.post('repA1', '/leads', { campaignId: ids.srcA1, name: 'متصل', phone: newPhone(), ...extra });
      const res = await add({ fromCall: true });
      expect(res.status).toBe(201);
      const saved = await repo(Lead).findOneByOrFail({ id: res.body.lead.id });
      expect(saved).toMatchObject({ owner_user_id: ids.repA1, status: 'new', client_contact_via: 'called_in' });
      expect((await api.post('repA1', '/call-results', { leadId: saved.id, outcome: 'interested' })).status).toBe(201);
      expect((await repo(Lead).findOneByOrFail({ id: saved.id })).status).toBe('interested');
      // a lead added without the call still needs its proof
      const plain = await add({});
      expect((await api.post('repA1', '/call-results', { leadId: plain.body.lead.id, outcome: 'interested' })).body.code).toBe('NEEDS_REAL_CALL');
    });

    it.each([
      [{ phone: '01011112222' }, 400, 'أدخل اسم العميل'],
      [{ name: 'x', phone: 'abc' }, 400, 'رقم الهاتف غير صحيح: رقم مصري مثل 01xxxxxxxxx أو رقم دولي بمفتاح الدولة مثل +966…'],
      [{ name: 'x', phone: '01011112222', whatsappPhone: '123' }, 400, 'رقم الواتساب غير صحيح'],
    ])('rejects %j with the legacy message', async (body, status, error) => {
      const res = await api.post('repA1', '/leads', body);
      expect(res.status).toBe(status);
      expect(res.body.error).toBe(error);
    });

    it('offers every campaign and active doctor of the company, the rep\'s own first, and nothing of another company', async () => {
      const off = await f.mkDoctor(ids.A, 'د. متوقف', { active: false });
      const offCampaign = await f.mkCampaign(ids.A, off, 'Campaign stopped doctor');
      const mine = (await api.get('repA1', '/my/add-targets')).body;
      expect(mine.campaigns[0].mine).toBe(true);
      expect(mine.campaigns.find((c: any) => c.id === ids.srcDoc3)).toMatchObject({ name: 'Campaign unlinked doctor', doctorId: mob.docA3, doctorName: 'د. غير مربوط', mine: false });
      const none = (await api.get('repA2', '/my/add-targets')).body; // linked to nothing
      expect(none.campaigns.map((c: any) => c.id).sort()).toEqual(mine.campaigns.map((c: any) => c.id).sort());
      expect(none.campaigns.every((c: any) => !c.mine)).toBe(true);
      expect(none.campaigns.some((c: any) => [offCampaign, ids.srcB].includes(c.id))).toBe(false);
      expect(none.doctors.map((d: any) => d.id).sort()).toEqual([mob.docA1, mob.docA2, mob.docA3].sort());
      // what the rep is linked to is as it was
      expect((await api.get('repA2', '/my/campaigns')).body.campaigns).toEqual([]);
    });

    it('a rep linked to nothing adds into any campaign, under any doctor, then opens, edits and books the lead', async () => {
      const add = (extra: object) => api.post('repA2', '/leads', { name: 'غير مرتبط', phone: newPhone(), ...extra });
      const res = await add({ campaignId: ids.srcDoc3, forBooking: true });
      expect(res.status).toBe(201);
      expect(res.body.lead).toMatchObject({ doctorId: mob.docA3 });
      const id = res.body.lead.id;
      expect(await repo(Lead).findOneByOrFail({ id })).toMatchObject({ owner_user_id: ids.repA2, campaign_id: ids.srcDoc3, doctor_id: null });
      expect((await api.get('repA2', `/leads/${id}`)).status).toBe(200);
      expect((await api.get('repA2', '/leads')).body.leads.map((l: any) => l.id)).toContain(id);
      expect((await api.patch('repA2', `/leads/${id}`, { notes: 'ملاحظة' })).status).toBe(200);
      const at = new Date(Date.now() + 3 * DAY).toISOString().slice(0, 10);
      const booked = await api.post('repA2', '/bookings', { leadId: id, caseName: 'حالة', scheduledFor: `${at}T16:00` });
      expect([booked.status, booked.body.error]).toEqual([201, undefined]);

      // another doctor than the campaign's: the lead is that doctor's, in the campaign picked
      const other = await add({ campaignId: ids.srcA1, doctorId: mob.docA3 });
      expect(other.status).toBe(201);
      expect(other.body.lead).toMatchObject({ doctorId: mob.docA3, doctorName: 'د. غير مربوط' });
      expect(await repo(Lead).findOneByOrFail({ id: other.body.lead.id })).toMatchObject({ campaign_id: ids.srcA1, doctor_id: ids.docA3 });

      // a doctor alone: their latest campaign
      expect(await repo(Lead).findOneByOrFail({ id: (await add({ doctorId: mob.docA3 })).body.lead.id })).toMatchObject({ campaign_id: ids.srcDoc3, doctor_id: null });
    });

    it('a colleague\'s number added into a campaign the rep is not linked to is the rep\'s new version', async () => {
      const phone = newPhone();
      const first = await f.mkLead(ids.A, ids.srcA1, 'v1', { phone, owner_user_id: ids.repA1, claimed_at: hours(2), first_claimed_at: hours(2) });
      for (const [body, campaign] of [[{ campaignId: ids.srcDoc3 }, ids.srcDoc3], [{ campaignId: ids.srcA1, doctorId: mob.docA2 }, ids.srcA1]] as const) {
        const res = await api.post('repA2', '/leads', { name: 'v', phone, ...body });
        expect(res.status).toBe(201);
        expect(res.body.version).toBe(true);
        expect(await repo(Lead).findOneByOrFail({ id: res.body.lead.id })).toMatchObject({ owner_user_id: ids.repA2, campaign_id: campaign, root_lead_id: Number(first.id) });
      }
      expect((await repo(Lead).findOneByOrFail({ id: first.id })).owner_user_id).toBe(ids.repA1);
    });

    it('refuses a campaign or doctor that is not the company\'s, and asks for one when none is sent', async () => {
      const add = (extra: object) => api.post('repA2', '/leads', { name: 'x', phone: newPhone(), ...extra });
      for (const [extra, error] of [
        [{ campaignId: ids.srcB }, 'الحملة غير موجودة أو متوقفة'],
        [{ campaignId: 987654 }, 'الحملة غير موجودة أو متوقفة'],
        [{ doctorId: mob.docB }, 'الطبيب غير موجود أو متوقف'],
        [{ campaignId: ids.srcA1, doctorId: mob.docB }, 'الطبيب غير موجود أو متوقف'],
        [{}, 'اختر الحملة التي يتبعها العميل؛ إن لم تظهر لك فحدّث التطبيق'],
      ] as const) {
        const res = await add(extra);
        expect([res.status, res.body.error]).toEqual([400, error]);
      }
    });

    it('a duplicate number is a 409 that says whose it is, whichever number column or spelling matched', async () => {
      const own = await row('own');
      const mineDup = await api.post('repA1', '/leads', { campaignId: ids.srcA1, name: 'dup', phone: own.phone.replace(/^0/, '+20') });
      expect(mineDup.status).toBe(409);
      expect(mineDup.body).toMatchObject({ error: 'الرقم موجود لديك باسم "own"', leadId: mob.own, leadName: 'own', mine: true, ownerName: 'repA1' });

      const colleague = await row('colleague');
      const theirs = await api.post('repA1', '/leads', { campaignId: ids.srcA1, name: 'dup', phone: colleague.phone });
      expect(theirs.status).toBe(409);
      expect(theirs.body).toMatchObject({ error: 'الرقم موجود كليد باسم "colleague" مع repA2 في الحملة نفسها', mine: false, ownerName: 'repA2', leadId: mob.colleague });

      const byWhatsapp = await api.post('repA1', '/leads', { campaignId: ids.srcA1, name: 'dup', phone: '01512345678' }); // own lead's WhatsApp line
      expect(byWhatsapp.status).toBe(409);
      expect(byWhatsapp.body.leadId).toBe(mob.own);

      const free = await row('orphan');
      const pool = await api.post('repA1', '/leads', { campaignId: ids.srcA1, name: 'dup', phone: free.phone });
      // nobody holds it: the rep who reached the person gets it (that lead in the same campaign, else the person's next version)
      expect(pool.status).toBe(201);
      expect(pool.body).toMatchObject({ ok: true, existed: true });
      expect(pool.body.lead.phone).toBe(free.phone);
    });

    it('a colleague\'s number for another service is the rep\'s new version, booked at once; the first stays with the colleague', async () => {
      const [ortho, implants] = [await f.mkService(ids.A, 'تقويم'), await f.mkService(ids.A, 'زراعة')];
      const phone = newPhone();
      const first = await f.mkLead(ids.A, ids.srcA1, 'v1', { phone, service_id: ortho, owner_user_id: ids.repA2, claimed_at: hours(2), first_claimed_at: hours(2), status: 'interested' });
      const add = (serviceId: number, forBooking = true) => api.post('repA1', '/leads', { campaignId: ids.srcA1, serviceId, name: 'عميل واتساب', phone, forBooking });

      expect((await add(ortho, false)).status).toBe(409); // the same campaign and service, with a colleague

      const res = await add(implants);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ ok: true, existed: true, version: true });
      const v2 = await repo(Lead).findOneByOrFail({ id: res.body.lead.id });
      expect(v2).toMatchObject({ version: 2, root_lead_id: Number(first.id), campaign_id: ids.srcA1, service_id: implants, owner_user_id: ids.repA1, client_contact_via: 'added_for_booking' });
      expect(await repo(Lead).findOneByOrFail({ id: first.id })).toMatchObject({ owner_user_id: ids.repA2, status: 'interested', service_id: ortho });

      // sent again: the version already made, not a third
      expect((await add(implants)).body.lead.id).toBe(Number(v2.id));
      expect(await repo(Lead).countBy({ company_id: ids.A, phone })).toBe(2);
    });

    it('a colleague\'s number in the same campaign and service, added to be booked: a new version, the first untouched', async () => {
      const phone = newPhone();
      const first = await f.mkLead(ids.A, ids.srcA1, 'held', { phone, owner_user_id: ids.repA2, claimed_at: hours(2), first_claimed_at: hours(2) });
      const add = (forBooking: boolean) => api.post('repA1', '/leads', { campaignId: ids.srcA1, name: 'للحجز', phone, forBooking });
      expect((await add(false)).status).toBe(409);
      const res = await add(true);
      expect(res.status).toBe(201);
      expect(res.body.version).toBe(true);
      expect(await repo(Lead).findOneByOrFail({ id: res.body.lead.id })).toMatchObject({ version: 2, owner_user_id: ids.repA1, campaign_id: ids.srcA1 });
      expect((await repo(Lead).findOneByOrFail({ id: first.id })).owner_user_id).toBe(ids.repA2);
    });

    it('the same number in another company is not a duplicate', async () => {
      const other = await row('otherCo');
      const res = await api.post('repA1', '/leads', { campaignId: ids.srcA1, name: 'same number elsewhere', phone: other.phone });
      expect(res.status).toBe(201);
      expect(JSON.stringify(res.body)).not.toContain('B Secret Lead');
    });

    it('concurrent creation of one number makes exactly one lead', async () => {
      const phone = newPhone();
      const rs = await Promise.all([1, 2, 3, 4].map(() => api.post('repA1', '/leads', { campaignId: ids.srcA1, name: 'race', phone })));
      expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
      expect(rs.filter((r) => r.status === 409)).toHaveLength(3);
      expect(await repo(LeadPhone).countBy({ company_id: ids.A, phone_key: phone })).toBe(1);
      expect(await repo(Lead).countBy({ company_id: ids.A, phone })).toBe(1);
    });

    it('clamps notes to 2000 characters', async () => {
      const res = await api.post('repA1', '/leads', { campaignId: ids.srcA1, name: 'long', phone: newPhone(), notes: 'ن'.repeat(2500) });
      expect(res.body.lead.notes).toHaveLength(2000);
    });

    it('ignores nothing it should refuse: unknown fields are rejected, so status/owner/company cannot be set', async () => {
      for (const extra of [{ status: 'booked' }, { owner_user_id: ids.repA2 }, { company_id: ids.B }, { source: 'upload' }]) {
        const res = await api.post('repA1', '/leads', { name: 'x', phone: newPhone(), ...extra });
        expect(res.status).toBe(400);
        expect(typeof res.body.error).toBe('string');
      }
    });
  });

  // ───────────────────────────── PATCH /leads/:id ─────────────────────────────
  describe('PATCH /leads/:id', () => {
    it('edits name, second contact and notes; a new second number is recorded as client contact', async () => {
      const res = await api.patch('repA1', `/leads/${mob.imported}`, { name: 'اسم جديد', altName: 'أخوها', altPhone: '01099887766', notes: 'ملاحظات جديدة' });
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.lead).toMatchObject({ name: 'اسم جديد', altName: 'أخوها', altPhone: '01099887766', notes: 'ملاحظات جديدة', clientContactVia: 'second_number' });
      expect(res.body.lead.clientContactAt).toMatch(STAMP);
    });

    it('an empty string clears a field', async () => {
      const res = await api.patch('repA1', `/leads/${mob.imported}`, { altName: '', altPhone: '', notes: '' });
      expect(res.status).toBe(200);
      expect(res.body.lead).toMatchObject({ altName: null, altPhone: null, notes: null });
    });

    it.each([
      [{}, 'لا يوجد ما يُحدَّث'],
      [{ name: '   ' }, 'لا يمكن أن يكون اسم العميل فارغًا'],
      [{ altPhone: 'zzz' }, 'الرقم الثاني غير صحيح: رقم مصري من 11 خانة أو رقم دولي بمفتاح الدولة مثل +966…'],
    ])('rejects %j', async (body, error) => {
      const res = await api.patch('repA1', `/leads/${mob.imported}`, body);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe(error);
    });

    it('the second number must differ from the lead\'s own numbers', async () => {
      const own = await row('own');
      const res = await api.patch('repA1', `/leads/${mob.own}`, { altPhone: own.phone });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('هذا رقم العميل نفسه؛ يجب أن يكون الرقم الثاني مختلفًا');
    });

    it('the contact number changes only on leads the rep added themselves, and never onto a taken number', async () => {
      const notMine = await api.patch('repA1', `/leads/${mob.imported}`, { phone: newPhone() });
      expect(notMine.status).toBe(400);
      expect(notMine.body.error).toBe('يمكن تعديل رقم الاتصال في الليدز التي أضفتها بنفسك فقط');

      const free = newPhone();
      const ok = await api.patch('repA1', `/leads/${mob.own}`, { phone: free });
      expect(ok.status).toBe(200);
      expect(ok.body.lead.phone).toBe(free);

      const taken = await row('colleague');
      const dup = await api.patch('repA1', `/leads/${mob.own}`, { phone: taken.phone });
      expect(dup.status).toBe(409);
      expect(dup.body.error).toBe('الرقم مسجّل لليد آخر');

      const bad = await api.patch('repA1', `/leads/${mob.own}`, { phone: 'nope' });
      expect(bad.status).toBe(400);
      expect(bad.body.error).toBe('الرقم غير صحيح: رقم مصري من 11 خانة أو رقم دولي بمفتاح الدولة');
    });

    it("404 for a colleague's, another company's or an unknown lead", async () => {
      for (const id of [mob.colleague, mob.otherCo, 999999]) {
        const res = await api.patch('repA1', `/leads/${id}`, { name: 'hijack' });
        expect(res.status).toBe(404);
        expect(res.body.error).toBe('لم يعد هذا الليد في قائمتك');
      }
      expect((await row('colleague')).name).toBe('colleague');
      expect((await row('otherCo')).name).toBe('B Secret Lead');
    });

    it('cannot change status, owner, company or source through a PATCH', async () => {
      for (const body of [{ status: 'booked' }, { owner_user_id: ids.repA2 }, { company_id: ids.B }, { source: 'rep' }, { whatsapp_count: 99 }]) {
        const res = await api.patch('repA1', `/leads/${mob.imported}`, body);
        expect(res.status).toBe(400);
      }
      const after = await row('imported');
      expect(after).toMatchObject({ company_id: ids.A, owner_user_id: ids.repA1, status: 'new', whatsapp_count: 0 });
    });
  });

  // ───────────────────────────── DELETE /leads/:id ─────────────────────────────
  describe('DELETE /leads/:id', () => {
    it('«deletes» a lead the rep added: it leaves the list, and stays archived with its results', async () => {
      const id = mob.delRep;
      const results = await repo(CallResult).countBy({ lead_id: ids.delRep });
      const res = await api.del('repA1', `/leads/${id}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true, id });
      expect((await repo(Lead).findOneByOrFail({ id: ids.delRep })).status).toBe('archived');
      expect(await repo(CallResult).countBy({ lead_id: ids.delRep })).toBe(results);
    });

    it('refuses a lead that has a booking, and keeps it', async () => {
      const res = await api.del('repA1', `/leads/${mob.delBooked}`);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('لدى الليد حجز فلا يمكن حذفه');
      expect(await repo(Lead).countBy({ id: ids.delBooked })).toBe(1);
    });

    it('refuses an imported lead; hides colleagues\' and other companies\' leads', async () => {
      const imported = await api.del('repA1', `/leads/${mob.delImported}`);
      expect(imported.status).toBe(400);
      expect(imported.body.error).toBe('يمكن حذف الليدز التي أضفتها بنفسك فقط');
      for (const id of [mob.colleague, mob.otherCo]) {
        const res = await api.del('repA1', `/leads/${id}`);
        expect(res.status).toBe(404);
        expect(res.body.error).toBe('لم يعد هذا الليد في قائمتك');
      }
      expect(await repo(Lead).countBy({ id: ids.delImported })).toBe(1);
      expect(await repo(Lead).countBy({ id: ids.otherCo })).toBe(1);
    });
  });

  // ───────────────────────────── POST /leads/:id/reopen ─────────────────────────────
  describe('POST /leads/:id/reopen', () => {
    it('brings my own finished lead back with its status kept (never a follow-up), keeping the start of the chase', async () => {
      const before = await row('terminal');
      const res = await api.post('repA1', `/leads/${mob.terminal}/reopen`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ ok: true, reopened: true, previousStatus: 'not_interested' });
      expect(res.body.lead).toMatchObject({ id: mob.terminal, status: 'not_interested', clientContactVia: 'callback' });
      expect(res.body.lead.whatsapp_sent_at).toBeNull();
      const after = await row('terminal');
      expect(after.first_claimed_at!.getTime()).toBe(before.first_claimed_at!.getTime()); // COALESCE: the chase started earlier
      expect(after.claimed_at!.getTime()).toBe(before.claimed_at!.getTime()); // already in the rep's hands: not a new pull
      const manual = await repo(CallResult).findBy({ lead_id: ids.terminal, kind: 'manual', outcome: 'reopened' });
      expect(manual).toHaveLength(1);
    });

    it('an open lead is just re-stamped: reopened false, status unchanged', async () => {
      const res = await api.post('repA1', `/leads/${mob.imported}/reopen`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ reopened: false, previousStatus: 'new' });
      expect(res.body.lead.status).toBe('new');
    });

    it('a lead I called that is unowned comes back to me; one that a colleague holds is a 409 naming them', async () => {
      const free = await api.post('repA1', `/leads/${mob.touchedFree}/reopen`);
      expect(free.status).toBe(200);
      expect(free.body.reopened).toBe(true);
      expect((await row('touchedFree')).owner_user_id).toBe(ids.repA1);

      const held = await api.post('repA1', `/leads/${mob.touchedOwned}/reopen`);
      expect(held.status).toBe(409);
      expect(held.body).toMatchObject({ error: 'الليد مع repA2 حاليًا؛ اطلب من المسؤول نقله إليك', ownerName: 'repA2' });
      expect((await row('touchedOwned')).owner_user_id).toBe(ids.repA2);
    });

    it('a lead held by a colleague who is no longer active can be taken back by someone who worked it', async () => {
      await repo(User).update(ids.repA2, { status: UserStatus.INACTIVE } as any);
      const res = await api.post('repA1', `/leads/${mob.touchedOwned}/reopen`);
      await repo(User).update(ids.repA2, { status: UserStatus.ACTIVE } as any);
      expect(res.status).toBe(200);
      expect((await row('touchedOwned')).owner_user_id).toBe(ids.repA1);
    });

    it('a lead I never touched is 403; another company\'s or an unknown lead does not exist', async () => {
      const stranger = await api.post('repA1', `/leads/${mob.stranger}/reopen`);
      expect(stranger.status).toBe(403);
      expect(stranger.body.error).toBe('هذا الليد ليس في سجلك');
      for (const id of [mob.otherCo, 999999]) {
        const res = await api.post('repA1', `/leads/${id}/reopen`);
        expect(res.status).toBe(404);
        expect(res.body.error).toBe('الليد غير موجود');
      }
      expect((await row('otherCo')).owner_user_id).toBe(ids.repB);
    });
  });

  // ───────────────────────────── written-contact / whatsapp-sent ─────────────────────────────
  describe('POST /leads/:id/written-contact', () => {
    it('records the client\'s written reply with the rep\'s reason', async () => {
      const res = await api.post('repA1', `/leads/${mob.nodoctor}/written-contact`, { contactedVia: ' WhatsApp ', contactNote: 'قالت هتحجز بكرة' });
      expect(res.status).toBe(200);
      expect(res.body.lead).toMatchObject({ clientContactVia: 'whatsapp' });
      expect(res.body.lead.clientContactAt).toMatch(STAMP);
      expect((await row('nodoctor')).client_contact_note).toBe('قالت هتحجز بكرة');
    });

    it('refuses a missing channel (with the way out), an unsupported one, and a missing reason', async () => {
      const none = await api.post('repA1', `/leads/${mob.nodoctor}/written-contact`, {});
      expect(none.status).toBe(400);
      expect(none.body).toMatchObject({ error: 'اختار وسيلة التواصل', contactedViaOptions: ['whatsapp'] });
      const sms = await api.post('repA1', `/leads/${mob.nodoctor}/written-contact`, { contactedVia: 'sms', contactNote: 'x' });
      expect(sms.status).toBe(400);
      expect(sms.body.error).toBe('وسيلة تواصل غير مدعومة؛ المتاح: whatsapp');
      const noNote = await api.post('repA1', `/leads/${mob.nodoctor}/written-contact`, { contactedVia: 'whatsapp' });
      expect(noNote.status).toBe(400);
      expect(noNote.body.error).toBe('اكتب ملخصًا قصيرًا لما قاله العميل');
    });

    it('trims the note to 300 characters; a colleague\'s or another company\'s lead is 404', async () => {
      const long = await api.post('repA1', `/leads/${mob.imported}/written-contact`, { contactedVia: 'whatsapp', contactNote: 'ن'.repeat(400) });
      expect(long.status).toBe(200);
      expect((await row('imported')).client_contact_note).toHaveLength(300);
      for (const id of [mob.colleague, mob.otherCo]) {
        expect((await api.post('repA1', `/leads/${id}/written-contact`, { contactedVia: 'whatsapp', contactNote: 'x' })).status).toBe(404);
      }
      expect((await row('colleague')).client_contact_at).toBeNull();
    });
  });

  describe('POST /leads/:id/whatsapp-sent', () => {
    it('counts the send and stamps it; concurrent taps are all counted', async () => {
      const before = (await row('nodoctor')).whatsapp_count;
      const one = await api.post('repA1', `/leads/${mob.nodoctor}/whatsapp-sent`);
      expect(one.status).toBe(200);
      expect(one.body).toMatchObject({ ok: true, whatsappCount: before + 1 });
      expect(one.body.whatsappSentAt).toMatch(STAMP);
      await Promise.all([1, 2, 3].map(() => api.post('repA1', `/leads/${mob.nodoctor}/whatsapp-sent`)));
      expect((await row('nodoctor')).whatsapp_count).toBe(before + 4);
    });

    it("404 for a colleague's or another company's lead, which stay untouched", async () => {
      for (const label of ['colleague', 'otherCo']) {
        const before = (await row(label)).whatsapp_count;
        expect((await api.post('repA1', `/leads/${mob[label]}/whatsapp-sent`)).status).toBe(404);
        expect((await row(label)).whatsapp_count).toBe(before);
      }
    });
  });

  // ───────────────────────────── messages ─────────────────────────────
  describe('GET /leads/:id/doctor-messages', () => {
    it("renders the lead's own doctor's messages in order, with visible blanks for an unbooked appointment", async () => {
      const res = await api.get('repA1', `/leads/${mob.own}/doctor-messages`);
      expect(res.status).toBe(200);
      expect(res.body.doctorId).toBe(mob.docA1);
      expect(res.body.doctorName).toBe('د. أحمد');
      expect(res.body.messages.map((m: any) => m.title)).toEqual(['ترحيب', 'ثانياً']);
      const first = res.body.messages[0];
      expect(Number.isInteger(first.id)).toBe(true);
      expect(first.text).toBe(`أهلاً own مع د. أحمد يوم [اليوم] [التاريخ] الساعة [الساعة]`);
      expect(first.whatsappUrl.startsWith('https://wa.me/201512345678?text=')).toBe(true); // the WhatsApp line, international
      expect(decodeURIComponent(first.whatsappUrl.split('?text=')[1])).toBe(first.text);
    });

    it("never includes another doctor's or another company's messages", async () => {
      const res = await api.get('repA1', `/leads/${mob.own}/doctor-messages`);
      expect(JSON.stringify(res.body)).not.toMatch(/Other doctor|should not appear|B secret/);
    });

    it('a doctor with no messages gets an empty list; a colleague\'s lead is 404', async () => {
      const none = await api.get('repA1', `/leads/${mob.nodoctor}/doctor-messages`);
      expect(none.status).toBe(200);
      expect(none.body).toEqual({ doctorId: mob.docA3, doctorName: 'د. غير مربوط', messages: [] });
      const other = await api.get('repA1', `/leads/${mob.colleague}/doctor-messages`);
      expect(other.status).toBe(404);
      expect(other.body.error).toBe('لم يعد هذا الليد في قائمتك');
    });
  });

  describe('GET /leads/:id/message/:key', () => {
    it('renders the shipped default template with the lead\'s data and a chat link', async () => {
      const res = await api.get('repA1', `/leads/${mob.own}/message/booking_summary`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ key: 'booking_summary', label: 'ملخص الحجز (للنسخ)' });
      expect(res.body.text).toContain('اسم العميل: own');
      expect(res.body.text).toContain('الحملة: '); // the summary names the campaign, not the doctor
      expect(res.body.text).toContain('الموظف: repA1');
      expect(res.body.text).not.toContain('{{');
      expect(res.body.whatsappUrl).toContain('https://wa.me/201512345678?text=');
    });

    it("a company's own wording beats the default, and another company's never applies", async () => {
      const a = await api.get('repA1', `/leads/${mob.own}/message/whatsapp_followup`);
      expect(a.body).toMatchObject({ label: 'متابعة A', text: 'تخصيص A: own' });
      const defaults = await api.get('repA1', `/leads/${mob.own}/message/reminder_call_script`);
      expect(defaults.body.label).toBe('نص مكالمة التذكير');
      const b = await api.get('repB', `/leads/${mob.otherCo}/message/whatsapp_followup`);
      expect(b.body.text).toBe('تخصيص B السري');
      expect(JSON.stringify(a.body)).not.toContain('السري');
    });

    it('404 for an unknown template or someone else\'s lead', async () => {
      const unknown = await api.get('repA1', `/leads/${mob.own}/message/no_such_template`);
      expect(unknown.status).toBe(404);
      expect(unknown.body.error).toBe('القالب غير موجود');
      expect((await api.get('repA1', `/leads/${mob.colleague}/message/booking_summary`)).status).toBe(404);
      expect((await api.get('repA1', `/leads/${mob.otherCo}/message/booking_summary`)).status).toBe(404);
    });
  });

  // ───────────────────────────── rules that apply to every route ─────────────────────────────
  describe('auth and subscription rules', () => {
    it('an expired company is blocked on every write with the legacy-shaped 402', async () => {
      const calls = [
        () => api.post('repX', '/leads', { name: 'x', phone: newPhone() }),
        () => api.patch('repX', `/leads/${mob.own}`, { name: 'x' }),
        () => api.del('repX', `/leads/${mob.own}`),
        () => api.post('repX', `/leads/${mob.own}/reopen`),
        () => api.post('repX', `/leads/${mob.own}/written-contact`, { contactedVia: 'whatsapp', contactNote: 'x' }),
        () => api.post('repX', `/leads/${mob.own}/whatsapp-sent`),
        () => api.get('repX', `/leads/${mob.own}/doctor-messages`),
        () => api.get('repX', `/leads/${mob.own}/message/booking_summary`),
      ];
      for (const call of calls) {
        const res = await call();
        expect(res.status).toBe(402);
        expect(res.body.code).toBe('SUBSCRIPTION_EXPIRED');
        expect(typeof res.body.error).toBe('string');
      }
      expect((await row('own')).name).toBe('own');
    });

    it('every route needs a token', async () => {
      const unauth = [
        () => h.http().post('/api/mobile/leads').send({}),
        () => h.http().patch(`/api/mobile/leads/${mob.own}`).send({}),
        () => h.http().delete(`/api/mobile/leads/${mob.own}`),
        () => h.http().post(`/api/mobile/leads/${mob.own}/reopen`).send({}),
        () => h.http().post(`/api/mobile/leads/${mob.own}/written-contact`).send({}),
        () => h.http().post(`/api/mobile/leads/${mob.own}/whatsapp-sent`).send({}),
        () => h.http().get(`/api/mobile/leads/${mob.own}/doctor-messages`),
        () => h.http().get(`/api/mobile/leads/${mob.own}/message/booking_summary`),
      ];
      for (const call of unauth) expect((await call()).status).toBe(401); // one at a time: each supertest call opens its own listener
    });
  });
});
