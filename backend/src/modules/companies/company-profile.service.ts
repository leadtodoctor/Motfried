import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { withStatusNames } from '../../common/terms/company-wording';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Company } from './entities/company.entity';
import { UpdateCompanyProfileDto } from './dto/update-company-profile.dto';
import { applyFeatureChanges, applyTermChanges, effectiveProfile, PRESETS } from './industry/industries';

/** How the dashboard presents a company: its name and logo, and the words and features of its industry. */
export interface CompanyProfile {
  id: string;
  name: string;
  logo_url: string | null;
  industry: string;
  industry_label: string;
  terms: Record<string, string>;
  features: Record<string, boolean>;
  /** The company's own menu icons (page id → Material Symbols name); empty = the defaults. */
  nav_icons: Record<string, string>;
}

const NAV_ICON_KEY = /^[a-z0-9-]{2,40}$/;
const ICON_NAME = /^[a-z0-9_]{2,40}$/;
const MAX_NAV_ICONS = 80;

/** Applies a partial change (a name sets the icon, null returns the page to its default); a message when unusable. */
export function applyNavIconChanges(current: Record<string, string> | null, changes: Record<string, unknown>): { value: Record<string, string> | null } | { message: string } {
  const next: Record<string, string> = { ...(current ?? {}) };
  for (const [page, icon] of Object.entries(changes)) {
    if (!NAV_ICON_KEY.test(page)) return { message: 'صفحة غير معروفة في القائمة' };
    if (icon === null) delete next[page];
    else if (typeof icon === 'string' && ICON_NAME.test(icon)) next[page] = icon;
    else return { message: 'أيقونة غير صالحة' };
  }
  if (Object.keys(next).length > MAX_NAV_ICONS) return { message: 'عدد الأيقونات أكبر من المسموح' };
  return { value: Object.keys(next).length ? next : null };
}

@Injectable()
export class CompanyProfileService {
  constructor(@InjectRepository(Company) private readonly repo: Repository<Company>) {}

  private view(c: Company): CompanyProfile {
    const p = effectiveProfile(c.industry, c.terms, c.features);
    return { id: c.id, name: c.name, logo_url: c.logo_url ?? null, industry: p.industry, industry_label: PRESETS[p.industry].label, terms: p.terms, features: p.features, nav_icons: c.nav_icons ?? {} };
  }

  /** The profile as every member sees it (null when the company does not exist). */
  async profile(companyId: string): Promise<CompanyProfile | null> {
    const c = await this.repo.findOne({ where: { id: companyId } });
    if (!c) return null;
    const v = this.view(c);
    // every screen names a status as «حالات العملاء» does (the settings page reads details(), with the raw words)
    v.terms = await withStatusNames(this.repo.manager, companyId, v.terms as any);
    return v;
  }

  /** The profile plus the owner's own overrides, so a settings screen can show what differs from the template. */
  async details(companyId: string) {
    const c = await this.repo.findOne({ where: { id: companyId } });
    if (!c) throw new NotFoundException('الشركة غير موجودة');
    return { ...this.view(c), overrides: { terms: c.terms ?? {}, features: c.features ?? {} } };
  }

  async update(companyId: string, dto: UpdateCompanyProfileDto) {
    const c = await this.repo.findOne({ where: { id: companyId } });
    if (!c) throw new NotFoundException('الشركة غير موجودة');
    const changes: Partial<Company> = {};
    if (dto.name !== undefined) changes.name = dto.name;
    if (dto.logo_url !== undefined) changes.logo_url = dto.logo_url;
    // A new industry changes the template underneath; the owner's own words and switches stay theirs.
    if (dto.industry !== undefined) changes.industry = dto.industry;
    if (dto.terms !== undefined) {
      const r = applyTermChanges(c.terms, dto.terms);
      if ('message' in r) throw new BadRequestException({ message: r.message, code: 'INVALID_TERMS' });
      changes.terms = r.value;
    }
    if (dto.features !== undefined) {
      const r = applyFeatureChanges(c.features, dto.features);
      if ('message' in r) throw new BadRequestException({ message: r.message, code: 'INVALID_FEATURES' });
      changes.features = r.value;
    }
    if (dto.nav_icons !== undefined) {
      const r = applyNavIconChanges(c.nav_icons, dto.nav_icons);
      if ('message' in r) throw new BadRequestException({ message: r.message, code: 'INVALID_ICONS' });
      changes.nav_icons = r.value;
    }
    if (Object.keys(changes).length) await this.repo.update({ id: companyId }, changes as any);
    return this.details(companyId);
  }
}
