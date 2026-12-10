import { Injectable } from '@nestjs/common';
import { PlanLimitKey, PLAN_LIMIT_FEATURES, PlanLimitsService } from '../../modules/subscriptions/plan-limits.service';

/** One line of the company's usage against its plan: how many it has, and the most the plan allows (null = no limit). */
export interface UsageLine { key: PlanLimitKey; used: number; limit: number | null }

/** The plan limit keys behind each usage line (features JSON on the plan). */
export const USAGE_LIMIT_KEYS = PLAN_LIMIT_FEATURES;

/**
 * What the company uses against what its plan allows: live accounts, active doctors, campaigns (not the ones the
 * system makes on its own) and linked Google sheets. Counted by PlanLimitsService, the same counts the server checks
 * before adding any of them, so the page never shows room the server would refuse.
 */
@Injectable()
export class UsageService {
  constructor(private readonly limits: PlanLimitsService) {}

  forCompany(companyId: string): Promise<{ plan: { name: string; status: string } | null; lines: UsageLine[] }> {
    return this.limits.usage(companyId);
  }
}
