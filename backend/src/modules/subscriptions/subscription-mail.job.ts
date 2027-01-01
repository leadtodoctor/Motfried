import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, MoreThan } from 'typeorm';
import { cairoHour } from '../../common/clock/cairo-clock';
import { MailService } from '../../common/mail/mail.service';
import { CompanyStatus } from '../companies/entities/company.entity';
import { Payment, PaymentStatus } from '../payments/entities/payment.entity';
import { Subscription, SubscriptionStatus } from './entities/subscription.entity';
import { deriveState } from './entitlement';
import { EntitlementService } from './entitlement.service';
import { receiptMail, reminderMail, reminderStage } from './subscription-mails';

const TICK_MS = 60_000;
/** Reminders go out in the day, Cairo time; a receipt goes whenever the payment is recorded. */
const DAY_FROM = 9, DAY_TO = 21;
const RECEIPT_LOOKBACK_MS = 2 * 864e5;
const MAX_ATTEMPTS = 5;
const RETRY_GAP_MS = 15 * 60_000;

/**
 * Emails a company's owner (the address the company registered with) about its subscription: that it ends in 7, 3 and
 * 1 days and that it ended, and a receipt for each payment, whichever way it was paid (Paymob, Stripe, an approved
 * InstaPay request, or one the platform admin recorded). Time given by hand («تعيين باقة», «تمديد الباقة») is no payment
 * and has no receipt. Every email has its own row in subscription_mails, so a restart or a second server sends none
 * twice, and one the mail service refused is tried again.
 */
