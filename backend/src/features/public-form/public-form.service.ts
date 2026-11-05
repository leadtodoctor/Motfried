import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Campaign } from '../../domain/core/campaign.entity';
import { Doctor } from '../../domain/core/doctor.entity';
import { Lead } from '../../domain/core/lead.entity';
import { LeadPhone } from '../../domain/core/lead-phone.entity';
import { botSignal, validateSubmission } from './public-form.rules';

const NOT_FOUND = 'اللينك ده مش موجود';
const isDuplicate = (e: any) => (e?.code ?? e?.driverError?.code) === 'ER_DUP_ENTRY';

/** A doctor's public registration link (/dr/:slug). The slug is unique across companies and names the tenant. */
@Injectable()
export class PublicFormService {
  private readonly log = new Logger('PublicForm');
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  private async bySlug(slug: string) {
    const clean = String(slug || '').toLowerCase();
    const doctor = clean ? await this.ds.getRepository(Doctor).findOne({ where: { slug: clean } }) : null;
    if (!doctor || !doctor.active) throw new NotFoundException({ message: NOT_FOUND });
    return doctor;
  }

  /** Whose page this is, plus the server's clock for the fill-time check. */
  async info(slug: string) {
    const d = await this.bySlug(slug);
    return { doctor: { name: d.name, city: d.city || null }, issuedAt: Date.now() };
  }

  private async campaignFor(doctor: Doctor) {
    const repo = this.ds.getRepository(Campaign);
    const name = `لينك التسجيل - ${doctor.name}`;
    const found = await repo.findOne({ where: { company_id: doctor.company_id, doctor_id: Number(doctor.id), name } });
    return Number((found ?? (await repo.save(repo.create({ company_id: doctor.company_id, doctor_id: Number(doctor.id), name })))).id);
  }

  /**
   * The answer is the same whether the number is new or known (telling a stranger "already registered" would reveal who
   * the business's clients are); a duplicate is logged and dropped. Bots get the same success answer.
   */
  async submit(slug: string, body: any): Promise<{ fields?: Record<string, string> }> {
    const doctor = await this.bySlug(slug);
    const bot = botSignal(body);
    if (bot) {
      this.log.warn(`dropped (${bot}) on /dr/${doctor.slug}`);
      return {};
    }
    const checked = validateSubmission(body);
    if ('errors' in checked) return { fields: checked.errors };
    const { name, phone, whatsapp, note } = (checked as Extract<typeof checked, { ok: true }>).values;
    const companyId = doctor.company_id;
    const keys = [...new Set([phone, whatsapp])];
    const dup = await this.ds.getRepository(LeadPhone).createQueryBuilder('p').where('p.company_id = :c AND p.phone_key IN (:...k)', { c: companyId, k: keys }).getOne();
    if (dup) {
      this.log.log(`duplicate of lead ${dup.lead_id} on /dr/${doctor.slug}`);
      return {};
    }
    const campaignId = await this.campaignFor(doctor);
    try {
      await this.ds.transaction(async (em) => {
        const lead = await em.getRepository(Lead).save(
          em.getRepository(Lead).create({
            company_id: companyId, campaign_id: campaignId, name, phone, whatsapp_phone: whatsapp === phone ? phone : whatsapp, status: 'new', source: 'public_form', notes: note || null,
          }),
        );
        const rows: Partial<LeadPhone>[] = [{ company_id: companyId, lead_id: Number(lead.id), kind: 'phone', phone_key: phone }];
        if (whatsapp !== phone) rows.push({ company_id: companyId, lead_id: Number(lead.id), kind: 'whatsapp', phone_key: whatsapp });
        await em.getRepository(LeadPhone).save(rows as any);
      });
    } catch (e) {
      if (!isDuplicate(e)) throw e; // a race with the same number: it is a duplicate, the visitor is not told
    }
    return {};
  }
}
