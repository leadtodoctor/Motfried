/**
 * Mobile call results and reminders (/api/mobile): POST /call-results, POST/DELETE /reminders. The original's proof
 * rules: an outcome that says the client answered needs a connected call in the rep's synced log (or written
 * contact with a reason), one outcome per call with a half-hour correction, nothing while a booking stands or after
 * an examined visit, and the close only after the whole chase.
 */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { CompanySetting } from '../../src/modules/company-settings/entities/company-setting.entity';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { Booking } from '../../src/domain/history/booking.entity';
import { CallLogEntry } from '../../src/domain/history/call-log-entry.entity';
import { CallResult } from '../../src/domain/history/call-result.entity';
import { Reminder } from '../../src/domain/history/reminder.entity';
import { Subscription, SubscriptionStatus } from '../../src/modules/subscriptions/entities/subscription.entity';
import { Plan } from '../../src/modules/plans/entities/plan.entity';
import { PlanPrice, PriceInterval } from '../../src/modules/plan-prices/entities/plan-price.entity';

const DAY = 864e5;
const hours = (n: number) => new Date(Date.now() - n * 3600e3);

describe('Mobile call results and reminders (/api/mobile)', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let f: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const repo = (e: any) => h.db.getRepository(e);
  const post = (who: string, url: string, body: any = {}) => h.post(who, `/mobile${url}`, body);
  let device = 0;

  /** A held lead of `rep`, claimed two hours ago. */
  const mk = async (label: string, rep: string, extra: any = {}) => {
    const l = await f.mkLead(ids.A, ids.camp, label, { owner_user_id: ids[rep], claimed_at: hours(2), first_claimed_at: hours(2), ...extra });
    ids[label] = Number(l.id);
    return l;
  };
  /** A connected phone call from `rep` to the lead's number, a minute ago. */
  const connectedCall = async (rep: string, label: string, over: any = {}) => {
    const lead = await repo(Lead).findOneByOrFail({ id: ids[label] });
    return repo(CallLogEntry).save({
      company_id: ids.A, user_id: ids[rep], phone_number: lead.phone, direction: 'outbound', duration_seconds: 40,
      occurred_at: Date.now() - 60e3, device_call_id: ++device, lead_id: lead.id, ...over,
    });
  };
  const results = (label: string) => repo(CallResult).find({ where: { company_id: ids.A, lead_id: ids[label] }, order: { id: 'ASC' } });
  const lead = (label: string) => repo(Lead).findOneByOrFail({ id: ids[label] });

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    f = mobileFixtures(h);
    const plan = await repo(Plan).save({ name: 'P', slug: `p-${Date.now()}`, is_active: true } as any);
    const price = await repo(PlanPrice).save({ plan_id: plan.id, amount: 1, currency: 'EGP', interval: PriceInterval.MONTH, is_active: true } as any);
    const mkCo = async (name: string) => {
      const co = (await repo(Company).save(repo(Company).create({ name, status: 'active' } as any))) as any;
      await repo(Subscription).save({ company_id: co.id, plan_price_id: price.id, starts_at: new Date(), status: SubscriptionStatus.ACTIVE, current_period_end: new Date(Date.now() + 30 * DAY) } as any);
      return co;
    };
    const A = await mkCo('CR A');
    const B = await mkCo('CR B');
    Object.assign(ids, { A: A.id, B: B.id });
    for (const [k, co] of [['rep1', A], ['rep2', A], ['free', A], ['repB', B]] as const) {
      ids[k] = (await h.mkUser(k, `cr-${k}@t.test`, co.id, 'sales')).id;
      h.tokenFor(k, ids[k]);
    }
    ids.doc = await f.mkDoctor(A.id, 'د. نتيجة');
    ids.camp = await f.mkCampaign(A.id, ids.doc);
    ids.docB = await f.mkDoctor(B.id, 'Dr B');
    ids.campB = await f.mkCampaign(B.id, ids.docB);
    // the working hours are tested on their own below; everything else runs whatever the hour
    await hoursOf(A.id, 0, 24);
    await hoursOf(B.id, 0, 24);
  });
  afterAll(async () => { await h.app?.close(); });

  const hoursOf = async (company: string, open: number, close: number) => {
    for (const [key, value] of [['claim_open_hour', open], ['claim_close_hour', close]] as const) {
      const r = await repo(CompanySetting).findOne({ where: { company_id: company, key } });
      if (r) await repo(CompanySetting).update({ id: r.id }, { value: String(value) });
      else await repo(CompanySetting).save({ company_id: company, key, value: String(value) } as any);
    }
  };

  it('outside the working hours a result is refused, unless the phone recorded it inside them while offline', async () => {
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    // a window that holds neither now nor half an hour ago: before now when there is room, otherwise after it
    const [open, close] = hour >= 4 ? [hour - 4, hour - 2] : [hour + 2, hour + 3];
    await hoursOf(ids.A, open, close);
    try {
      await mk('late', 'rep1');
      const res = await post('rep1', '/call-results', { leadId: ids.late, outcome: 'no_answer' });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('OUTSIDE_WORK_HOURS');
      expect(await results('late')).toHaveLength(0);
      const list = await h.get('rep1', '/mobile/leads');
      expect(list.body.callWindow).toMatchObject({ open: false });
      if (hour >= 4) {
        const queued = await post('rep1', '/call-results', { leadId: ids.late, outcome: 'no_answer', recordedAt: new Date(Date.now() - 3 * 3600e3).toISOString() });
        expect(queued.status).toBe(201);
      }
      // an unrestricted account is never held to the hours
      await repo(CompanyMembership).update({ company_id: ids.A, user_id: ids.free }, { unrestricted: true } as any);
      await mk('lateFree', 'free');
      expect((await post('free', '/call-results', { leadId: ids.lateFree, outcome: 'no_answer' })).status).toBe(201);
      await repo(CompanyMembership).update({ company_id: ids.A, user_id: ids.free }, { unrestricted: false } as any);
    } finally {
      await hoursOf(ids.A, 0, 24);
    }
  });

  it('refuses a body without leadId and outcome, an unknown outcome and a direct "booked"', async () => {
    await mk('basic', 'rep1');
    expect((await post('rep1', '/call-results', {})).body.error).toBe('leadId and outcome required');
    expect((await post('rep1', '/call-results', { leadId: ids.basic, outcome: 'wow' })).body.error).toBe('Invalid outcome');
    const booked = await post('rep1', '/call-results', { leadId: ids.basic, outcome: 'booked' });
    expect(booked.status).toBe(400);
    expect(booked.body.error).toBe('يُسجَّل الحجز من نموذج الحجز فقط');
    expect((await post('rep1', '/call-results', { leadId: ids.basic, outcome: 'no_answer', status: 'booked' })).status).toBe(400); // the whitelist
    expect(await results('basic')).toHaveLength(0);
  });

  it('"لم يرد" needs no proof: the row, the status and the notes land together', async () => {
    const res = await post('rep1', '/call-results', { leadId: ids.basic, outcome: 'no_answer', direction: 'outbound', durationSeconds: 0, notes: '  مشغول  ' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ leadId: ids.basic, outcome: 'no_answer', reminder: null, contactedVia: null, corrected: null });
    const rows = await results('basic');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ outcome: 'no_answer', kind: 'lead', direction: 'outbound', duration_seconds: 0, user_id: ids.rep1 });
    expect(await lead('basic')).toMatchObject({ status: 'no_answer', notes: 'مشغول' });
  });

  it('a result resent with the same client request id (a lost reply, an offline queue) is stored once', async () => {
    await mk('resent', 'rep1');
    const body = { leadId: ids.resent, outcome: 'no_answer', direction: 'outbound', durationSeconds: 0, clientRequestId: 'req-0123456789abcdef' };
    const first = await post('rep1', '/call-results', body);
    expect(first.status).toBe(201);
    const again = await post('rep1', '/call-results', body);
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ id: first.body.id, leadId: ids.resent, outcome: 'no_answer', duplicate: true });
    expect(await results('resent')).toHaveLength(1);
    // an id in the wrong shape is ignored (the result goes through the usual checks), never a server error
    const unreadable = await post('rep1', '/call-results', { ...body, clientRequestId: 'no spaces allowed!' });
    expect(unreadable.status).not.toBe(500);
  });

  it('an outcome that says the client answered is refused without a connected call, with the way out attached', async () => {
    await mk('guarded', 'rep1');
    const res = await post('rep1', '/call-results', { leadId: ids.guarded, outcome: 'interested' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'NEEDS_REAL_CALL', contactedViaOptions: ['whatsapp'], contactNoteRequired: true, contactNoteMaxLength: 300 });
    expect(res.body.error).toContain('يجب الاتصال بالعميل فعليًا أولًا');
    expect(await results('guarded')).toHaveLength(0);
    expect((await lead('guarded')).status).toBe('new');
    // a ring nobody picked up is not a connected call
    await connectedCall('rep1', 'guarded', { duration_seconds: 0 });
    expect((await post('rep1', '/call-results', { leadId: ids.guarded, outcome: 'interested' })).status).toBe(400);
    // nor is a connected call of someone else, or an old one
    await connectedCall('rep2', 'guarded');
    await connectedCall('rep1', 'guarded', { occurred_at: Date.now() - 30 * 3600e3 });
    expect((await post('rep1', '/call-results', { leadId: ids.guarded, outcome: 'very_interested' })).status).toBe(400);
  });

  it('a connected call to any of the lead\'s numbers backs the outcome, recorded as a real call', async () => {
    const alt = f.newPhone();
    await mk('callOk', 'rep1', { alt_phone: alt });
    await repo(CallLogEntry).save({ company_id: ids.A, user_id: ids.rep1, phone_number: alt, direction: 'inbound', duration_seconds: 25, occurred_at: Date.now() - 5e3, device_call_id: ++device });
    const res = await post('rep1', '/call-results', { leadId: ids.callOk, outcome: 'very_interested', direction: 'inbound', durationSeconds: 25, notes: 'عايز يحجز' });
    expect(res.status).toBe(201);
    const [row] = await results('callOk');
    expect(row).toMatchObject({ outcome: 'very_interested', kind: 'lead', direction: 'inbound', duration_seconds: 25 });
    expect(await lead('callOk')).toMatchObject({ status: 'very_interested', notes: 'عايز يحجز' });
  });

  it('written contact stands in for a call: a named channel and a reason, recorded as a manual row', async () => {
    await mk('chat', 'rep1');
    const noNote = await post('rep1', '/call-results', { leadId: ids.chat, outcome: 'interested', contactedVia: 'whatsapp' });
    expect(noNote.status).toBe(400);
    expect(noNote.body.error).toBe('اكتب ملخصًا قصيرًا لما قاله العميل');
    const badChannel = await post('rep1', '/call-results', { leadId: ids.chat, outcome: 'interested', contactedVia: 'telegram', contactNote: 'x' });
    expect(badChannel.status).toBe(400);
    expect(badChannel.body.error).toContain('وسيلة تواصل غير مدعومة');

    const res = await post('rep1', '/call-results', { leadId: ids.chat, outcome: 'interested', contactedVia: 'WhatsApp', contactNote: 'قال هيجي الأسبوع الجاي', direction: 'outbound', durationSeconds: 99 });
    expect(res.status).toBe(201);
    expect(res.body.contactedVia).toBe('whatsapp');
    const [row] = await results('chat');
    expect(row).toMatchObject({ outcome: 'interested', kind: 'manual', direction: null, duration_seconds: null });
    const l = await lead('chat');
    expect(l).toMatchObject({ status: 'interested', client_contact_via: 'whatsapp', client_contact_note: 'قال هيجي الأسبوع الجاي' });
    expect(l.client_contact_at).toBeInstanceOf(Date);
    // that one recorded reply is evidence for the next guarded outcome for 24 hours - still no phone call is added
    const again = await post('rep1', '/call-results', { leadId: ids.chat, outcome: 'not_interested' });
    expect(again.status).toBe(201);
    expect((await results('chat')).map((r) => r.kind)).toEqual(['manual', 'manual']);
  });

  it('the client reaching out (a second number saved) opens guarded outcomes as manual rows', async () => {
    await mk('reached', 'rep1', { client_contact_at: hours(1), client_contact_via: 'second_number' });
    const res = await post('rep1', '/call-results', { leadId: ids.reached, outcome: 'interested' });
    expect(res.status).toBe(201);
    expect((await results('reached'))[0].kind).toBe('manual');
  });

  it('an unrestricted account is not asked for the evidence, and what it records without a call is manual', async () => {
    await repo(CompanyMembership).update({ company_id: ids.A, user_id: ids.free }, { unrestricted: true });
    await mk('freeLead', 'free');
    const res = await post('free', '/call-results', { leadId: ids.freeLead, outcome: 'interested' });
    expect(res.status).toBe(201);
    expect((await results('freeLead'))[0]).toMatchObject({ kind: 'manual', outcome: 'interested' });
  });

  it('a follow-up carries its promise in one transaction; the promise moves rather than doubles', async () => {
    await mk('promise', 'rep1');
    await connectedCall('rep1', 'promise');
    const when = new Date(Date.now() + 2 * DAY).toISOString();
    const res = await post('rep1', '/call-results', { leadId: ids.promise, outcome: 'follow_up', remindAt: when });
    expect(res.status).toBe(201);
    expect(res.body.reminder).toMatchObject({ updated: false });
    expect(res.body.reminder.remindAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    const rows = await repo(Reminder).find({ where: { company_id: ids.A, lead_id: ids.promise } });
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(ids.rep1);
    expect(Math.abs(rows[0].remind_at.getTime() - Date.parse(when))).toBeLessThan(1500);

    await mk('remWrong', 'rep1');
    expect((await post('rep1', '/call-results', { leadId: ids.remWrong, outcome: 'no_answer', remindAt: when })).body.error).toBe('موعد التذكير متاح مع نتيجة «متابعة لاحقة» فقط');
    await mk('badTime', 'rep1');
    await connectedCall('rep1', 'badTime');
    const bad = await post('rep1', '/call-results', { leadId: ids.badTime, outcome: 'follow_up', remindAt: 'tomorrow-ish' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('يجب أن يكون موعد التذكير تاريخًا ووقتًا صحيحين');
    expect(await results('badTime')).toHaveLength(0); // nothing half-written
  });

  it('one outcome per call: the same answer twice is refused, a different one inside half an hour corrects the row', async () => {
    await mk('twice', 'rep1');
    await connectedCall('rep1', 'twice');
    const first = await post('rep1', '/call-results', { leadId: ids.twice, outcome: 'follow_up', remindAt: new Date(Date.now() + DAY).toISOString() });
    expect(first.status).toBe(201);
    const same = await post('rep1', '/call-results', { leadId: ids.twice, outcome: 'follow_up' });
    expect(same.status).toBe(400);
    expect(same.body.code).toBe('NEEDS_NEW_CALL');
    expect(same.body.error).toContain('اتصل به مرة أخرى قبل تسجيل نتيجة جديدة');

    const fix = await post('rep1', '/call-results', { leadId: ids.twice, outcome: 'interested' });
    expect(fix.status).toBe(201);
    expect(fix.body.corrected).toBe('follow_up');
    const rows = await results('twice');
    expect(rows).toHaveLength(1);
    expect(rows[0].outcome).toBe('interested');
    expect((await lead('twice')).status).toBe('interested');
    expect(await repo(Reminder).countBy({ company_id: ids.A, lead_id: ids.twice })).toBe(0); // the promise made under the old answer is withdrawn

    // a second real call lets a second outcome stand
    await connectedCall('rep1', 'twice', { occurred_at: Date.now() - 1000 });
    expect((await post('rep1', '/call-results', { leadId: ids.twice, outcome: 'follow_up' })).status).toBe(201);
    expect(await results('twice')).toHaveLength(2);
  });

  it('a correction older than half an hour is refused as a call nobody made', async () => {
    await mk('stale', 'rep1');
    await connectedCall('rep1', 'stale');
    await f.mkResult(ids.A, ids.stale, ids.rep1, 'no_answer', new Date(Date.now() - 40 * 60e3));
    const res = await post('rep1', '/call-results', { leadId: ids.stale, outcome: 'interested' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('NEEDS_NEW_CALL');
  });

  it('a lead with a live booking is the reminder call\'s territory; an examined visit is chased from its own card', async () => {
    await mk('booked', 'rep1', { status: 'booked' });
    await repo(Booking).save({ company_id: ids.A, lead_id: ids.booked, booked_by_user_id: ids.rep1, reminder_owner_user_id: ids.rep1, contacted_at: new Date(), scheduled_for: new Date(Date.now() + DAY), status: 'scheduled' } as any);
    const live = await post('rep1', '/call-results', { leadId: ids.booked, outcome: 'no_answer' });
    expect(live.status).toBe(400);
    expect(live.body.error).toBe('لدى الليد حجز نشط؛ ألغِه أولًا أو استخدم مكالمة التذكير');

    await mk('seen', 'rep1', { status: 'examined' });
    await repo(Booking).save({ company_id: ids.A, lead_id: ids.seen, booked_by_user_id: ids.rep1, reminder_owner_user_id: ids.rep1, contacted_at: hours(30), scheduled_for: hours(5), status: 'examined' } as any);
    const seen = await post('rep1', '/call-results', { leadId: ids.seen, outcome: 'no_answer' });
    expect(seen.status).toBe(400);
    expect(seen.body.error).toContain('تم الكشف على العميل');

    // a no-show is still to be brought in, and a cancelled booking blocks nothing
    await mk('noshow', 'rep1', { status: 'no_show' });
    await repo(Booking).save({ company_id: ids.A, lead_id: ids.noshow, booked_by_user_id: ids.rep1, reminder_owner_user_id: ids.rep1, contacted_at: hours(30), scheduled_for: hours(5), status: 'no_show' } as any);
    expect((await post('rep1', '/call-results', { leadId: ids.noshow, outcome: 'no_answer' })).status).toBe(201);
  });

  it('"تعذّر الوصول" is refused until the whole chase is done, in the words the app shows', async () => {
    await mk('chase', 'rep1');
    const res = await post('rep1', '/call-results', { leadId: ids.chase, outcome: 'unreachable' });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('لا يمكن إغلاق الليد بعد');
    expect(res.body.closeReason).toEqual(expect.any(String));
    expect(await results('chase')).toHaveLength(0);

    // an unrestricted account may close it
    await mk('chaseFree', 'free');
    expect((await post('free', '/call-results', { leadId: ids.chaseFree, outcome: 'unreachable' })).status).toBe(201);
    expect((await lead('chaseFree')).status).toBe('unreachable');
  });

  it('only the rep\'s own lead resolves: a colleague\'s, another company\'s and a missing one are all "not found"', async () => {
    await mk('colleague', 'rep2');
    const other = await f.mkLead(ids.B, ids.campB, 'B lead', { owner_user_id: ids.repB, claimed_at: hours(1), first_claimed_at: hours(1) });
    for (const leadId of [ids.colleague, Number(other.id), 99999999]) {
      const res = await post('rep1', '/call-results', { leadId, outcome: 'no_answer' });
      expect(res.status).toBe(404);
    }
    expect(await results('colleague')).toHaveLength(0);
    expect((await repo(Lead).findOneByOrFail({ id: other.id })).status).toBe('new');
  });

  describe('reminders', () => {
    it('refuses a promise without the evidence, and with an unreadable time', async () => {
      await mk('rem', 'rep1');
      const when = new Date(Date.now() + DAY).toISOString();
      const nope = await post('rep1', '/reminders', { leadId: ids.rem, remindAt: when });
      expect(nope.status).toBe(400);
      expect(nope.body.code).toBe('NEEDS_REAL_CALL');
      expect((await post('rep1', '/reminders', { leadId: ids.rem })).body.error).toBe('leadId and remindAt required');
      expect((await post('rep1', '/reminders', { leadId: ids.rem, remindAt: 'soon' })).body.error).toBe('يجب أن يكون موعد التذكير تاريخًا ووقتًا صحيحين');
      expect(await repo(Reminder).countBy({ company_id: ids.A, lead_id: ids.rem })).toBe(0);
    });

    it('a promise made after a real call is saved, then moved (not doubled), and carries a chat as evidence too', async () => {
      await connectedCall('rep1', 'rem');
      const first = await post('rep1', '/reminders', { leadId: ids.rem, remindAt: new Date(Date.now() + DAY).toISOString() });
      expect(first.status).toBe(201);
      expect(first.body).toMatchObject({ leadId: ids.rem, updated: false, contactedVia: null });
      const moved = await post('rep1', '/reminders', { leadId: ids.rem, remindAt: new Date(Date.now() + 3 * DAY).toISOString() });
      expect(moved.status).toBe(201);
      expect(moved.body).toMatchObject({ id: first.body.id, updated: true });
      expect(await repo(Reminder).countBy({ company_id: ids.A, lead_id: ids.rem })).toBe(1);

      await mk('remChat', 'rep1');
      const chat = await post('rep1', '/reminders', { leadId: ids.remChat, remindAt: new Date(Date.now() + DAY).toISOString(), contactedVia: 'whatsapp', contactNote: 'قال كلمني الخميس' });
      expect(chat.status).toBe(201);
      expect(chat.body.contactedVia).toBe('whatsapp');
      expect(await lead('remChat')).toMatchObject({ client_contact_via: 'whatsapp', client_contact_note: 'قال كلمني الخميس' });
    });

    it('is deleted only by its own rep, in one statement: someone else\'s reads as missing', async () => {
      const rem = await repo(Reminder).findOneByOrFail({ company_id: ids.A, lead_id: ids.rem });
      expect((await h.del('rep2', `/mobile/reminders/${rem.id}`)).status).toBe(404);
      expect((await h.del('repB', `/mobile/reminders/${rem.id}`)).status).toBe(404);
      expect(await repo(Reminder).countBy({ id: rem.id })).toBe(1);
      const ok = await h.del('rep1', `/mobile/reminders/${rem.id}`);
      expect(ok.status).toBe(200);
      expect(ok.body).toEqual({ ok: true });
      expect((await h.del('rep1', `/mobile/reminders/${rem.id}`)).body.error).toBe('التذكير غير موجود');
    });
  });
});
