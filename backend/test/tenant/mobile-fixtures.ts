/** Shared builders for the mobile e2e suites: units, campaigns and leads (with their canonical phone rows) on the unified model. */
import { Campaign } from '../../src/domain/core/campaign.entity';
import { Doctor } from '../../src/domain/core/doctor.entity';
import { Lead } from '../../src/domain/core/lead.entity';
import { LeadPhone } from '../../src/domain/core/lead-phone.entity';
import { Service } from '../../src/domain/core/service.entity';
import { UserDoctor } from '../../src/domain/core/user-doctor.entity';
import { CallResult } from '../../src/domain/history/call-result.entity';

export function mobileFixtures(h: { db: any }) {
  const repo = (e: any) => h.db.getRepository(e);
  let seq = 0;
  /** A unique, valid Egyptian mobile number. */
  const newPhone = () => `0105${String(++seq + 1000000).slice(-7)}`;

  const mkDoctor = async (company_id: string, name: string, extra: Record<string, any> = {}) => (await repo(Doctor).save({ company_id, name, ...extra })).id as number;
  const mkCampaign = async (company_id: string, doctor_id: number, name = 'حملة') => (await repo(Campaign).save({ company_id, doctor_id, name })).id as number;
  const mkService = async (company_id: string, name: string, active = true) => (await repo(Service).save({ company_id, name, active })).id as number;
  const link = (company_id: string, user_id: string, doctor_id: number, rank: 'primary' | 'secondary' | 'tertiary') =>
    repo(UserDoctor).save({ company_id, user_id, doctor_id, rank });

  /** A lead plus a lead_phones row for each number it carries (the same number once), as the real services leave them. */
  const mkLead = async (company_id: string, campaign_id: number, name: string, extra: Record<string, any> = {}) => {
    const phone = extra.phone ?? newPhone();
    const lead = await repo(Lead).save(repo(Lead).create({ company_id, campaign_id, name, phone, status: 'new', ...extra }));
    const seen = new Set<string>();
    for (const [kind, key] of [['phone', phone], ['whatsapp', extra.whatsapp_phone], ['alt', extra.alt_phone]] as const) {
      if (key && !seen.has(key)) {
        seen.add(key);
        await repo(LeadPhone).save({ company_id, lead_id: lead.id, kind, phone_key: key });
      }
    }
    return lead as Lead;
  };

  const mkResult = (company_id: string, lead_id: number, user_id: string, outcome: string, at: Date, kind = 'lead', extra: Record<string, any> = {}) =>
    repo(CallResult).save(repo(CallResult).create({ company_id, lead_id, user_id, outcome, kind, created_at: at, ...extra }));

  return { repo, newPhone, mkDoctor, mkCampaign, mkService, link, mkLead, mkResult };
}