@Injectable()
export class SubscriptionMailJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SubscriptionMailJob.name);
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly mail: MailService,
    private readonly entitlements: EntitlementService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return; // tests call the two sweeps themselves
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.busy || !this.mail.isConfigured()) return;
    this.busy = true;
    try {
      await this.sendReceipts();
      const hour = cairoHour();
      if (hour >= DAY_FROM && hour < DAY_TO) await this.sendReminders();
    } catch (e: any) {
      this.logger.error(`subscription mails failed: ${e?.message ?? e}`);
    } finally {
      this.busy = false;
    }
  }

  async sendReminders(now = new Date()): Promise<number> {
    const subs = await this.ds.getRepository(Subscription).find({
      where: { status: In([SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIALING, SubscriptionStatus.PAST_DUE, SubscriptionStatus.EXPIRED]) },
      relations: ['company', 'plan_price', 'plan_price.plan', 'provider_refs'],
    });
    const endOf = (s: Subscription) => (s.status === SubscriptionStatus.TRIALING ? s.trial_ends_at ?? s.current_period_end : s.current_period_end ?? s.trial_ends_at);
    let sent = 0;
    for (const sub of subs) {
      const end = endOf(sub);
      if (!end || sub.company?.status !== CompanyStatus.ACTIVE) continue;
      const stage = reminderStage(sub.current_period_start ?? sub.starts_at, end, now);
      if (!stage) continue;
      // another subscription of the company carries it past this one's end
      if (subs.some((o) => o !== sub && o.company_id === sub.company_id && o.status !== SubscriptionStatus.EXPIRED && (!endOf(o) || endOf(o) > end))) continue;
      // Stripe charges for the next period by itself
      if (!sub.cancel_at_period_end && sub.provider_refs?.some((r) => r.provider === 'stripe' && r.provider_subscription_id)) continue;
      // the company paid by InstaPay and waits for the review
      const [pending] = await this.ds.query("SELECT 1 FROM manual_payment_requests WHERE company_id = ? AND status = 'pending_verification' LIMIT 1", [sub.company_id]);
      if (pending) continue;

      const plan = sub.plan_price?.plan;
      const { state, graceUntil } = deriveState(sub, sub.company.status, now, this.entitlements.graceDays);
      const ok = await this.once(`${stage}:${sub.id}:${Math.floor(end.getTime() / 1000)}`, sub.company_id, now, (to) => reminderMail({
        name: to.name,
        company: sub.company.name,
        stage, end, now,
        trial: !!plan?.is_trial || sub.status === SubscriptionStatus.TRIALING,
        plan: plan?.name,
        price: sub.plan_price,
        graceUntil: state === 'past_due' ? graceUntil : undefined,
        billingUrl: this.billingUrl(),
      }));
      if (ok) sent++;
    }
    return sent;
  }

  async sendReceipts(now = new Date()): Promise<number> {
    const payments = await this.ds.getRepository(Payment).find({
      where: { status: PaymentStatus.SUCCEEDED, paid_at: MoreThan(new Date(now.getTime() - RECEIPT_LOOKBACK_MS)) },
      relations: ['subscription', 'subscription.company', 'subscription.plan_price', 'subscription.plan_price.plan'],
      order: { paid_at: 'ASC' },
    });
    let sent = 0;
    for (const p of payments) {
      const sub = p.subscription;
      if (!sub?.company || sub.status !== SubscriptionStatus.ACTIVE || !sub.current_period_end) continue;
      const ok = await this.once(`paid:${p.id}`, sub.company_id, now, (to) => receiptMail({
        name: to.name,
        company: sub.company.name,
        plan: sub.plan_price?.plan?.name,
        interval: sub.plan_price?.interval,
        amount: p.amount,
        currency: p.currency,
        provider: p.provider,
        reference: p.provider_payment_id,
        paidAt: p.paid_at,
        start: sub.current_period_start,
        end: sub.current_period_end,
        billingUrl: this.billingUrl(),
      }));
      if (ok) sent++;
    }
    return sent;
  }

  private billingUrl() {
    const base = (this.config.get<string>('PUBLIC_BASE_URL') || this.config.get<string>('FRONTEND_URL') || 'http://localhost:3000').replace(/\/+$/, '');
    return `${base}/billing`;
  }

  /** The owner's confirmed address; an owner who never confirmed theirs cannot open the dashboard either. */
  private async owner(companyId: string): Promise<{ name: string; email: string } | null> {
    const [u] = await this.ds.query(
      `SELECT u.name, u.email FROM companies c
         JOIN users u ON u.id = COALESCE(c.owner_user_id, (SELECT m.user_id FROM company_memberships m WHERE m.company_id = c.id AND m.role = 'owner' AND m.status = 'active' ORDER BY m.created_at LIMIT 1))
        WHERE c.id = ? AND u.status = 'active' AND u.email_verified_at IS NOT NULL`,
      [companyId],
    );
    return u?.email ? u : null;
  }

  /** Sends one email once: the row is claimed first, by a conditional update only one server can win. */
  private async once(key: string, companyId: string, now: Date, build: (to: { name: string; email: string }) => { subject: string; text: string; html: string }): Promise<boolean> {
    const [row] = await this.ds.query('SELECT sent_at, attempts FROM subscription_mails WHERE mail_key = ?', [key]);
    if (row && (row.sent_at || row.attempts >= MAX_ATTEMPTS)) return false;
    const to = await this.owner(companyId);
    if (!to) return false;
    await this.ds.query('INSERT IGNORE INTO subscription_mails (mail_key, company_id) VALUES (?, ?)', [key, companyId]);
    const claimed: any = await this.ds.query(
      'UPDATE subscription_mails SET attempts = attempts + 1, tried_at = ?, email = ? WHERE mail_key = ? AND sent_at IS NULL AND attempts < ? AND (tried_at IS NULL OR tried_at <= ?)',
      [now, to.email, key, MAX_ATTEMPTS, new Date(now.getTime() - RETRY_GAP_MS)],
    );
    if (!claimed?.affectedRows) return false;
    if (!(await this.mail.send({ to: to.email, ...build(to) }))) return false;
    await this.ds.query('UPDATE subscription_mails SET sent_at = ? WHERE mail_key = ?', [now, key]);
    return true;
  }
}
