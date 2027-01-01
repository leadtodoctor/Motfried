/** The owner's emails about the subscription: reminders before it ends, and a receipt for each payment. */
import { bootstrap } from './harness';
import { MailService } from '../../src/common/mail/mail.service';
import { SubscriptionMailJob } from '../../src/modules/subscriptions/subscription-mail.job';
import { Company } from '../../src/modules/companies/entities/company.entity';
import { Subscription, SubscriptionStatus } from '../../src/modules/subscriptions/entities/subscription.entity';
import { PlanPrice } from '../../src/modules/plan-prices/entities/plan-price.entity';

const DAY = 864e5;

describe('Subscription emails', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let job: SubscriptionMailJob;
  let send: jest.SpyInstance;
  let n = 0;
  const now = new Date();
  const mailsTo = (email: string) => send.mock.calls.map(([m]) => m).filter((m) => m.to === email);

  /** A company with a confirmed owner and a 30-day subscription that ends in `days`. */
  const company = async (days: number, extra: any = {}) => {
    const c = await h.mkCompany(`عيادة ${++n}`);
    const email = `sub-mail-${n}@t.test`;
    const owner = await h.mkUser(`مالك ${n}`, email, c.id, 'owner', undefined, { email_verified_at: new Date() });
    await h.db.getRepository(Company).update(c.id, { owner_user_id: owner.id });
    const sub = await h.subscribe(c.id);
    const end = new Date(now.getTime() + days * DAY);
    await h.db.getRepository(Subscription).update(sub.id, { current_period_start: new Date(end.getTime() - 30 * DAY), current_period_end: end, ...extra });
    return { id: c.id, email, sub, owner };
  };

  beforeAll(async () => {
    h = await bootstrap();
    job = h.app.get(SubscriptionMailJob, { strict: false });
    // every module that imports MailModule shares the one service
    send = jest.spyOn(h.app.get(MailService, { strict: false }), 'send').mockResolvedValue(true);
    await h.mkUser('Admin', 'sub-mail-admin@t.test', null, undefined, 'platform_admin');
    await h.login('admin', 'sub-mail-admin@t.test');
  });
  afterAll(async () => { await h.app?.close(); });
  beforeEach(() => send.mockClear());

  it('reminds the owner once per stage, and again for the next one', async () => {
    const far = await company(20);
    const near = await company(3);
    await job.sendReminders(now);
    await job.sendReminders(now);
    expect(mailsTo(far.email)).toHaveLength(0);
    expect(mailsTo(near.email)).toHaveLength(1);
    expect(mailsTo(near.email)[0].text).toContain('/billing');
    await job.sendReminders(new Date(now.getTime() + 2 * DAY));
    expect(mailsTo(near.email)).toHaveLength(2);
    await job.sendReminders(new Date(now.getTime() + 3 * DAY + 3600_000));
    expect(mailsTo(near.email)).toHaveLength(3);
    expect(mailsTo(near.email)[2].subject).toContain('انتهى');
  });

  it('two sweeps at once send one email', async () => {
    const c = await company(3);
    await Promise.all([job.sendReminders(now), job.sendReminders(now)]);
    expect(mailsTo(c.email)).toHaveLength(1);
  });

  it('tries a refused email again later, not at once', async () => {
    const c = await company(3);
    send.mockResolvedValueOnce(false);
    await job.sendReminders(now);
    await job.sendReminders(now);
    expect(mailsTo(c.email)).toHaveLength(1);
    await job.sendReminders(new Date(now.getTime() + 20 * 60_000));
    await job.sendReminders(new Date(now.getTime() + 40 * 60_000));
    expect(mailsTo(c.email)).toHaveLength(2);
  });

  it('says nothing to a company already paid past that end, one awaiting its InstaPay review, a stopped one, or an unconfirmed owner', async () => {
    const renewed = await company(3);
    const later = await h.subscribe(renewed.id);
    await h.db.getRepository(Subscription).update(later.id, { current_period_end: new Date(now.getTime() + 60 * DAY) });
    const waiting = await company(3);
    h.tokenFor('waiting', waiting.owner.id, waiting.email);
    expect((await h.post('waiting', '/billing/manual-requests', { plan_price_id: waiting.sub.plan_price_id, reference: `ref-${n}` })).status).toBe(201);
    const stopped = await company(3);
    await h.db.getRepository(Company).update(stopped.id, { status: 'suspended' as any });
    const unconfirmed = await company(3);
    await h.db.query('UPDATE users SET email_verified_at = NULL WHERE id = ?', [unconfirmed.owner.id]);
    await job.sendReminders(now);
    for (const c of [renewed, waiting, stopped, unconfirmed]) expect(mailsTo(c.email)).toHaveLength(0);
  });

  it('sends one receipt for a recorded payment, with the plan, the amount paid and the new end', async () => {
    const c = await company(2);
    const price = await h.db.getRepository(PlanPrice).findOneByOrFail({ id: c.sub.plan_price_id });
    const res = await h.post('admin', '/billing/manual-requests/record', { company_id: c.id, plan_price_id: price.id, amount: 850, method: 'cash' });
    expect(res.status).toBe(201);
    await job.sendReceipts();
    await job.sendReceipts();
    const [mail, ...rest] = mailsTo(c.email);
    expect(rest).toHaveLength(0);
    for (const part of ['Test plan', '850 ج.م', 'نقدًا', 'تاريخ الانتهاء']) expect(mail.text).toContain(part);
    // paid: the reminders of the old end stop
    await job.sendReminders(now);
    expect(mailsTo(c.email)).toHaveLength(1);
  });

  it('time given by hand has no receipt', async () => {
    const c = await company(2);
    expect((await h.post('admin', `/subscriptions/company/${c.id}/extend`, { amount: 1, unit: 'month' })).status).toBeLessThan(300);
    await job.sendReceipts();
    expect(mailsTo(c.email)).toHaveLength(0);
  });

  it('the Paymob test company still gets no email', async () => {
    send.mockRestore();
    const c = await company(3);
    await h.db.query("UPDATE users SET email = 'paymob-test@gmail.com' WHERE id = ?", [c.owner.id]);
    const mail: any = h.app.get(MailService, { strict: false });
    const resend = jest.spyOn(mail, 'resend').mockResolvedValue(true);
    process.env.RESEND_API_KEY = 'x'; process.env.EMAIL_FROM = 'a@b.test';
    try {
      await job.sendReminders(now);
      expect(resend.mock.calls.filter(([m]: any) => m.to.startsWith('paymob'))).toHaveLength(0);
    } finally {
      delete process.env.RESEND_API_KEY; delete process.env.EMAIL_FROM;
    }
  });
});
