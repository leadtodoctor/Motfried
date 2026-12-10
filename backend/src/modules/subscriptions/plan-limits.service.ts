import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { LIVE_USER_STATUSES_SQL } from '../../common/users/live-user';
import { PrincipalLike, isPlatformAdmin } from '../../common/tenant/tenant-scope';
import { EntitlementService } from './entitlement.service';

/** The things a plan can cap, and the key each cap has in the plan's `features` JSON (set from /platform/plans). */
export type PlanLimitKey = 'users' | 'doctors' | 'campaigns' | 'sheets';

export const PLAN_LIMIT_FEATURES: Record<PlanLimitKey, string> = {
  users: 'max_users',
  doctors: 'max_doctors',
  campaigns: 'max_campaigns',
  sheets: 'max_sheet_links',
};

const LABELS: Record<PlanLimitKey, string> = {
  users: 'الحسابات',
  doctors: 'الأطباء',
  campaigns: 'الحملات',
  sheets: 'روابط Google Sheet',
};

/**
 * Campaigns the system makes on its own (the general pool, a doctor's automatic-sheet campaign, a public form's
 * campaign, the app's manual-entry campaign). They are plumbing, not campaigns a company plans, so they are never
 * counted against the plan and never refused: refusing them would stop sheets, forms and the app from adding leads.
 */
export const SYSTEM_CAMPAIGN_SQL = (alias = 'c') =>
  `(${alias}.doctor_id IS NULL AND ${alias}.name IN ('ليدز عامة', 'ليدز عامة (بدون طبيب)'))
   OR (${alias}.doctor_id IS NOT NULL AND (${alias}.name LIKE 'شيت % (تلقائي)' OR ${alias}.name LIKE 'رابط التسجيل - %' OR ${alias}.name = 'إدخال يدوي'))`;

/** A plan's cap on `key`: null = no limit (missing, empty, -1, "unlimited" or not a number). */
export function planLimitOf(features: Record<string, unknown> | null | undefined, key: PlanLimitKey): number | null {
  const v = features?.[PLAN_LIMIT_FEATURES[key]];
  if (v == null || v === false || v === '' || v === -1 || v === 'unlimited') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

const parseJson = (v: unknown): Record<string, unknown> | null => {
  if (v && typeof v === 'object') return v as Record<string, unknown>;
  if (typeof v !== 'string') return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};

/** The refusal a company gets at its plan's cap, in words the dashboard shows as they are. */
export class PlanLimitReached extends HttpException {
  constructor(key: PlanLimitKey, limit: number, used: number) {
    super(
      {
        statusCode: HttpStatus.FORBIDDEN,
        error: 'PlanLimitReached',
        code: 'PLAN_LIMIT_REACHED',
        limit_key: key,
        limit,
        used,
        message:
          limit === 0
            ? `باقتك الحالية لا تشمل ${LABELS[key]}. رقِّ الباقة من صفحة الاشتراك لتتمكن من الإضافة.`
            : `وصلت للحد الأقصى في باقتك (${LABELS[key]}: ${limit.toLocaleString('en-US')}). رقِّ الباقة من صفحة الاشتراك لتضيف أكثر.`,
      },
      HttpStatus.FORBIDDEN,
    );
  }
}

/**
 * The company's plan caps, and the counts they are checked against. The plan is the one on the subscription that
 * decides the company's access (EntitlementService), so the caps a company sees are the ones it is held to.
 * What counts:
 *  - users: accounts with an active membership whose user is not stopped (a stopped employee frees the seat; turning
 *    them back on needs a free seat again);
 *  - doctors: active doctors (an inactive one frees the place; switching it back on needs room);
 *  - campaigns: every campaign except the ones the system makes on its own (SYSTEM_CAMPAIGN_SQL);
 *  - sheets: every linked Google sheet, switched on or off.
 * A company over a cap (a plan moved down, a cap lowered) keeps everything it has and only cannot add more.
 * The platform admin is never held to a company's caps.
 */
@Injectable()
export class PlanLimitsService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly entitlements: EntitlementService,
  ) {}

  /** The plan behind the company's deciding subscription, or null when it has none. */
  async plan(companyId: string): Promise<{ name: string; status: string; features: Record<string, unknown> } | null> {
    const ent = await this.entitlements.resolve(companyId);
    if (!ent.subscription_id) return null;
    const [row] = await this.ds.query(
      `SELECT p.name AS name, p.features AS features, s.status AS status
         FROM subscriptions s
         JOIN plan_prices pp ON pp.id = s.plan_price_id
         JOIN plans p ON p.id = pp.plan_id
        WHERE s.id = ?`,
      [ent.subscription_id],
    );
    return row ? { name: row.name, status: row.status, features: parseJson(row.features) ?? {} } : null;
  }

  async used(companyId: string, key: PlanLimitKey, em: EntityManager = this.ds.manager): Promise<number> {
    const sql: Record<PlanLimitKey, string> = {
      users: `SELECT COUNT(DISTINCT m.user_id) AS n FROM company_memberships m JOIN users u ON u.id = m.user_id
               WHERE m.company_id = ? AND m.status = 'active' AND u.status IN ${LIVE_USER_STATUSES_SQL}`,
      doctors: 'SELECT COUNT(*) AS n FROM doctors WHERE company_id = ? AND active = 1',
      campaigns: `SELECT COUNT(*) AS n FROM campaigns c WHERE c.company_id = ? AND NOT (${SYSTEM_CAMPAIGN_SQL('c')})`,
      sheets: 'SELECT COUNT(*) AS n FROM doctor_sheets WHERE company_id = ?',
    };
    const [row] = await em.query(sql[key], [companyId]);
    return Number(row?.n ?? 0);
  }

  /** Every capped line: used against the plan's limit (null = no limit). */
  async usage(companyId: string) {
    const plan = await this.plan(companyId);
    const keys = Object.keys(PLAN_LIMIT_FEATURES) as PlanLimitKey[];
    const counts = await Promise.all(keys.map((k) => this.used(companyId, k)));
    return {
      plan: plan ? { name: plan.name, status: plan.status } : null,
      lines: keys.map((key, i) => ({ key, used: counts[i], limit: planLimitOf(plan?.features, key) })),
    };
  }

  /**
   * Refuses (403 PLAN_LIMIT_REACHED) when adding `adding` more of `key` would go past the company's plan. A company
   * with no subscription is not refused here: the SubscriptionGuard already decides whether it may work at all.
   */
  async assertRoom(companyId: string | null | undefined, key: PlanLimitKey, actor?: PrincipalLike, adding = 1): Promise<void> {
    if (!companyId || adding <= 0) return;
    if (actor && isPlatformAdmin(actor) && !actor.view_as) return;
    const plan = await this.plan(companyId);
    const limit = planLimitOf(plan?.features, key);
    if (limit == null) return;
    const used = await this.used(companyId, key);
    if (used + adding > limit) throw new PlanLimitReached(key, limit, used);
  }
}
