import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { CompanySetting } from '../../modules/company-settings/entities/company-setting.entity';

/** The company setting that records one person's walk through the onboarding windows (per user, inside their company). */
export const tourKey = (userId: string) => `tour_seen:${userId}`;

/**
 * Whether someone has been through the welcome tour (the windows that explain each part of the dashboard the first time
 * they sign in). Kept as a company setting per user, so it follows them to any browser or device and needs no migration;
 * a platform admin looking at a company never marks it, so the company's own people still see their tour.
 */
@Injectable()
export class TourService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async status(u: TenantPrincipal) {
    const companyId = tenantScope(u) as string;
    const row = await this.ds.getRepository(CompanySetting).findOne({ where: { company_id: companyId, key: tourKey(u.id) } });
    return { seen: Boolean(row?.value), seenAt: row?.value ?? null };
  }

  /** `seen: false` puts the tour back as unseen (it opens again on the next visit); anything else marks it done now. */
  async mark(u: TenantPrincipal, seen = true) {
    if (u.view_as) return this.status(u);
    const companyId = tenantScope(u) as string;
    const key = tourKey(u.id);
    if (!seen) {
      await this.ds.getRepository(CompanySetting).delete({ company_id: companyId, key });
      return { seen: false, seenAt: null };
    }
    const at = new Date().toISOString();
    const repo = this.ds.getRepository(CompanySetting);
    const row = await repo.findOne({ where: { company_id: companyId, key } });
    await repo.save(row ? Object.assign(row, { value: at }) : repo.create({ company_id: companyId, key, value: at }));
    return { seen: true, seenAt: at };
  }
}
