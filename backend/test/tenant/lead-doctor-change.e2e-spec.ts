/**
 * «تغيير الطبيب» (the person's ask 2026-12-29): a client registered for one doctor wants another, and the rep moves them from
 * inside the lead. The lead becomes the new doctor's everywhere and is booked with that doctor; an appointment with the
 * earlier doctor is cancelled, and a visit already made stays with the doctor it was with.
 */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { Subscription, SubscriptionStatus } from '../../src/modules/subscriptions/entities/subscription.entity';
import { Plan } from '../../src/modules/plans/entities/plan.entity';
import { PlanPrice, PriceInterval } from '../../src/modules/plan-prices/entities/plan-price.entity';

const DAY = 864e5;

describe('Moving a client to another doctor («تغيير الطبيب»)', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let f: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const repo = (e: any) => h.db.getRepository(e);
  const day = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

  const mkLead = async (name: string, extra: Record<string, any> = {}, campaign = ids.camp) => {
    const then = new Date(Date.now() - 2 * DAY);
    const l = await f.mkLead(ids.co, campaign, name, { status: 'interested', owner_user_id: ids.rep, claimed_at: then, first_claimed_at: then, client_contact_at: new Date(), client_contact_via: 'whatsapp', ...extra });
    return Number(l.id);
  };
  const mkBooking = async (leadId: number, status: string, at: Date) =>
    Number((await repo(Booking).save(repo(Booking).create({ company_id: ids.co, lead_id: leadId, booked_by_user_id: ids.rep, reminder_owner_user_id: ids.rep, contacted_at: new Date(), scheduled_for: at, status } as any))).id);
  const change = (leadId: number, doctorId: unknown, who = 'rep') => h.post(who, `/mobile/leads/${leadId}/doctor`, { doctorId });
  const leadRow = (id: number): Promise<any> => repo(Lead).findOneBy({ id });

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    f = mobileFixtures(h);
    const plan = await repo(Plan).save({ name: 'P', slug: `p-${Date.now()}`, is_active: true } as any);
    const price = await repo(PlanPrice).save({ plan_id: plan.id, amount: 1, currency: 'EGP', interval: PriceInterval.MONTH, is_active: true } as any);
    const mkCo = async (name: string) => {
      const co = (await repo(Company).save(repo(Company).create({ name, status: 'active' } as any))) as any;
      await repo(Subscription).save({ company_id: co.id, plan_price_id: price.id, starts_at: new Date(), status: SubscriptionStatus.ACTIVE, current_period_end: new Date(Date.now() + 30 * DAY) } as any);
      return co.id;
    };
    ids.co = await mkCo('Doctors Co');
    const other = await mkCo('Other Co');
    for (const [k, role] of [['rep', 'sales'], ['colleague', 'sales'], ['boss', 'owner']] as const) {
      ids[k] = (await h.mkUser(k, `dc-${k}@t.test`, ids.co, role)).id;
      await h.db.query('UPDATE company_memberships SET created_at = ? WHERE user_id = ?', [new Date(Date.now() - 30 * DAY), ids[k]]);
      h.tokenFor(k, ids[k]);
    }
    ids.mostafa = await f.mkDoctor(ids.co, 'د. مصطفى');
    ids.abdallah = await f.mkDoctor(ids.co, 'د. عبدالله', { city: 'طنطا', work_start: '12:00', work_end: '18:00' });
    ids.stopped = await f.mkDoctor(ids.co, 'د. متوقف', { active: false });
    ids.foreign = await f.mkDoctor(other, 'د. غريب');
    ids.camp = await f.mkCampaign(ids.co, ids.mostafa, 'حملة مصطفى');
    await h.db.query("UPDATE campaigns SET work_start = '09:00', work_end = '11:00' WHERE id = ?", [ids.camp]);
    await h.db.query("INSERT INTO campaign_messages (company_id, campaign_id, title, body, sort_order) VALUES (?,?,'عنوان','عيادة مصطفى',1)", [ids.co, ids.camp]);
    await h.db.query("INSERT INTO doctor_messages (company_id, doctor_id, title, body, sort_order) VALUES (?,?,'عنوان','عيادة عبدالله',1)", [ids.co, ids.abdallah]);
  });
  afterAll(async () => { await h.app?.close(); });

  it('lists the company\'s other active doctors only, and only to the rep holding the lead', async () => {
    const id = await mkLead('قائمة');
    const res = await h.get('rep', `/mobile/leads/${id}/doctor-targets`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ currentDoctorName: 'د. مصطفى', activeBookingAt: null, visited: false, doctors: [{ id: Number(ids.abdallah), name: 'د. عبدالله', city: 'طنطا' }] });
    expect((await h.get('colleague', `/mobile/leads/${id}/doctor-targets`)).status).toBe(404);
  });

  it('refuses a stopped doctor, another company\'s, the same doctor, none, or a colleague\'s lead', async () => {
    const id = await mkLead('رفض');
    for (const d of [ids.stopped, ids.foreign, ids.mostafa, undefined]) expect((await change(id, d && Number(d))).status).toBe(400);
    expect((await change(id, Number(ids.abdallah), 'colleague')).status).toBe(404);
    expect((await leadRow(id)).doctor_id).toBeNull();
  });

  it('moves the same lead, keeps its status, campaign and rep, and is booked with the new doctor', async () => {
    const id = await mkLead('ليد بسيط');
    const res = await change(id, Number(ids.abdallah));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, leadId: id, version: false, bookingCancelled: false, doctorName: 'د. عبدالله' });
    expect(res.body.lead).toMatchObject({ id, doctorId: Number(ids.abdallah), doctorName: 'د. عبدالله', status: 'interested', campaignName: 'حملة مصطفى' });

    // the hours and the messages are the new doctor's, not the campaign's
    expect((await h.get('rep', `/mobile/leads/${id}/booking-load`)).body).toMatchObject({ doctorId: Number(ids.abdallah), workStart: '12:00', workEnd: '18:00' });
    const msgs = await h.get('rep', `/mobile/leads/${id}/doctor-messages`);
    expect(msgs.body.messages.map((m: any) => m.text)).toEqual(['عيادة عبدالله']);

    const book = await h.post('rep', '/mobile/bookings', { leadId: id, scheduledFor: `${day(3)} 13:00` });
    expect([200, 201]).toContain(book.status);
    const load = await h.get('rep', `/mobile/doctors/${ids.abdallah}/booking-load`);
    expect(load.body.days).toEqual([{ date: day(3), count: 1 }]);
    expect((await h.get('rep', `/mobile/doctors/${ids.mostafa}/booking-load`)).body.days).toEqual([]);

    // both stories say who moved them and between whom
    const story = await h.get('rep', `/mobile/leads/${id}/activity`);
    expect(story.body.events.find((e: any) => e.label.includes('تغيّر'))).toMatchObject({ label: 'تغيّر الدكتور من د. مصطفى إلى د. عبدالله', repName: 'rep' });
    const web = await h.get('boss', `/leads/${id}/activity`);
    expect(web.body.find((e: any) => e.kind === 'doctor_change')).toMatchObject({ from: 'د. مصطفى', to: 'د. عبدالله', by: 'rep' });
    expect((await h.get('boss', `/leads?doctor_id=${ids.abdallah}`)).body.leads.map((l: any) => l.id)).toEqual([id]);
  });

  it('moving back to the campaign\'s doctor leaves nothing on the lead', async () => {
    const id = await mkLead('رجوع');
    await change(id, Number(ids.abdallah));
    expect((await change(id, Number(ids.mostafa))).body.lead.doctorName).toBe('د. مصطفى');
    expect((await leadRow(id)).doctor_id).toBeNull();
  });

  it('cancels a standing appointment with the earlier doctor and goes back to follow-up', async () => {
    const id = await mkLead('محجوز', { status: 'booked' });
    const b = await mkBooking(id, 'scheduled', new Date(Date.now() + 5 * DAY));
    expect((await h.get('rep', `/mobile/leads/${id}/doctor-targets`)).body.activeBookingAt).toBeTruthy();
    const res = await change(id, Number(ids.abdallah));
    expect(res.body).toMatchObject({ leadId: id, version: false, bookingCancelled: true });
    expect(res.body.lead).toMatchObject({ status: 'follow_up', activeBookingId: null });
    expect((await repo(Booking).findOneBy({ id: b })).status).toBe('cancelled');
    const [ev] = await h.db.query('SELECT kind, detail FROM booking_events WHERE booking_id = ?', [b]);
    expect(ev.kind).toBe('cancelled');
    expect(JSON.parse(ev.detail)).toMatchObject({ reason: 'doctor_changed', to: 'د. عبدالله' });
  });

  it('a client who already visited becomes a new version; the visit stays with the earlier doctor', async () => {
    const id = await mkLead('كشف قبل كده', { status: 'follow_up', notes: 'يسأل عن السعر' });
    await mkBooking(id, 'no_show', new Date(Date.now() - DAY));
    await h.db.query("INSERT INTO reminders (company_id, lead_id, user_id, remind_at) VALUES (?,?,?,?)", [ids.co, id, ids.rep, new Date(Date.now() + DAY)]);
    const res = await change(id, Number(ids.abdallah));
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(true);
    const next = res.body.leadId;
    expect(next).not.toBe(id);
    expect(res.body.lead).toMatchObject({ id: next, version: 2, doctorName: 'د. عبدالله', status: 'follow_up' });
    expect(res.body.lead.registrations).toBe(1); // the rep moved them; the client did not register again
    expect(res.body.lead.notes).toContain('يسأل عن السعر');
    const old = await leadRow(id);
    expect(old).toMatchObject({ status: 'no_show', doctor_id: null, owner_user_id: ids.rep });
    const reminders: any[] = await h.db.query('SELECT lead_id FROM reminders WHERE lead_id IN (?,?)', [id, next]);
    expect(reminders.map((r) => Number(r.lead_id))).toEqual([next]);
    // tapped again on the earlier one: no third version
    expect((await change(id, Number(ids.abdallah))).status).toBe(409);
    expect((await h.get('rep', `/mobile/leads/${next}/activity`)).body.events.some((e: any) => e.label.includes('تغيّر'))).toBe(true);
  });

  it('an examined lead keeps its status, and its visit its doctor', async () => {
    const id = await mkLead('تم الكشف', { status: 'examined' });
    await mkBooking(id, 'examined', new Date(Date.now() - DAY));
    expect((await change(id, Number(ids.abdallah))).body).toMatchObject({ version: true });
    expect(await leadRow(id)).toMatchObject({ status: 'examined', doctor_id: null });
  });

  it('a several-doctor campaign\'s lead can be booked with a doctor outside its list', async () => {
    const third = await f.mkDoctor(ids.co, 'د. ثالث');
    const camp = await f.mkCampaign(ids.co, null as any, 'حملة أطباء');
    for (const d of [ids.mostafa, third]) await h.db.query('INSERT INTO campaign_doctors (company_id, campaign_id, doctor_id) VALUES (?,?,?)', [ids.co, camp, d]);
    const id = await mkLead('أطباء', {}, camp);
    expect((await change(id, Number(ids.abdallah))).body.lead).toMatchObject({ doctorName: 'د. عبدالله', needsDoctor: false });
    const list = (await h.get('rep', `/mobile/leads/${id}/booking-doctors`)).body;
    expect(list.currentDoctorId).toBe(Number(ids.abdallah));
    expect(list.doctors.map((d: any) => d.id)).toContain(Number(ids.abdallah));
    expect([200, 201]).toContain((await h.post('rep', '/mobile/bookings', { leadId: id, scheduledFor: `${day(4)} 13:00` })).status);
    expect(Number((await leadRow(id)).doctor_id)).toBe(Number(ids.abdallah));
  });
});
