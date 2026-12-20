import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { LiveService } from '../live/live.service';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Campaign } from '../../domain/core/campaign.entity';
import { Doctor } from '../../domain/core/doctor.entity';
import { Lead } from '../../domain/core/lead.entity';
import { LeadPhone } from '../../domain/core/lead-phone.entity';
import { recordReturn } from '../leads/lead-returns';
import { linkToArchived } from '../../domain/core/lead-archived-link';
import { botSignal, validateSubmission } from './public-form.rules';

const NOT_FOUND = 'الرابط غير موجود';
const isDuplicate = (e: any) => (e?.code ?? e?.driverError?.code) === 'ER_DUP_ENTRY';

/** A doctor's public registration link (/dr/:slug). The slug is unique across companies and names the tenant. */
@Injectable()
export class PublicFormService {
  private readonly log = new Logger('PublicForm');
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    @Optional() private readonly live?: LiveService,
  ) {}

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
    const name = `رابط التسجيل - ${doctor.name}`;
    const found = await repo.findOne({ where: { company_id: doctor.company_id, doctor_id: Number(doctor.id), name } });
    return Number((found ?? (await repo.save(repo.create({ company_id: doctor.company_id, doctor_id: Number(doctor.id), name })))).id);
  }

  /**
   * The answer is the same whether the number is new or known (telling a stranger "already registered" would reveal who
   * the business's clients are); a duplicate is logged and dropped. Bots get the same success answer.
   */
  async submit(slug: string, body: any): Promise<{ fields?: Record<string, string> }> {
    const doctor = await this.bySlug(slug);
    return this.take(body, `/dr/${doctor.slug}`, doctor.company_id, () => this.campaignFor(doctor), null);
  }

  // ───────────── a campaign's own link (/f/:slug) ─────────────

  private async byFormSlug(slug: string) {
    const clean = String(slug || '').trim();
    const c = clean && /^[A-Za-z0-9_-]{6,24}$/.test(clean) ? await this.ds.getRepository(Campaign).findOne({ where: { form_slug: clean } }) : null;
    if (!c || !c.form_enabled) throw new NotFoundException({ message: NOT_FOUND });
    return c;
  }

  /**
   * The campaign behind a readable link /<company>/<campaign>, the form switched on, and the link's current address.
   * Either part may be an earlier one (an Arabic part from before the links turned English, or a campaign's name
   * before a rename): it still opens the form, and the page redirects to `path`.
   */
  private async byPath(companyPart: string, campaignPart: string): Promise<{ campaign: Campaign; path: string }> {
    const clean = (s: string) => { try { return decodeURIComponent(String(s || '')).trim(); } catch { return ''; } };
    const co = clean(companyPart), ca = clean(campaignPart);
    const ok = (s: string) => s.length > 0 && s.length <= 80 && !s.includes('|');
    if (!ok(co) || !ok(ca)) throw new NotFoundException({ message: NOT_FOUND });
    const select = 'SELECT c.form_slug AS slug, co.path_slug AS co, c.path_slug AS ca FROM campaigns c JOIN companies co ON co.id = c.company_id';
    const earlier = (col: string) => `CONCAT('|', ${col}, '|') LIKE CONCAT('%|', ?, '|%')`;
    const esc = (s: string) => s.replace(/[%_\\]/g, (m) => `\\${m}`);
    let [row] = await this.ds.query(`${select} WHERE co.path_slug = ? AND c.path_slug = ? LIMIT 1`, [co, ca]);
    // an earlier campaign part (prev_path_slugs comes with migration 1797800000000)
    if (!row) [row] = await this.ds.query(`${select} WHERE co.path_slug = ? AND ${earlier('c.prev_path_slugs')} ORDER BY c.id DESC LIMIT 1`, [co, esc(ca)]).catch(() => []);
    // an earlier company part, with the campaign's current or earlier part (companies.prev_path_slugs: migration 1798000000000)
    if (!row) {
      [row] = await this.ds.query(
        `${select} WHERE ${earlier('co.prev_path_slugs')} AND (c.path_slug = ? OR ${earlier('c.prev_path_slugs')}) ORDER BY (c.path_slug = ?) DESC, c.id DESC LIMIT 1`,
        [esc(co), ca, esc(ca), ca],
      ).catch(() => []);
    }
    if (!row?.slug) throw new NotFoundException({ message: NOT_FOUND });
    return { campaign: await this.byFormSlug(row.slug), path: `/${row.co}/${row.ca}` };
  }

  async pathInfo(companyPart: string, campaignPart: string) {
    const { campaign, path } = await this.byPath(companyPart, campaignPart);
    return { ...(await this.formInfoOf(campaign)), path };
  }

  async pathSubmit(companyPart: string, campaignPart: string, body: any): Promise<{ fields?: Record<string, string> }> {
    const { campaign: c } = await this.byPath(companyPart, campaignPart);
    const svc = await this.pickedService(c, body);
    if ('error' in svc) return { fields: { service: svc.error } };
    return this.take(body, `/${c.company_id}/${c.id}`, c.company_id, async () => Number(c.id), svc.id);
  }

  /** Whose page this is: the campaign's doctor (one-doctor campaign) or the company, and the service it advertises. */
  async formInfo(slug: string) {
    return this.formInfoOf(await this.byFormSlug(slug));
  }

  private async formInfoOf(c: Campaign) {
    const [row] = await this.ds.query(
      `SELECT d.name AS doctorName, d.city, s.name AS serviceName, co.name AS companyName FROM campaigns c
         JOIN companies co ON co.id = c.company_id
         LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id
         LEFT JOIN services s ON s.company_id = c.company_id AND s.id = c.service_id
        WHERE c.company_id = ? AND c.id = ?`,
      [c.company_id, c.id],
    );
    const services: { id: string; name: string }[] = await this.ds.query('SELECT id, name FROM services WHERE company_id = ? AND active = 1 ORDER BY name', [c.company_id]);
    return {
      title: row?.doctorName || row?.companyName || '', city: row?.city || null, service: row?.serviceName || null,
      // the company's services for the visitor to pick from, the campaign's own one chosen first
      services: services.map((s) => ({ id: Number(s.id), name: s.name })),
      serviceId: c.service_id == null ? null : Number(c.service_id),
      issuedAt: Date.now(),
    };
  }

  /** The service the visitor picked, if it is one of the company's active services; otherwise the campaign's own. */
  private async pickedService(c: Campaign, body: any): Promise<{ id: number | null } | { error: string }> {
    const fallback = c.service_id == null ? null : Number(c.service_id);
    const raw = body?.service;
    if (raw === undefined || raw === null || raw === '') return { id: fallback };
    const id = Number(raw);
    if (!Number.isInteger(id) || id <= 0) return { error: 'اختر الخدمة من القائمة' };
    const [ok] = await this.ds.query('SELECT 1 AS ok FROM services WHERE company_id = ? AND id = ? AND active = 1', [c.company_id, id]);
    return ok ? { id } : { error: 'اختر الخدمة من القائمة' };
  }

  async formSubmit(slug: string, body: any): Promise<{ fields?: Record<string, string> }> {
    const c = await this.byFormSlug(slug);
    const svc = await this.pickedService(c, body);
    if ('error' in svc) return { fields: { service: svc.error } };
    return this.take(body, `/f/${slug}`, c.company_id, async () => Number(c.id), svc.id);
  }

  /** One registration: bot check, validation, the duplicate check across every number the company has, then the lead. */
  private async take(body: any, where: string, companyId: string, campaign: () => Promise<number>, serviceId: number | null): Promise<{ fields?: Record<string, string> }> {
    const bot = botSignal(body);
    if (bot) {
      this.log.warn(`dropped (${bot}) on ${where}`);
      return {};
    }
    const checked = validateSubmission(body);
    if ('errors' in checked) return { fields: checked.errors };
    const { name, phone, whatsapp, note } = (checked as Extract<typeof checked, { ok: true }>).values;
    const keys = [...new Set([phone, whatsapp])];
    const dup = await this.ds.getRepository(LeadPhone).createQueryBuilder('p').where('p.company_id = :c AND p.phone_key IN (:...k)', { c: companyId, k: keys }).getOne();
    const campaignId = await campaign();
    if (dup) {
      // a number the company has: the registration is kept, and may make the person's next version (lead-returns.ts)
      try {
        const [c] = await this.ds.query(
          'SELECT c.name, c.doctor_id AS doctorId, c.service_id AS serviceId, d.name AS doctorName FROM campaigns c LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id WHERE c.company_id = ? AND c.id = ?',
          [companyId, campaignId],
        );
        const action = await this.ds.transaction((em) => recordReturn(em, {
          companyId, leadId: Number(dup.lead_id), campaignId, doctorId: c?.doctorId != null ? Number(c.doctorId) : null,
          serviceId: serviceId ?? (c?.serviceId != null ? Number(c.serviceId) : null), source: 'public_form', registeredAt: new Date(),
          name, note: note || null, campaignName: c?.name ?? null, doctorName: c?.doctorName ?? null,
        })).catch((e) => (e?.alreadyKept ? null : Promise.reject(e)));
        this.log.log(`lead ${dup.lead_id} registered again on ${where}: ${action}`);
        if (action) this.live?.leadsChanged(companyId, 'public-form');
      } catch (e: any) {
        this.log.error(`lead ${dup.lead_id} registered again on ${where}, not kept: ${e?.message ?? e}`);
      }
      return {};
    }
    try {
      await this.ds.transaction(async (em) => {
        const lead = await em.getRepository(Lead).save(
          em.getRepository(Lead).create({
            company_id: companyId, campaign_id: campaignId, name, phone, whatsapp_phone: whatsapp === phone ? phone : whatsapp, status: 'new', source: 'public_form', notes: note || null,
            ...(serviceId != null ? { service_id: serviceId } : {}),
          }),
        );
        const rows: Partial<LeadPhone>[] = [{ company_id: companyId, lead_id: Number(lead.id), kind: 'phone', phone_key: phone }];
        if (whatsapp !== phone) rows.push({ company_id: companyId, lead_id: Number(lead.id), kind: 'whatsapp', phone_key: whatsapp });
        await em.getRepository(LeadPhone).save(rows as any);
        await linkToArchived(em, companyId, [Number(lead.id)]);
      });
      // a new lead waits in its doctor's pool: only the pools' counts move, nobody's list
      this.live?.poolMayHaveChanged(companyId, 'public-form');
    } catch (e) {
      if (!isDuplicate(e)) throw e; // a race with the same number: it is a duplicate, the visitor is not told
    }
    return {};
  }
}
