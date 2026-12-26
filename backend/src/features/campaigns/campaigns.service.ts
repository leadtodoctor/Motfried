import { BadRequestException, ConflictException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { addDays, cairoDay, cairoDayOfStamp, cairoDayRange, sqlStamp } from '../../common/clock/cairo-clock';
import { TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { Campaign } from '../../domain/core/campaign.entity';
import { CampaignMessage } from '../../domain/core/campaign-extras.entity';
import { DoctorMessage } from '../../domain/core/doctor-message.entity';
import { Service } from '../../domain/core/service.entity';
import { UserDoctor } from '../../domain/core/user-doctor.entity';
import { PLACEHOLDER_KEYS, unknownPlaceholders } from '../../modules/mobile/messages/templates';
import { PATH_SLUG_MAX, RESERVED_TOP, englishSlug, freeSlug, inList, likeArg, renewAlias, typedSlug, withPrev } from '../../common/slug/path-slug';
import { CampaignDoctorsDto, CampaignFormDto, CampaignFormPathDto, CampaignMessagesDto, CampaignPortalDto, CampaignSettersDto, CopyMessagesDto, CreateCampaignDto, UpdateCampaignDto, CampaignActiveDto, CampaignBrowseQuery, CAMPAIGN_TABS, CampaignTab } from './campaigns.dto';
import { escapeLike, foldSql, foldText } from '../../common/text/arabic-fold';
import { liveUser } from '../../common/users/live-user';
import { companyTerms } from '../../common/terms/company-wording';
import { PlanLimitsService } from '../../modules/subscriptions/plan-limits.service';
import { assertWorkHours } from '../../domain/work-hours';
import { openLinkPassword, sealLinkPassword } from '../../common/security/link-password';

const RANKS = ['primary', 'secondary', 'tertiary'] as const;
const TOKEN_TTL = '30d';
const NOT_USABLE = 'كلمة المرور غير صحيحة أو الرابط غير مفعّل';
const CHANGED = 'تغيّر رابط الحملة أو أُوقف. يُرجى طلب الرابط الجديد من الشركة.';
const newSlug = () => randomBytes(9).toString('base64url');
const iso = (v: unknown) => (v ? new Date(v as any).toISOString() : null);
const n = (v: unknown) => Number(v ?? 0);
/** الحملات page's default page size. */
const CAMPAIGN_PAGE = 50;
/** The general-leads campaign's name (and the one it had before, still recognised). */
export const GENERAL_NAME = 'ليدز عامة';
export const GENERAL_NAMES = [GENERAL_NAME, 'ليدز عامة (بدون طبيب)'];
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * The campaign wizard: a campaign with its service, its doctors (one, several, or all), its own ready-made messages, the
 * Setters who draw it, its sheets (through DoctorSheetsService) and a password-protected results page that shows counts
 * only. A campaign of one doctor keeps that doctor in campaigns.doctor_id, exactly like every campaign before the wizard;
 * several doctors leave it NULL and each lead gets its doctor at booking.
 */
@Injectable()
export class CampaignsService {
  private dummyHash: Promise<string> | null = null;

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly jwt: JwtService,
    private readonly limits: PlanLimitsService,
  ) {}

  private webBase() {
    return (process.env.PUBLIC_BASE_URL || process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
  }

  private async campaignOf(companyId: string, id: number, em: EntityManager = this.ds.manager) {
    const c = await em.getRepository(Campaign).findOne({ where: { company_id: companyId, id } });
    if (!c) throw new NotFoundException('الحملة غير موجودة');
    return c;
  }

  /** The service a campaign advertises: an existing one, or a new name (reused when the company already has it). */
  private async resolveService(em: EntityManager, companyId: string, serviceId?: number | null, newName?: string): Promise<number | null | undefined> {
    const name = String(newName ?? '').trim();
    if (name) {
      const repo = em.getRepository(Service);
      const found = await repo.createQueryBuilder('s').where('s.company_id = :c AND LOWER(TRIM(s.name)) = LOWER(:n)', { c: companyId, n: name }).getOne();
      if (found) {
        if (!found.active) await repo.update({ company_id: companyId, id: found.id }, { active: true });
        return Number(found.id);
      }
      return Number((await repo.save(repo.create({ company_id: companyId, name, active: true }))).id);
    }
    if (serviceId === undefined) return undefined;
    if (serviceId === null) return null;
    const svc = await em.getRepository(Service).findOne({ where: { company_id: companyId, id: serviceId } });
    if (!svc || !svc.active) throw new BadRequestException('الخدمة المختارة غير موجودة أو متوقفة');
    return Number(svc.id);
  }

  // ───────────────────────────── list & detail ─────────────────────────────

  async list(user: TenantPrincipal) {
    const companyId = tenantScope(user) as string;
    return this.rowsOf(companyId, 'c.company_id = ?', [companyId]);
  }

  /**
   * الحملات page: the campaigns found by name (or service), on one doctor (a campaign of their own, one they are on, or one
   * for all doctors), in one tab, one page at a time; with every tab's count under the same search and doctor.
   */
  async browse(user: TenantPrincipal, f: CampaignBrowseQuery) {
    const companyId = tenantScope(user) as string;
    const where = ['c.company_id = ?'];
    const args: unknown[] = [companyId];
    const text = (f.q ?? '').trim();
    if (text) {
      where.push(`(${foldSql('c.name')} LIKE ? OR ${foldSql('s.name')} LIKE ?)`);
      const like = `%${escapeLike(foldText(text))}%`;
      args.push(like, like);
    }
    if (f.doctor_id) {
      where.push('(c.doctor_id = ? OR (c.doctor_id IS NULL AND (c.all_doctors = 1 OR EXISTS (SELECT 1 FROM campaign_doctors fd WHERE fd.company_id = c.company_id AND fd.campaign_id = c.id AND fd.doctor_id = ?))))');
      args.push(f.doctor_id, f.doctor_id);
    }
    const hasSheet = 'EXISTS (SELECT 1 FROM doctor_sheets ss WHERE ss.company_id = c.company_id AND ss.campaign_id = c.id)';
    const tabs: Record<CampaignTab, string> = {
      all: '1 = 1',
      active: '(c.active IS NULL OR c.active = 1)',
      inactive: 'c.active = 0',
      noSheet: `NOT ${hasSheet}`,
      noForm: 'c.form_slug IS NULL',
    };
    const from = 'FROM campaigns c LEFT JOIN services s ON s.company_id = c.company_id AND s.id = c.service_id';
    const [c] = await this.ds.query(
      `SELECT ${CAMPAIGN_TABS.map((k) => `COALESCE(SUM(CASE WHEN ${tabs[k]} THEN 1 ELSE 0 END), 0) AS \`${k}\``).join(', ')} ${from} WHERE ${where.join(' AND ')}`,
      args,
    );
    const counts = Object.fromEntries(CAMPAIGN_TABS.map((k) => [k, n(c?.[k])])) as Record<CampaignTab, number>;
    const tab: CampaignTab = f.tab ?? 'all';
    const total = counts[tab];
    const limit = Math.min(Math.max(Number(f.limit) || CAMPAIGN_PAGE, 1), 200);
    const pages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(Math.max(Number(f.page) || 1, 1), pages);
    const items = total ? await this.rowsOf(companyId, [...where, tabs[tab]].join(' AND '), args, { limit, offset: (page - 1) * limit }) : [];
    return { items, total, page, pages, limit, counts };
  }

  /** The campaign rows the list and the page show, newest first. `where` may use `c` (campaigns) and `s` (services). */
  private async rowsOf(companyId: string, where: string, args: unknown[], cut?: { limit: number; offset: number }) {
    const rows: any[] = await this.ds.query(
      `SELECT c.id, c.name, c.doctor_id AS doctorId, c.all_doctors AS allDoctors, c.created_at AS createdAt, c.form_slug AS formSlug, c.form_enabled AS formEnabled, c.active, c.service_id AS serviceId, s.name AS serviceName, d.name AS doctorName,
              (SELECT COUNT(*) FROM campaign_doctors cd WHERE cd.company_id = c.company_id AND cd.campaign_id = c.id) AS doctorCount,
              (SELECT COUNT(*) FROM leads l WHERE l.company_id = c.company_id AND l.campaign_id = c.id) AS leads,
              (SELECT COUNT(*) FROM doctor_sheets ds WHERE ds.company_id = c.company_id AND ds.campaign_id = c.id) AS sheets,
                            (SELECT p.enabled FROM campaign_portals p WHERE p.company_id = c.company_id AND p.campaign_id = c.id) AS portalEnabled
         FROM campaigns c
         LEFT JOIN services s ON s.company_id = c.company_id AND s.id = c.service_id
         LEFT JOIN doctors d ON d.company_id = c.company_id AND d.id = c.doctor_id
        WHERE ${where}
        ORDER BY c.id DESC${cut ? ` LIMIT ${Number(cut.limit)} OFFSET ${Number(cut.offset)}` : ''}`,
      args,
    );
    const links = new Map<number, string>();
    for (const r of rows) if (r.formSlug) links.set(Number(r.id), await this.formUrl(companyId, Number(r.id)));
    return rows.map((r) => ({
      id: Number(r.id), name: r.name, serviceId: r.serviceId == null ? null : Number(r.serviceId), serviceName: r.serviceName ?? null, createdAt: iso(r.createdAt),
      isGeneral: r.doctorId == null && GENERAL_NAMES.includes(r.name),
      doctorId: r.doctorId == null ? null : Number(r.doctorId), doctorName: r.doctorName ?? null, allDoctors: !!Number(r.allDoctors),
      doctorCount: r.doctorId != null ? 1 : n(r.doctorCount), leads: n(r.leads), sheets: n(r.sheets), active: r.active == null ? true : !!Number(r.active), portal: r.portalEnabled == null ? 'none' : Number(r.portalEnabled) ? 'on' : 'off',
      form: r.formSlug ? { url: links.get(Number(r.id)) as string, enabled: !!Number(r.formEnabled) } : null,
    }));
  }

  async detail(user: TenantPrincipal, id: number) {
    const companyId = tenantScope(user) as string;
    const c = await this.campaignOf(companyId, id);
    const doctorIds = c.doctor_id != null
      ? [Number(c.doctor_id)]
      : (await this.ds.query('SELECT doctor_id FROM campaign_doctors WHERE company_id = ? AND campaign_id = ? ORDER BY doctor_id', [companyId, id])).map((r: any) => Number(r.doctor_id));
    const all = await this.ds.getRepository(CampaignMessage).find({ where: { company_id: companyId, campaign_id: id }, order: { sort_order: 'ASC', id: 'ASC' } });
    const messages = all.filter((m) => m.doctor_id == null);
    const perDoctor = new Map<number, { id: number; title: string; body: string }[]>();
    for (const m of all) if (m.doctor_id != null) {
      const k = Number(m.doctor_id);
      if (!perDoctor.has(k)) perDoctor.set(k, []);
      perDoctor.get(k)!.push({ id: Number(m.id), title: m.title, body: m.body });
    }
    const [service] = c.service_id == null ? [] : await this.ds.query('SELECT id, name FROM services WHERE company_id = ? AND id = ?', [companyId, c.service_id]);
    return {
      id: Number(c.id), name: c.name, createdAt: iso(c.created_at),
      service: service ? { id: Number(service.id), name: service.name } : null,
      allDoctors: !!c.all_doctors, doctorIds,
      workStart: c.work_start ?? null, workEnd: c.work_end ?? null,
      messages: messages.map((m) => ({ id: Number(m.id), title: m.title, body: m.body })),
      doctorMessages: [...perDoctor.entries()].map(([doctorId, list]) => ({ doctorId, messages: list })),
      form: await this.formView(c),
      setters: await this.setterIds(companyId, c),
      portal: await this.portalView(companyId, id),
      placeholders: PLACEHOLDER_KEYS,
    };
  }

  /**
   * The company's "general leads" campaign: leads uploaded or pulled from a sheet without a doctor or a campaign of their
   * own. It covers every doctor (the doctor is picked at booking) and is created the first time it is needed.
   */
  async general(user: TenantPrincipal) {
    const companyId = tenantScope(user) as string;
    const name = GENERAL_NAME;
    const id = await this.ds.transaction(async (em) => {
      await em.query('SELECT id FROM companies WHERE id = ? FOR UPDATE', [companyId]); // two first uploads make one campaign
      const [found] = await em.query('SELECT id, name FROM campaigns WHERE company_id = ? AND name IN (?, ?) AND doctor_id IS NULL ORDER BY id LIMIT 1', [companyId, ...GENERAL_NAMES]);
      if (found) {
        if (found.name !== name) await em.query('UPDATE campaigns SET name = ? WHERE company_id = ? AND id = ?', [name, companyId, found.id]);
        return Number(found.id);
      }
      const repo = em.getRepository(Campaign);
      return Number((await repo.save(repo.create({ company_id: companyId, doctor_id: null, name, service_id: null, all_doctors: true }))).id);
    });
    return { id, name };
  }

  // ───────────────────────────── step 1: name and service ─────────────────────────────

  async create(user: TenantPrincipal, dto: CreateCampaignDto) {
    const companyId = tenantScope(user) as string;
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('يُرجى إدخال اسم الحملة');
    assertWorkHours(dto.workStart, dto.workEnd);
    await this.limits.assertRoom(companyId, 'campaigns', user); // the plan's max_campaigns
    const id = await this.ds.transaction(async (em) => {
      const serviceId = await this.resolveService(em, companyId, dto.serviceId, dto.newServiceName);
      const repo = em.getRepository(Campaign);
      // no doctor yet: the doctors step decides between one doctor of its own and several
      const saved = await repo.save(repo.create({ company_id: companyId, doctor_id: null, name, service_id: serviceId ?? null, all_doctors: false, work_start: dto.workStart ?? null, work_end: dto.workEnd ?? null }));
      return Number(saved.id);
    });
    return this.detail(user, id);
  }

  async update(user: TenantPrincipal, id: number, dto: UpdateCampaignDto) {
    const companyId = tenantScope(user) as string;
    await this.ds.transaction(async (em) => {
      const c = await this.campaignOf(companyId, id, em);
      const serviceId = await this.resolveService(em, companyId, dto.serviceId, dto.newServiceName);
      const patch: Partial<Campaign> = {};
      if (dto.name !== undefined) {
        if (!dto.name.trim()) throw new BadRequestException('يُرجى إدخال اسم الحملة');
        patch.name = dto.name.trim();
      }
      if (serviceId !== undefined) patch.service_id = serviceId;
      if (dto.workStart !== undefined) patch.work_start = dto.workStart;
      if (dto.workEnd !== undefined) patch.work_end = dto.workEnd;
      assertWorkHours(patch.work_start !== undefined ? patch.work_start : c.work_start, patch.work_end !== undefined ? patch.work_end : c.work_end);
      if (Object.keys(patch).length) await em.getRepository(Campaign).update({ company_id: companyId, id: c.id }, patch);
      // the sheets on its old service follow it to the new one; a sheet of another service, or of none (it reads the
      // campaign's), stays as it is, and so do the leads already in
      if (serviceId !== undefined && c.service_id != null) {
        await em.query('UPDATE doctor_sheets SET service_id = ? WHERE company_id = ? AND campaign_id = ? AND service_id = ?', [serviceId, companyId, id, c.service_id]);
      }
    });
    return this.detail(user, id);
  }

  // ───────────────────────────── step 2: doctors ─────────────────────────────

  /**
   * One doctor makes it a classic campaign (the doctor on the campaign itself); several, or "all doctors", leave the
   * campaign without one. Leads, sheets and Setter links follow the switch so nothing already drawn loses its doctor.
   */
  async setDoctors(user: TenantPrincipal, id: number, dto: CampaignDoctorsDto) {
    const companyId = tenantScope(user) as string;
    const all = !!dto.allDoctors;
    const ids = [...new Set((dto.doctorIds ?? []).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
    if (!all && !ids.length) throw new BadRequestException('يُرجى اختيار طبيب واحد على الأقل، أو اختيار جميع الأطباء');
    if (ids.length) {
      const found: any[] = await this.ds.query(`SELECT id FROM doctors WHERE company_id = ? AND active = 1 AND id IN (${ids.map(() => '?').join(',')})`, [companyId, ...ids]);
      if (found.length !== ids.length) throw new BadRequestException('أحد الأطباء المختارين غير موجود أو متوقف');
    }
    await this.ds.transaction(async (em) => {
      const c = await this.campaignOf(companyId, id, em);
      const single = !all && ids.length === 1 ? ids[0] : null;
      const was = c.doctor_id == null ? null : Number(c.doctor_id);
      if (was !== null && single === null) {
        // one doctor → several: the leads already in keep the doctor they had
        await em.query('UPDATE leads SET doctor_id = ? WHERE company_id = ? AND campaign_id = ? AND doctor_id IS NULL', [was, companyId, id]);
      }
      await em.getRepository(Campaign).update({ company_id: companyId, id }, { doctor_id: single, all_doctors: all });
      await em.query('DELETE FROM campaign_doctors WHERE company_id = ? AND campaign_id = ?', [companyId, id]);
      if (single === null && !all) {
        for (const d of ids) await em.query('INSERT INTO campaign_doctors (company_id, campaign_id, doctor_id) VALUES (?,?,?)', [companyId, id, d]);
      }
      await em.query('UPDATE doctor_sheets SET doctor_id = ? WHERE company_id = ? AND campaign_id = ?', [single, companyId, id]);
      // links narrowed to this campaign carry its doctor (or none)
      await em.query('UPDATE user_doctors SET doctor_id = ? WHERE company_id = ? AND campaign_id = ?', [single, companyId, id]);
    });
    return this.detail(user, id);
  }

  // ───────────────────────────── step 3: messages ─────────────────────────────

  /** Another doctor's or campaign's messages, to start from; nothing is saved until the wizard saves the edited list. */
  async copySource(user: TenantPrincipal, dto: CopyMessagesDto) {
    const companyId = tenantScope(user) as string;
    if (dto.fromCampaignId) {
      const rows = await this.ds.getRepository(CampaignMessage).find({ where: { company_id: companyId, campaign_id: dto.fromCampaignId, doctor_id: IsNull() }, order: { sort_order: 'ASC', id: 'ASC' } });
      return { messages: rows.map((m) => ({ title: m.title, body: m.body })) };
    }
    if (dto.fromDoctorId) {
      const rows = await this.ds.getRepository(DoctorMessage).find({ where: { company_id: companyId, doctor_id: dto.fromDoctorId }, order: { sort_order: 'ASC', id: 'ASC' } });
      return { messages: rows.map((m) => ({ title: m.title, body: m.body })) };
    }
    throw new BadRequestException('يُرجى اختيار طبيب أو حملة للنسخ منها');
  }

  /** Where messages can be copied from: doctors and campaigns that have some. */
  async messageSources(user: TenantPrincipal) {
    const companyId = tenantScope(user) as string;
    const doctors: any[] = await this.ds.query(
      'SELECT d.id, d.name, COUNT(m.id) AS n FROM doctors d JOIN doctor_messages m ON m.company_id = d.company_id AND m.doctor_id = d.id WHERE d.company_id = ? GROUP BY d.id, d.name ORDER BY d.name',
      [companyId],
    );
    const campaigns: any[] = await this.ds.query(
      'SELECT c.id, c.name, COUNT(m.id) AS n FROM campaigns c JOIN campaign_messages m ON m.company_id = c.company_id AND m.campaign_id = c.id WHERE c.company_id = ? GROUP BY c.id, c.name ORDER BY c.id DESC',
      [companyId],
    );
    return {
      doctors: doctors.map((d) => ({ id: Number(d.id), name: d.name, count: n(d.n) })),
      campaigns: campaigns.map((c) => ({ id: Number(c.id), name: c.name, count: n(c.n) })),
    };
  }

  /**
   * Replaces the campaign's general messages with the edited list - or, with a doctor, that doctor's own messages for the
   * campaign (an empty list puts him back on the general ones). Every {{placeholder}} must be one the system knows.
   */
  async setMessages(user: TenantPrincipal, id: number, dto: CampaignMessagesDto) {
    const companyId = tenantScope(user) as string;
    const c = await this.campaignOf(companyId, id);
    const doctorId = dto.doctorId ? Number(dto.doctorId) : null;
    if (doctorId != null) {
      const inCampaign = c.doctor_id != null
        ? Number(c.doctor_id) === doctorId
        : c.all_doctors
          ? (await this.ds.query('SELECT 1 FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId])).length > 0
          : (await this.ds.query('SELECT 1 FROM campaign_doctors WHERE company_id = ? AND campaign_id = ? AND doctor_id = ?', [companyId, id, doctorId])).length > 0;
      if (!inCampaign) throw new BadRequestException('هذا الطبيب غير مربوط بالحملة');
    }
    const list = (dto.messages ?? []).map((m) => ({ title: m.title.trim(), body: m.body.replace(/\r\n/g, '\n').trim() }));
    for (const m of list) {
      if (!m.title || !m.body) throw new BadRequestException('كل رسالة تحتاج عنوانًا ونصًا');
      const unknown = unknownPlaceholders(m.body);
      if (unknown.length) throw new BadRequestException(`في رسالة «${m.title}» متغير غير معروف: ${unknown.map((k) => `{{${k}}}`).join('، ')}`);
    }
    await this.ds.transaction(async (em) => {
      await em.getRepository(CampaignMessage).delete({ company_id: companyId, campaign_id: id, doctor_id: doctorId == null ? IsNull() : doctorId });
      for (const [i, m] of list.entries()) await em.getRepository(CampaignMessage).insert({ company_id: companyId, campaign_id: id, doctor_id: doctorId, title: m.title, body: m.body, sort_order: i });
    });
    return this.detail(user, id);
  }

  // ───────────────────────────── the registration link ─────────────────────────────

  private async formView(c: Campaign) {
    return c.form_slug ? { slug: c.form_slug, url: await this.formUrl(c.company_id, Number(c.id)), enabled: !!c.form_enabled } : null;
  }

  /**
   * The readable registration link, motafaredcrm.com/<company>/<campaign>: a part is made once, in English (an Arabic name
   * is translated, english-slug.ts), the first time the link is shown, and then never changes by itself: a link made
   * before (Arabic included) stays exactly as it is, and renaming the campaign keeps its link. Only an admin's own edit
   * (setFormPath) changes it, and the earlier part keeps working.
   */
  private async formUrl(companyId: string, campaignId: number): Promise<string> {
    return `${this.webBase()}/${await this.companyPart(companyId)}/${await this.campaignPart(companyId, campaignId)}`;
  }

  /** The company's part of its registration links: made once, and an Arabic one from before turned into English. */
  private async companyPart(companyId: string): Promise<string> {
    const [co] = await this.ds.query('SELECT name, path_slug AS slug FROM companies WHERE id = ?', [companyId]);
    if (co?.slug) return co.slug;
    const taken = async (x: string) =>
      (await this.ds.query('SELECT 1 FROM companies WHERE path_slug = ? AND id <> ? LIMIT 1', [x, companyId])).length > 0 ||
      (await this.ds.query(`SELECT 1 FROM companies WHERE ${inList('prev_path_slugs')} AND id <> ? LIMIT 1`, [likeArg(x), companyId]).catch(() => [])).length > 0;
    const next = await freeSlug(await englishSlug(co?.name ?? '', PATH_SLUG_MAX), taken, RESERVED_TOP);
    await this.ds.query('UPDATE companies SET path_slug = ? WHERE id = ? AND path_slug IS NULL', [next, companyId]);
    const [{ slug }] = await this.ds.query('SELECT path_slug AS slug FROM companies WHERE id = ?', [companyId]);
    return slug;
  }

  /** The campaign's part of its registration link (see formUrl). */
  private async campaignPart(companyId: string, campaignId: number): Promise<string> {
    const [ca] = await this.ds.query('SELECT path_slug AS slug FROM campaigns WHERE company_id = ? AND id = ?', [companyId, campaignId]);
    return ca?.slug || this.newCampaignPart(companyId, campaignId, null);
  }

  /** Whether a campaign part is in use in the company, as a current link or an earlier one of another campaign. */
  private async campaignPartTaken(companyId: string, campaignId: number, x: string): Promise<boolean> {
    if ((await this.ds.query('SELECT 1 FROM campaigns WHERE company_id = ? AND path_slug = ? AND id <> ? LIMIT 1', [companyId, x, campaignId])).length) return true;
    return (await this.ds.query(`SELECT 1 FROM campaigns WHERE company_id = ? AND id <> ? AND ${inList('prev_path_slugs')} LIMIT 1`, [companyId, campaignId, likeArg(x)]).catch(() => [])).length > 0;
  }

  /** A new English part from the campaign's name (or `typed`); the part it had before keeps working (prev_path_slugs). */
  private async newCampaignPart(companyId: string, campaignId: number, ca: any, typed?: string, tail = ''): Promise<string> {
    const [row] = await this.ds.query('SELECT name FROM campaigns WHERE company_id = ? AND id = ?', [companyId, campaignId]);
    const name = String(row?.name ?? '').slice(0, 255);
    const base = typed ?? `${await englishSlug(name, PATH_SLUG_MAX - tail.length)}${tail}`;
    const next = await freeSlug(base, (x) => this.campaignPartTaken(companyId, campaignId, x));
    if (!ca) {
      await this.ds.query('UPDATE campaigns SET path_slug = ? WHERE company_id = ? AND id = ? AND path_slug IS NULL', [next, companyId, campaignId]);
    } else {
      const prev = ca.slug ? withPrev(ca.prev, ca.slug, next) : ca.prev ?? null;
      await this.ds.query('UPDATE campaigns SET path_slug = ?, prev_path_slugs = ?, path_name = ? WHERE company_id = ? AND id = ?', [next, prev, typed ? '=' : name, companyId, campaignId]);
    }
    const [{ slug }] = await this.ds.query('SELECT path_slug AS slug FROM campaigns WHERE company_id = ? AND id = ?', [companyId, campaignId]);
    return slug;
  }

  /** An admin's own English part for the campaign's registration link; the part it had keeps working and redirects. */
  async setFormPath(user: TenantPrincipal, id: number, dto: CampaignFormPathDto) {
    const companyId = tenantScope(user) as string;
    const c = await this.campaignOf(companyId, id);
    if (!c.form_slug) throw new NotFoundException('لا يوجد رابط تسجيل لهذه الحملة بعد');
    const typed = typedSlug(dto.slug);
    if ('error' in typed) throw new BadRequestException({ message: typed.error, code: 'SLUG_INVALID' });
    const [ca] = await this.ds.query('SELECT path_slug AS slug, prev_path_slugs AS prev FROM campaigns WHERE company_id = ? AND id = ?', [companyId, id]);
    if (ca?.slug !== typed.slug) {
      if (await this.campaignPartTaken(companyId, id, typed.slug)) throw new ConflictException({ message: 'الرابط ده مستخدم لحملة تانية، اختار اسم تاني', code: 'SLUG_TAKEN' });
      await this.newCampaignPart(companyId, id, ca, typed.slug);
    }
    return { form: await this.formView(await this.campaignOf(companyId, id)) };
  }

  /** Makes the campaign's registration link on first call; later switches it on or off. */
  async setForm(user: TenantPrincipal, id: number, dto: CampaignFormDto) {
    const companyId = tenantScope(user) as string;
    const c = await this.campaignOf(companyId, id);
    const enabled = dto.enabled === undefined ? true : !!dto.enabled;
    if (!c.form_slug) await this.ds.query('UPDATE campaigns SET form_slug = ?, form_enabled = ? WHERE company_id = ? AND id = ?', [newSlug(), enabled ? 1 : 0, companyId, id]);
    else await this.ds.query('UPDATE campaigns SET form_enabled = ? WHERE company_id = ? AND id = ?', [enabled ? 1 : 0, companyId, id]);
    return { form: await this.formView(await this.campaignOf(companyId, id)) };
  }

  /** Marks the campaign active or inactive (the campaigns page's toggle and filter). */
  async setActive(user: TenantPrincipal, id: number, dto: CampaignActiveDto) {
    const companyId = tenantScope(user) as string;
    await this.campaignOf(companyId, id);
    await this.ds.query('UPDATE campaigns SET active = ? WHERE company_id = ? AND id = ?', [dto.active ? 1 : 0, companyId, id]);
    return { id, active: !!dto.active };
  }

  /** A new address: the old link stops at once (shared somewhere it should not be, say). */
  async rotateForm(user: TenantPrincipal, id: number) {
    const companyId = tenantScope(user) as string;
    const c = await this.campaignOf(companyId, id);
    if (!c.form_slug) throw new NotFoundException('لا يوجد رابط تسجيل لهذه الحملة بعد');
    // a new link: the old /f/ address and the old readable one both stop working
    const [cur] = await this.ds.query('SELECT name FROM campaigns WHERE company_id = ? AND id = ?', [companyId, id]);
    const tail = `-${Math.random().toString(36).slice(2, 6)}`;
    const fresh = await freeSlug(`${await englishSlug(cur?.name ?? '', PATH_SLUG_MAX - tail.length)}${tail}`, (x) => this.campaignPartTaken(companyId, id, x));
    await this.ds.query('UPDATE campaigns SET form_slug = ?, path_slug = ? WHERE company_id = ? AND id = ?', [newSlug(), fresh, companyId, id]);
    await this.ds.query('UPDATE campaigns SET prev_path_slugs = NULL, path_name = ? WHERE company_id = ? AND id = ?', [String(cur?.name ?? '').slice(0, 255), companyId, id]).catch(() => undefined);
    return { form: await this.formView(await this.campaignOf(companyId, id)) };
  }

  // ───────────────────────────── step 4: Setters (optional) ─────────────────────────────

  /** Setters who already draw this campaign: linked to it by name, or (one-doctor campaign) to its whole doctor. */
  private async setterIds(companyId: string, c: Campaign): Promise<string[]> {
    const rows: any[] = c.doctor_id == null
      ? await this.ds.query('SELECT DISTINCT user_id FROM user_doctors WHERE company_id = ? AND campaign_id = ?', [companyId, c.id])
      : await this.ds.query('SELECT DISTINCT user_id FROM user_doctors WHERE company_id = ? AND doctor_id = ? AND (campaign_id IS NULL OR campaign_id = ?)', [companyId, c.doctor_id, c.id]);
    return rows.map((r) => r.user_id);
  }

  /** The company's active Setters, each with whether they draw this campaign and whether a free slot is left. */
  async setters(user: TenantPrincipal, id: number) {
    const companyId = tenantScope(user) as string;
    const c = await this.campaignOf(companyId, id);
    const linked = new Set(await this.setterIds(companyId, c));
    const rows: any[] = await this.ds.query(
      `SELECT u.id, u.name, u.phone, COUNT(ud.id) AS slots
         FROM company_memberships cm JOIN users u ON u.id = cm.user_id
         LEFT JOIN user_doctors ud ON ud.company_id = cm.company_id AND ud.user_id = cm.user_id
        WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND ${liveUser('u')}
        GROUP BY u.id, u.name, u.phone ORDER BY u.name`,
      [companyId],
    );
    return {
      setters: rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone ?? null, linked: linked.has(r.id), full: !linked.has(r.id) && n(r.slots) >= RANKS.length })),
    };
  }

  /**
   * The chosen Setters draw this campaign through a link of its own, in their first free slot (each Setter has three).
   * Setters left out lose only this campaign's own link; a link to a whole doctor is never touched here.
   */
  async setSetters(user: TenantPrincipal, id: number, dto: CampaignSettersDto) {
    const companyId = tenantScope(user) as string;
    const c = await this.campaignOf(companyId, id);
    if (c.doctor_id == null && !c.all_doctors) {
      const [{ k }] = await this.ds.query('SELECT COUNT(*) AS k FROM campaign_doctors WHERE company_id = ? AND campaign_id = ?', [companyId, id]);
      if (!n(k)) throw new BadRequestException('يُرجى اختيار أطباء الحملة أولًا');
    }
    const wanted = [...new Set(dto.userIds ?? [])];
    const members: any[] = wanted.length
      ? await this.ds.query(`SELECT user_id FROM company_memberships WHERE company_id = ? AND role = 'sales' AND status = 'active' AND user_id IN (${wanted.map(() => '?').join(',')})`, [companyId, ...wanted])
      : [];
    if (members.length !== wanted.length) throw new BadRequestException('أحد الموظفين المختارين غير موجود أو ليس من موظفي الـ Call Center');
    const already = new Set(await this.setterIds(companyId, c));
    const full: string[] = [];
    await this.ds.transaction(async (em) => {
      await em.query(
        `DELETE FROM user_doctors WHERE company_id = ? AND campaign_id = ?${wanted.length ? ` AND user_id NOT IN (${wanted.map(() => '?').join(',')})` : ''}`,
        [companyId, id, ...wanted],
      );
      for (const userId of wanted) {
        if (already.has(userId)) continue;
        const taken = new Set((await em.query('SELECT `rank` FROM user_doctors WHERE company_id = ? AND user_id = ?', [companyId, userId])).map((r: any) => r.rank));
        const rank = RANKS.find((r) => !taken.has(r));
        if (!rank) { full.push(userId); continue; }
        await em.getRepository(UserDoctor).insert({ company_id: companyId, user_id: userId, doctor_id: c.doctor_id == null ? null : Number(c.doctor_id), campaign_id: id, rank } as any);
      }
    });
    if (full.length) {
      const names: any[] = await this.ds.query(`SELECT name FROM users WHERE id IN (${full.map(() => '?').join(',')})`, full);
      throw new ConflictException({
        message: `لم يُربط: ${names.map((x) => x.name).join('، ')}؛ لأن لكل منهم ثلاثة مصادر بالفعل. يمكن تحرير مكان من صفحة التوزيع.`,
        code: 'SETTER_SLOTS_FULL',
      });
    }
    return this.setters(user, id);
  }

  // ───────────────────────────── step 6: results page ─────────────────────────────

  /** The readable address of the campaign's results link (/campaign/<campaign name>), made the first time it is shown. */
  private async campaignAlias(companyId: string, campaignId: number, fresh = false): Promise<string> {
    const [c] = await this.ds.query('SELECT name FROM campaigns WHERE company_id = ? AND id = ?', [companyId, campaignId]);
    return renewAlias((sql, params) => this.ds.query(sql, params), 'campaign_portals', 'company_id = ? AND campaign_id = ?', [companyId, campaignId], c?.name ?? '', fresh);
  }

  /** The readable address of one doctor's link in a campaign (/campaign/<campaign>-<doctor>). */
  private async doctorAlias(companyId: string, campaignId: number, doctorId: number, fresh = false): Promise<string> {
    const [r] = await this.ds.query(
      'SELECT c.name AS campaign, d.name AS doctor FROM campaigns c JOIN doctors d ON d.company_id = c.company_id AND d.id = ? WHERE c.company_id = ? AND c.id = ?',
      [doctorId, companyId, campaignId],
    );
    return renewAlias(
      (sql, params) => this.ds.query(sql, params), 'campaign_doctor_portals', 'company_id = ? AND campaign_id = ? AND doctor_id = ?', [companyId, campaignId, doctorId],
      `${r?.campaign ?? ''} - ${r?.doctor ?? ''}`, fresh,
    );
  }

  private async portalView(companyId: string, campaignId: number) {
    const [p] = await this.ds.query('SELECT * FROM campaign_portals WHERE company_id = ? AND campaign_id = ?', [companyId, campaignId]);
    if (!p) return null;
    const alias = p.alias ?? (await this.campaignAlias(companyId, campaignId));
    return { slug: alias, url: `${this.webBase()}/campaign/${alias}`, enabled: !!Number(p.enabled), lastSeenAt: iso(p.last_seen_at), updatedAt: iso(p.updated_at) };
  }

  /** Creates the results link on first call (a password is required then); later changes the password or switches it. */
  async setPortal(user: TenantPrincipal, id: number, dto: CampaignPortalDto) {
    const companyId = tenantScope(user) as string;
    await this.campaignOf(companyId, id);
    const [existing] = await this.ds.query('SELECT campaign_id FROM campaign_portals WHERE company_id = ? AND campaign_id = ?', [companyId, id]);
    if (!existing) {
      if (!dto.password) throw new BadRequestException('يُرجى تحديد كلمة مرور لرابط النتائج');
      await this.ds.query(
        'INSERT INTO campaign_portals (company_id, campaign_id, slug, password_hash, password_enc, enabled, updated_by) VALUES (?,?,?,?,?,?,?)',
        [companyId, id, newSlug(), await argon2.hash(dto.password), sealLinkPassword(dto.password), dto.enabled === false ? 0 : 1, user.id],
      );
    } else {
      const sets: string[] = ['updated_by = ?'];
      const args: unknown[] = [user.id];
      // a new password or a stop ends every open session on the results page
      if (dto.password) { sets.push('password_hash = ?', 'password_enc = ?', 'token_version = token_version + 1'); args.push(await argon2.hash(dto.password), sealLinkPassword(dto.password)); }
      if (dto.enabled !== undefined) { sets.push('enabled = ?'); args.push(dto.enabled ? 1 : 0); if (!dto.enabled) sets.push('token_version = token_version + 1'); }
      await this.ds.query(`UPDATE campaign_portals SET ${sets.join(', ')} WHERE company_id = ? AND campaign_id = ?`, [...args, companyId, id]);
    }
    return { portal: await this.portalView(companyId, id) };
  }

  /** The results link's password, for the admin to see and copy again (null on a link made before it was kept). */
  async portalPassword(user: TenantPrincipal, id: number) {
    const companyId = tenantScope(user) as string;
    await this.campaignOf(companyId, id);
    const [p] = await this.ds.query('SELECT password_enc FROM campaign_portals WHERE company_id = ? AND campaign_id = ?', [companyId, id]);
    if (!p) throw new NotFoundException('لا يوجد رابط نتائج لهذه الحملة بعد');
    return { password: openLinkPassword(p.password_enc) };
  }

  /** A new address: the old link stops working at once. */
  async rotatePortal(user: TenantPrincipal, id: number) {
    const companyId = tenantScope(user) as string;
    const res: any = await this.ds.query(
      'UPDATE campaign_portals SET slug = ?, token_version = token_version + 1, updated_by = ? WHERE company_id = ? AND campaign_id = ?',
      [newSlug(), user.id, companyId, id],
    );
    if (!n(res?.affectedRows)) throw new NotFoundException('لا يوجد رابط نتائج لهذه الحملة بعد');
    // the readable address changes too, so the old link stops working
    await this.campaignAlias(companyId, id, true);
    return { portal: await this.portalView(companyId, id) };
  }

  // ───────────────────────────── each doctor's own results link ─────────────────────────────

  /** The doctors a campaign books for: its own doctor, its listed doctors, or every active doctor. */
  private async doctorsOf(companyId: string, c: Campaign): Promise<{ id: number; name: string }[]> {
    const rows: any[] = c.doctor_id != null
      ? await this.ds.query('SELECT id, name FROM doctors WHERE company_id = ? AND id = ?', [companyId, c.doctor_id])
      : c.all_doctors
        ? await this.ds.query('SELECT id, name FROM doctors WHERE company_id = ? AND active = 1 ORDER BY name', [companyId])
        : await this.ds.query(
            'SELECT d.id, d.name FROM campaign_doctors cd JOIN doctors d ON d.company_id = cd.company_id AND d.id = cd.doctor_id WHERE cd.company_id = ? AND cd.campaign_id = ? ORDER BY d.name',
            [companyId, c.id],
          );
    return rows.map((r) => ({ id: Number(r.id), name: r.name }));
  }

  async doctorLinks(user: TenantPrincipal, id: number) {
    const companyId = tenantScope(user) as string;
    const c = await this.campaignOf(companyId, id);
    const links: any[] = await this.ds.query('SELECT doctor_id, slug, alias, enabled, last_seen_at, password_enc FROM campaign_doctor_portals WHERE company_id = ? AND campaign_id = ?', [companyId, id]);
    for (const l of links) if (!l.alias) l.alias = await this.doctorAlias(companyId, id, Number(l.doctor_id));
    const byDoctor = new Map(links.map((l) => [Number(l.doctor_id), l]));
    return {
      doctors: (await this.doctorsOf(companyId, c)).map((d) => {
        const l = byDoctor.get(d.id);
        return { doctorId: d.id, name: d.name, link: l ? { url: `${this.webBase()}/campaign/${l.alias ?? l.slug}`, enabled: !!Number(l.enabled), lastSeenAt: iso(l.last_seen_at), password: openLinkPassword(l.password_enc) } : null };
      }),
    };
  }

  /** Creates a doctor's link (a password is needed then), or changes its password / switches it on or off. */
  async setDoctorLink(user: TenantPrincipal, id: number, doctorId: number, dto: CampaignPortalDto) {
    const companyId = tenantScope(user) as string;
    const c = await this.campaignOf(companyId, id);
    if (!(await this.doctorsOf(companyId, c)).some((d) => d.id === doctorId)) throw new BadRequestException('هذا الطبيب ليس ضمن أطباء الحملة');
    const [existing] = await this.ds.query('SELECT doctor_id FROM campaign_doctor_portals WHERE company_id = ? AND campaign_id = ? AND doctor_id = ?', [companyId, id, doctorId]);
    if (!existing) {
      if (!dto.password) throw new BadRequestException('يُرجى تحديد كلمة مرور لرابط الطبيب');
      await this.ds.query(
        'INSERT INTO campaign_doctor_portals (company_id, campaign_id, doctor_id, slug, password_hash, password_enc, enabled, updated_by) VALUES (?,?,?,?,?,?,?,?)',
        [companyId, id, doctorId, newSlug(), await argon2.hash(dto.password), sealLinkPassword(dto.password), dto.enabled === false ? 0 : 1, user.id],
      );
    } else {
      const sets: string[] = ['updated_by = ?'];
      const args: unknown[] = [user.id];
      if (dto.password) { sets.push('password_hash = ?', 'password_enc = ?', 'token_version = token_version + 1'); args.push(await argon2.hash(dto.password), sealLinkPassword(dto.password)); }
      if (dto.enabled !== undefined) { sets.push('enabled = ?'); args.push(dto.enabled ? 1 : 0); if (!dto.enabled) sets.push('token_version = token_version + 1'); }
      await this.ds.query(`UPDATE campaign_doctor_portals SET ${sets.join(', ')} WHERE company_id = ? AND campaign_id = ? AND doctor_id = ?`, [...args, companyId, id, doctorId]);
    }
    return this.doctorLinks(user, id);
  }

  async rotateDoctorLink(user: TenantPrincipal, id: number, doctorId: number) {
    const companyId = tenantScope(user) as string;
    const res: any = await this.ds.query(
      'UPDATE campaign_doctor_portals SET slug = ?, token_version = token_version + 1, updated_by = ? WHERE company_id = ? AND campaign_id = ? AND doctor_id = ?',
      [newSlug(), user.id, companyId, id, doctorId],
    );
    if (!n(res?.affectedRows)) throw new NotFoundException('لا يوجد رابط لهذا الطبيب بعد');
    await this.doctorAlias(companyId, id, doctorId, true);
    return this.doctorLinks(user, id);
  }

  // ───────────────────────────── the public results page ─────────────────────────────

  /** The link an address names: the campaign's own, or one doctor's (doctorId set). */
  private async bySlug(slug: string) {
    let s = String(slug || '');
    try { s = decodeURIComponent(s); } catch { /* already plain */ }
    s = s.slice(0, 80);
    if (!s) return null;
    const own = 'SELECT p.*, NULL AS doctor_id, NULL AS doctorName, c.name AS campaignName FROM campaign_portals p JOIN campaigns c ON c.company_id = p.company_id AND c.id = p.campaign_id';
    const doctors = `SELECT p.*, d.name AS doctorName, d.active AS doctorActive, c.name AS campaignName FROM campaign_doctor_portals p
         JOIN campaigns c ON c.company_id = p.company_id AND c.id = p.campaign_id
         JOIN doctors d ON d.company_id = p.company_id AND d.id = p.doctor_id`;
    const [p] = await this.ds.query(`${own} WHERE p.slug = ? OR p.alias = ?`, [s, s]);
    if (p) return p;
    const [d] = await this.ds.query(`${doctors} WHERE p.slug = ? OR p.alias = ?`, [s, s]);
    if (d) return Number(d.doctorActive) ? d : null;
    // an earlier address (an Arabic one from before the links turned English); not after the link was re-issued
    const [op] = await this.ds.query(`${own} WHERE ${inList('p.prev_aliases')} LIMIT 1`, [likeArg(s)]).catch(() => []);
    if (op) return op;
    const [od] = await this.ds.query(`${doctors} WHERE ${inList('p.prev_aliases')} LIMIT 1`, [likeArg(s)]).catch(() => []);
    return od && Number(od.doctorActive) ? od : null;
  }

  private portalTable(p: any) {
    return p.doctor_id == null ? 'campaign_portals' : 'campaign_doctor_portals';
  }

  async login(slug: string, password: unknown) {
    if (typeof password !== 'string' || !password) throw new BadRequestException('يُرجى إدخال كلمة المرور');
    const p = await this.bySlug(slug);
    const ok = !!p && !!Number(p.enabled);
    // one answer for a wrong password, an unknown address and a stopped link, timed alike
    this.dummyHash ??= argon2.hash('not-a-real-campaign-password');
    const matches = await argon2.verify(ok ? p.password_hash : await this.dummyHash, password).catch(() => false);
    if (!ok || !matches) throw new UnauthorizedException(NOT_USABLE);
    await this.ds.query(
      `UPDATE ${this.portalTable(p)} SET last_seen_at = CURRENT_TIMESTAMP(3) WHERE company_id = ? AND campaign_id = ?${p.doctor_id == null ? '' : ' AND doctor_id = ?'}`,
      p.doctor_id == null ? [p.company_id, p.campaign_id] : [p.company_id, p.campaign_id, p.doctor_id],
    );
    const doctorId = p.doctor_id == null ? null : Number(p.doctor_id);
    const token = await this.jwt.signAsync({ kind: 'campaign', companyId: p.company_id, campaignId: Number(p.campaign_id), doctorId, tv: Number(p.token_version) }, { expiresIn: TOKEN_TTL });
    return { token, campaign: { name: p.campaignName }, doctor: doctorId === null ? null : { name: p.doctorName } };
  }

  private async session(slug: string, authorization: string | undefined) {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
    if (!token) throw new UnauthorizedException('يُرجى تسجيل الدخول أولًا');
    let payload: any;
    try { payload = await this.jwt.verifyAsync(token); } catch { throw new UnauthorizedException('انتهت الجلسة. يُرجى تسجيل الدخول من جديد.'); }
    if (payload?.kind !== 'campaign') throw new UnauthorizedException('هذه الجلسة لا تخص صفحة الحملة');
    const p = await this.bySlug(slug);
    const doctorId = p?.doctor_id == null ? null : Number(p.doctor_id);
    if (
      !p || !Number(p.enabled) || p.company_id !== payload.companyId || Number(p.campaign_id) !== Number(payload.campaignId) ||
      (payload.doctorId ?? null) !== doctorId || Number(p.token_version) !== Number(payload.tv)
    ) {
      throw new UnauthorizedException(CHANGED);
    }
    return { companyId: p.company_id as string, campaignId: Number(p.campaign_id), name: p.campaignName as string, doctorId, doctorName: (p.doctorName ?? null) as string | null };
  }

  /**
   * The campaign from its first lead to today, in counts only: leads, reached, booked, attended, no-shows, plans started,
   * per day and per doctor. No client's name or number ever leaves through this page.
   */
  async stats(slug: string, authorization: string | undefined, q: { from?: string; to?: string }) {
    const s = await this.session(slug, authorization);
    const [first] = await this.ds.query('SELECT MIN(created_at) AS at FROM leads WHERE company_id = ? AND campaign_id = ?', [s.companyId, s.campaignId]);
    // a doctor sees only his own doctors-table row: the table is for the campaign's own link
    const today = cairoDay();
    const firstDay = first?.at ? (cairoDayOfStamp(first.at) as string) : today;
    const from = isDay(q.from) && q.from >= firstDay ? q.from : firstDay;
    const to = isDay(q.to) && q.to <= today && q.to >= from ? q.to : today;
    const range = [sqlStamp(cairoDayRange(from).start), sqlStamp(cairoDayRange(to).end)];

    const facts: any[] = await this.ds.query(
      `SELECT l.id, l.created_at AS at, l.status, l.status_id AS statusId, COALESCE(l.doctor_id, c.doctor_id) AS doctorId,
              EXISTS (SELECT 1 FROM call_results r WHERE r.company_id = l.company_id AND r.lead_id = l.id) AS called,
              EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id) AS booked,
              EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id AND b.status = 'examined') AS attended,
              EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id AND b.status = 'no_show') AS noShow,
              EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id AND b.status = 'cancelled')
                AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id AND b.status <> 'cancelled') AS cancelled,
              EXISTS (SELECT 1 FROM fin_cases f JOIN bookings b ON b.company_id = f.company_id AND b.id = f.booking_id
                       WHERE f.company_id = l.company_id AND b.lead_id = l.id AND f.plan_started = 1) AS plan
         FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
        WHERE l.company_id = ? AND l.campaign_id = ? AND l.created_at >= ? AND l.created_at < ?${s.doctorId === null ? '' : ' AND COALESCE(l.doctor_id, c.doctor_id) = ?'}`,
      [s.companyId, s.campaignId, ...range, ...(s.doctorId === null ? [] : [s.doctorId])],
    );
    const REACHED = new Set(['interested', 'very_interested', 'follow_up', 'not_interested', 'booked', 'examined', 'no_show', 'won']);
    const totals = { leads: 0, called: 0, reached: 0, booked: 0, attended: 0, noShow: 0, cancelled: 0, plans: 0, waiting: 0, unreachable: 0, notInterested: 0, won: 0 };
    const byStatus = new Map<number, number>();
    const days = new Map<string, { day: string; leads: number; booked: number; attended: number }>();
    const byDoctor = new Map<number, { booked: number; attended: number }>();
    for (const f of facts) {
      const day = cairoDayOfStamp(f.at) as string;
      const booked = !!n(f.booked);
      const attended = !!n(f.attended);
      totals.leads++;
      if (n(f.called)) totals.called++;
      if (booked || REACHED.has(f.status)) totals.reached++;
      if (booked) totals.booked++;
      if (attended) totals.attended++;
      if (n(f.noShow)) totals.noShow++;
      if (n(f.cancelled)) totals.cancelled++;
      if (n(f.plan)) totals.plans++;
      if (f.status === 'new') totals.waiting++;
      if (f.status === 'unreachable') totals.unreachable++;
      if (f.status === 'not_interested') totals.notInterested++;
      if (f.status === 'won') totals.won++;
      if (f.statusId != null) byStatus.set(Number(f.statusId), (byStatus.get(Number(f.statusId)) ?? 0) + 1);
      const d = days.get(day) ?? { day, leads: 0, booked: 0, attended: 0 };
      d.leads++; if (booked) d.booked++; if (attended) d.attended++;
      days.set(day, d);
      if (booked && f.doctorId != null) {
        const doc = byDoctor.get(Number(f.doctorId)) ?? { booked: 0, attended: 0 };
        doc.booked++; if (attended) doc.attended++;
        byDoctor.set(Number(f.doctorId), doc);
      }
    }
    // every day of the range, so the chart has no holes
    const series: { day: string; leads: number; booked: number; attended: number }[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) series.push(days.get(d) ?? { day: d, leads: 0, booked: 0, attended: 0 });
    const names = new Map<number, string>(
      byDoctor.size
        ? (await this.ds.query(`SELECT id, name FROM doctors WHERE company_id = ? AND id IN (${[...byDoctor.keys()].map(() => '?').join(',')})`, [s.companyId, ...byDoctor.keys()])).map((r: any) => [Number(r.id), r.name])
        : [],
    );
    const [svc] = await this.ds.query('SELECT s.name FROM campaigns c JOIN services s ON s.company_id = c.company_id AND s.id = c.service_id WHERE c.company_id = ? AND c.id = ?', [s.companyId, s.campaignId]);
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
    // the company's own statuses, in its order: what each lead's last call ended on (switched-off ones still count)
    const defs: any[] = await this.ds.query('SELECT id, label, kind, color, active FROM lead_statuses WHERE company_id = ? ORDER BY sort_order, id', [s.companyId]);
    const statuses = defs
      .map((d) => ({ id: Number(d.id), label: d.label, kind: d.kind, color: d.color ?? null, count: byStatus.get(Number(d.id)) ?? 0, active: !!Number(d.active) }))
      .filter((d) => d.active || d.count > 0)
      .map(({ active, ...d }) => d);
    // a doctor's page also shows the whole campaign in two numbers, for scale
    let campaignTotals: { leads: number; booked: number } | null = null;
    if (s.doctorId !== null) {
      const [ct] = await this.ds.query(
        `SELECT COUNT(*) AS leads, SUM(EXISTS (SELECT 1 FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id)) AS booked
           FROM leads l WHERE l.company_id = ? AND l.campaign_id = ? AND l.created_at >= ? AND l.created_at < ?`,
        [s.companyId, s.campaignId, ...range],
      );
      campaignTotals = { leads: n(ct?.leads), booked: n(ct?.booked) };
    }
    return {
      doctor: s.doctorId === null ? null : { name: s.doctorName },
      campaignTotals,
      statuses,
      campaign: { name: s.name, service: svc?.name ?? null, firstDay },
      period: { from, to },
      totals,
      rates: { reached: pct(totals.reached, totals.leads), booked: pct(totals.booked, totals.leads), attended: pct(totals.attended, totals.booked), plans: pct(totals.plans, totals.attended), won: pct(totals.won, totals.leads) },
      series,
      doctors: s.doctorId !== null ? [] : [...byDoctor.entries()].map(([id, v]) => ({ name: names.get(id) ?? '—', ...v })).sort((a, b) => b.booked - a.booked),
      generatedAt: new Date().toISOString(),
      /** The company's own words, so the public page says «المشروع» where a clinic says «الدكتور». */
      terms: await companyTerms(this.ds, s.companyId),
    };
  }

  // ───────────────────────────── moving and deleting ─────────────────────────────

  private isGeneral(c: Campaign) {
    return c.doctor_id == null && GENERAL_NAMES.includes(c.name);
  }

  /**
   * Moves a campaign's leads (with the uploads they came in) and/or its linked sheets to another campaign of the company.
   * A lead keeps everything else: its rep, its calls, its bookings. Moving into a one-doctor campaign drops the doctor a
   * several-doctor campaign had picked for the lead, so the lead belongs to the new campaign's doctor.
   */
  async move(user: TenantPrincipal, id: number, body: { toCampaignId?: unknown; leads?: unknown; sheets?: unknown }) {
    const companyId = tenantScope(user) as string;
    const toId = Number(body?.toCampaignId);
    if (!Number.isInteger(toId) || toId <= 0) throw new BadRequestException('اختر الحملة التي تُنقل إليها');
    if (toId === id) throw new BadRequestException('اختر حملة غير هذه الحملة');
    const moveLeads = body?.leads !== false;
    const moveSheets = body?.sheets !== false;
    if (!moveLeads && !moveSheets) throw new BadRequestException('اختر ما يُنقل: الليدز أو الشيتات');
    return this.ds.transaction(async (em) => {
      const from = await this.campaignOf(companyId, id, em);
      const to = await this.campaignOf(companyId, toId, em);
      let leads = 0;
      let sheets = 0;
      if (moveLeads) {
        const r: any = await em.query(
          `UPDATE leads SET campaign_id = ?${to.doctor_id != null ? ', doctor_id = NULL' : ''} WHERE company_id = ? AND campaign_id = ?`,
          [toId, companyId, id],
        );
        leads = Number(r?.affectedRows ?? 0);
        await em.query('UPDATE uploads SET campaign_id = ? WHERE company_id = ? AND campaign_id = ?', [toId, companyId, id]);
      }
      if (moveSheets) {
        // a sheet on the old campaign's service takes the new campaign's; a service of its own goes along
        const r: any = await em.query(
          'UPDATE doctor_sheets SET campaign_id = ?, doctor_id = ?, service_id = CASE WHEN service_id = ? THEN ? ELSE service_id END WHERE company_id = ? AND campaign_id = ?',
          [toId, to.doctor_id ?? null, from.service_id ?? null, to.service_id ?? null, companyId, id],
        );
        sheets = Number(r?.affectedRows ?? 0);
      }
      return { ok: true, from: { id, name: from.name }, to: { id: toId, name: to.name }, leads, sheets };
    });
  }

  /**
   * Deletes a campaign, only once nothing hangs on it: no leads and no linked sheets (move them first). Its doctors,
   * messages, results link and the Call Center links to it go with it; uploads that are left with no leads are cleared.
   */
  async remove(user: TenantPrincipal, id: number) {
    const companyId = tenantScope(user) as string;
    return this.ds.transaction(async (em) => {
      const c = await this.campaignOf(companyId, id, em);
      if (this.isGeneral(c)) throw new BadRequestException('لا يمكن حذف حملة الليدز العامة');
      const [{ n: leads }] = await em.query('SELECT COUNT(*) AS n FROM leads WHERE company_id = ? AND campaign_id = ?', [companyId, id]);
      const [{ n: sheets }] = await em.query('SELECT COUNT(*) AS n FROM doctor_sheets WHERE company_id = ? AND campaign_id = ?', [companyId, id]);
      if (Number(leads) > 0 || Number(sheets) > 0) {
        throw new ConflictException({
          message: `لا يمكن حذف «${c.name}»: فيها ${Number(leads)} ليد و${Number(sheets)} شيت. انقلها إلى حملة أخرى أولًا ثم احذفها.`,
          leads: Number(leads), sheets: Number(sheets),
        });
      }
      // uploads whose leads were moved away (or never kept) hold nothing any more
      await em.query('DELETE FROM uploads WHERE company_id = ? AND campaign_id = ? AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.company_id = uploads.company_id AND l.upload_id = uploads.id)', [companyId, id]);
      const [{ n: uploads }] = await em.query('SELECT COUNT(*) AS n FROM uploads WHERE company_id = ? AND campaign_id = ?', [companyId, id]);
      if (Number(uploads) > 0) throw new ConflictException('ما زالت ملفات مرفوعة مرتبطة بهذه الحملة؛ انقل الليدز أولًا');
      await em.query('DELETE FROM user_doctors WHERE company_id = ? AND campaign_id = ?', [companyId, id]);
      await em.getRepository(Campaign).delete({ company_id: companyId, id } as any);
      return { ok: true, id, name: c.name };
    });
  }
}
