/**
 * Creates the founding company: the first company on the platform (the original Lead to Doctor business).
 * It has an internal, hidden plan and a subscription that is ACTIVE with NO period end, so it never expires,
 * never enters the grace window and is never billed. Nothing in the app renews or cancels it.
 *
 *   npx ts-node src/cli/create-founding-company.ts [--name "Lead to Doctor"] [--industry clinic]
 *
 * Safe to run twice: when a company with that name already exists it only makes sure its subscription is the
 * perpetual one, and prints the company id for `legacy:import`. Database from the same env vars as the app.
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { join } from 'path';
import { databaseConnection } from '../common/config/database';
import { Company, CompanyStatus } from '../modules/companies/entities/company.entity';
import { Plan } from '../modules/plans/entities/plan.entity';
import { PlanPrice, PriceInterval } from '../modules/plan-prices/entities/plan-price.entity';
import { Subscription, SubscriptionStatus } from '../modules/subscriptions/entities/subscription.entity';

export const FOUNDING_PLAN_SLUG = 'founding-internal';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const name = arg('name') ?? 'Lead to Doctor';
  const industry = arg('industry') ?? 'clinic';
  const ds = new DataSource({
    type: 'mysql',
    ...databaseConnection(),
    charset: 'utf8mb4',
    timezone: 'Z',
    entities: [join(__dirname, '..', '**', '*.entity.{ts,js}')],
    synchronize: false,
  });
  await ds.initialize();
  try {
    const out = await ds.transaction(async (em) => {
      const companies = em.getRepository(Company);
      let company = await companies.findOne({ where: { name } });
      const created = !company;
      if (!company) company = await companies.save(companies.create({ name, industry, status: CompanyStatus.ACTIVE }));
      else if (company.status !== CompanyStatus.ACTIVE) await companies.update({ id: company.id }, { status: CompanyStatus.ACTIVE });

      const plans = em.getRepository(Plan);
      let plan = await plans.findOne({ where: { slug: FOUNDING_PLAN_SLUG } });
      // hidden from the pricing page and from sign-up: is_active = false, so nobody else can pick it
      if (!plan) plan = await plans.save(plans.create({ name: 'Founding (internal)', slug: FOUNDING_PLAN_SLUG, description: 'Internal plan for the founding company. Never expires.', is_active: false } as any) as any) as unknown as Plan;
      const prices = em.getRepository(PlanPrice);
      let price = await prices.findOne({ where: { plan_id: plan.id } });
      if (!price) price = await prices.save(prices.create({ plan_id: plan.id, amount: 0, currency: 'EGP', interval: PriceInterval.YEAR, is_active: false } as any) as any) as unknown as PlanPrice;

      const subs = em.getRepository(Subscription);
      const now = new Date();
      let sub = await subs.findOne({ where: { company_id: company.id, plan_price_id: price.id } });
      if (!sub) {
        sub = await subs.save(subs.create({ company_id: company.id, plan_price_id: price.id, status: SubscriptionStatus.ACTIVE, starts_at: now, current_period_start: now, current_period_end: null as any, trial_ends_at: null as any, cancel_at_period_end: false } as any) as any) as unknown as Subscription;
      } else {
        await subs.update({ id: sub.id }, { status: SubscriptionStatus.ACTIVE, current_period_end: null as any, trial_ends_at: null as any, cancel_at_period_end: false, canceled_at: null as any });
      }
      return { id: company.id, created };
    });
    console.log(`${out.created ? 'Created' : 'Already existed'}: company "${name}"`);
    console.log(`COMPANY_ID=${out.id}`);
    console.log('Subscription: active, no end date (perpetual).');
  } finally {
    await ds.destroy();
  }
}
main().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
