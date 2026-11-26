import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

const parseJson = (v: unknown) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };
const GENERAL_NAMES = ['ليدز عامة', 'ليدز عامة (بدون طبيب)'];

/** One line of the company's usage against its plan: how many it has, and the most the plan allows (null = no limit). */
export interface UsageLine { key: 'users' | 'doctors' | 'campaigns' | 'sheets'; used: number; limit: number | null }

/** The plan limit keys behind each usage line (features JSON on the plan). */
export const USAGE_LIMIT_KEYS: Record<UsageLine['key'], string> = {
  users: 'max_users',
  doctors: 'max_doctors',
  campaigns: 'max_campaigns',
  sheets: 'max_sheet_links',
};

/**
 * What the company uses against what its plan allows: active accounts, active doctors, campaigns (not the built-in
 * "ليدز عامة") and linked Google sheets. Counted from the data each time.
 */
@Injectable()
export class UsageService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async forCompany(companyId: string) {
    const [sub] = await this.ds.query(
      `SELECT p.name AS planName, p.features AS features, s.status AS status
         FROM subscriptions s
         JOIN plan_prices pp ON pp.id = s.plan_price_id
         JOIN plans p ON p.id = pp.plan_id
        WHERE s.company_id = ?
        ORDER BY FIELD(s.status, 'active', 'trialing', 'past_due', 'unpaid', 'incomplete') = 0, s.created_at DESC
        LIMIT 1`,
      [companyId],
    );
    const features = (parseJson(sub?.features) ?? {}) as Record<string, unknown>;
    const limitOf = (key: string): number | null => {
      const v = features[key];
      if (v == null || v === false || v === '' || v === -1 || v === 'unlimited') return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };

    const count = async (sql: string, params: unknown[]) => Number((await this.ds.query(sql, params))[0]?.n ?? 0);
    const [users, doctors, campaigns, sheets] = await Promise.all([
      count("SELECT COUNT(*) AS n FROM company_memberships WHERE company_id = ? AND status = 'active'", [companyId]),
      count('SELECT COUNT(*) AS n FROM doctors WHERE company_id = ? AND active = 1', [companyId]),
      count('SELECT COUNT(*) AS n FROM campaigns WHERE company_id = ? AND NOT (doctor_id IS NULL AND name IN (?, ?))', [companyId, ...GENERAL_NAMES]),
      count('SELECT COUNT(*) AS n FROM doctor_sheets WHERE company_id = ?', [companyId]),
    ]);
    const used = { users, doctors, campaigns, sheets };
    const lines: UsageLine[] = (Object.keys(USAGE_LIMIT_KEYS) as UsageLine['key'][]).map((key) => ({ key, used: used[key], limit: limitOf(USAGE_LIMIT_KEYS[key]) }));
    return { plan: sub ? { name: sub.planName as string, status: sub.status as string } : null, lines };
  }
}
