import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository, SelectQueryBuilder } from 'typeorm';
import { cairoDateTime, cairoDay, cairoWallStamp } from '../../common/clock/cairo-clock';
import { repeatInfo } from './lead-returns';
import { toCanonicalPhone } from '../../common/phone/phone';
import { escapeLike, foldSql, foldText } from '../../common/text/arabic-fold';
import { OUTCOME_LABELS } from '../plan-followup/plan-followup.logic';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { Campaign } from '../../domain/core/campaign.entity';
import { Doctor } from '../../domain/core/doctor.entity';
import { Lead, LEAD_STATUSES, LeadStatus } from '../../domain/core/lead.entity';
import { archiveLeads, restoreLead } from '../../domain/core/lead-archive';
import { linkToArchived } from '../../domain/core/lead-archived-link';
import { LeadPhone } from '../../domain/core/lead-phone.entity';
import { Service } from '../../domain/core/service.entity';
import { Booking } from '../../domain/history/booking.entity';
import { CallLogEntry } from '../../domain/history/call-log-entry.entity';
import { CallResult } from '../../domain/history/call-result.entity';
import { LeadHandover } from '../../domain/history/lead-handover.entity';
import { Reminder } from '../../domain/history/reminder.entity';
import { CompanyMembership, MembershipStatus } from '../../modules/company-memberships/entities/company-membership.entity';
import { CreateLeadDto, LeadListQuery, PastVisitDto, UpdateLeadDto } from './dto/leads.dto';
import { doctorChanges } from '../../domain/core/lead-doctor';
import { dropAutoReminders, logBookingEvent, recordPastVisit, upsertReminder } from '../../domain/booking-lifecycle';
import { LeadStatusDef } from '../../domain/core/lead-status.entity';
import { unlockLead } from '../../modules/mobile/lifecycle/lead-lock';

const MAX_PAGE = 200;
const DEFAULT_PAGE = 50;
const isDuplicate = (e: any) => (e?.code ?? e?.driverError?.code) === 'ER_DUP_ENTRY';

/** "2026-03-31" → "2026-04-01": calendar arithmetic on the day itself, so a DST change cannot shift it. */
const nextDay = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
};

interface Scope {
  companyId: string;
  /** scope.all_teams: every team; otherwise the caller's own team only. */
  all: boolean;
  teamId: number | null;
}

type PhoneKind = 'phone' | 'whatsapp' | 'alt';

/** Statuses that only a booking's result can give (recorded from the bookings page or «كشف تم بالفعل»). */
const VISIT_RESULTS: readonly string[] = ['examined', 'no_show'];
/** Statuses that close the lead: its follow-ups go, as when a rep closes it. */
const CLOSING: readonly string[] = ['not_interested', 'unreachable', 'won'];
/** Statuses still being worked: a call-back day and hour may go with them (and must, with «متابعة لاحقة»). */
const OPEN: readonly string[] = ['new', 'no_answer', 'interested', 'very_interested', 'follow_up'];

/** A status chosen by hand, checked and ready to write. */
interface StatusChoice {
  /** False when only a call-back is being set on the status the lead already has. */
  changed: boolean;
  remindAt: Date | null;
  status: LeadStatus;
  statusId: number | null;
  booking: { at: Date; wall: string; serviceId: number | null; doctorId: number | null; caseName: string | null } | null;
}

/**
 * Leads on the rebuilt schema for the dashboard (the original's /admin/leads): the filtered list, counts per
 * status, one lead with its timeline, and manual entry and correction. A lead belongs to a campaign of a unit
 * (the original's doctor); a team lead sees and touches only the units of their own team. "A number belongs to
 * one lead per company" is enforced by lead_phones' unique key, so a race cannot slip a duplicate in.
 */
@Injectable()
export class LeadsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
    @InjectRepository(Campaign) private readonly campaigns: Repository<Campaign>,
    @InjectRepository(CompanyMembership) private readonly memberships: Repository<CompanyMembership>,
  ) {}

  private scope(user: TenantPrincipal): Scope {
    return { companyId: tenantScope(user) as string, all: hasPermission(user, 'scope.all_teams'), teamId: user.team_id ?? null };
  }

  /** The lead rows the caller may see, joined to campaign, unit and owner. */
  private base(s: Scope): SelectQueryBuilder<Lead> {
    const qb = this.leads
      .createQueryBuilder('l')
      .innerJoin(Campaign, 'c', 'c.id = l.campaign_id AND c.company_id = l.company_id')
      .leftJoin(Doctor, 'd', 'd.id = COALESCE(l.doctor_id, c.doctor_id) AND d.company_id = l.company_id')
      // the company's own word for the last call's result
      // (only while it still describes the lead: a booking or a visit moves the status past the last call's word)
      .leftJoin('lead_statuses', 'ls', 'ls.id = l.status_id AND ls.company_id = l.company_id AND ls.kind = l.status')
      .where('l.company_id = :company', { company: s.companyId });
    if (!s.all) qb.andWhere(s.teamId === null ? '1 = 0' : 'd.team_id = :team', { team: s.teamId });
    return qb;
  }

  private applyFilters(qb: SelectQueryBuilder<Lead>, f: LeadListQuery) {
    const statuses = String(f.status ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter((x): x is LeadStatus => (LEAD_STATUSES as readonly string[]).includes(x));
    if (statuses.length) qb.andWhere('l.status IN (:...statuses)', { statuses });
    // «deleted» (archived) leads are only listed when asked for by name
    else qb.andWhere("l.status <> 'archived'");
    if (f.source) qb.andWhere('l.source = :source', { source: f.source });
    if (f.owner === 'none') qb.andWhere('l.owner_user_id IS NULL');
    else if (f.owner) qb.andWhere('l.owner_user_id = :owner', { owner: f.owner });
    if (f.doctor_id) qb.andWhere('d.id = :doctor', { doctor: f.doctor_id });
    if (f.campaign_id) qb.andWhere('c.id = :campaign', { campaign: f.campaign_id });
    // Cairo calendar days, inclusive: [from 00:00, to + 1 day 00:00) in Cairo time.
    if (f.from) qb.andWhere('l.created_at >= :fromAt', { fromAt: cairoDateTime(f.from) });
    if (f.to) qb.andWhere('l.created_at < :toAt', { toAt: cairoDateTime(nextDay(f.to)) });
    const text = (f.q ?? '').trim();
    if (text) {
      const digits = text.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '');
      if (digits.length >= 4) {
        // the stored numbers are as typed; strip separators on the SQL side too
        const plain = (col: string) => `REPLACE(REPLACE(REPLACE(COALESCE(${col}, ''), ' ', ''), '-', ''), '+', '')`;
        const like = `%${escapeLike(digits.replace(/^0+/, ''))}%`;
        qb.andWhere(`(${plain('l.phone')} LIKE :d OR ${plain('l.whatsapp_phone')} LIKE :d OR ${plain('l.alt_phone')} LIKE :d)`, { d: like });
      } else {
        const folded = `%${escapeLike(foldText(text))}%`;
        // the name a booking was made under (the case) finds the lead too
        qb.andWhere(`(${foldSql('l.name')} LIKE :t OR ${foldSql('l.alt_name')} LIKE :t OR EXISTS (SELECT 1 FROM bookings bq WHERE bq.company_id = l.company_id AND bq.lead_id = l.id AND ${foldSql('bq.case_name')} LIKE :t))`, { t: folded });
      }
    }
    return qb;
  }

  /** The caller's leads under the list's filters, joined as `l` (lead), `c` (campaign) and `d` (unit), for other reads to build on. */
  filtered(user: TenantPrincipal, f: LeadListQuery): SelectQueryBuilder<Lead> {
    return this.applyFilters(this.base(this.scope(user)), f);
  }

  async list(user: TenantPrincipal, f: LeadListQuery) {
    const s = this.scope(user);
    const limit = Math.min(f.limit ?? DEFAULT_PAGE, MAX_PAGE);
    const offset = f.offset ?? 0;
    const qb = this.applyFilters(this.base(s), f)
      .leftJoin('l.owner', 'm')
      .leftJoin('m.user', 'u')
      .select([
        'l.id AS id', 'l.name AS name', 'l.phone AS phone', 'l.whatsapp_phone AS whatsapp_phone', 'l.alt_name AS alt_name',
        'l.alt_phone AS alt_phone', 'l.status AS status', 'l.source AS source', 'l.owner_user_id AS owner_user_id',
        'l.campaign_id AS campaign_id', 'l.service_id AS service_id', 'l.status_id AS status_id', 'l.notes AS notes', 'l.created_at AS created_at', 'l.version AS version', 'l.contacted_before AS contacted_before', 'l.root_lead_id AS root_lead_id',
        'c.name AS campaign_name', 'd.id AS doctor_id', 'd.name AS doctor_name', 'u.name AS owner_name', 'ls.label AS status_label', 'ls.color AS status_color',
      ])
      .orderBy('l.id', 'DESC')
      .limit(limit)
      .offset(offset);
    const [rows, total] = await Promise.all([qb.getRawMany(), this.applyFilters(this.base(s), f).getCount()]);
    const repeats = await this.repeats(s.companyId, rows);
    return {
      leads: rows.map((r) => ({ ...r, ...repeats(r), id: Number(r.id), version: Number(r.version ?? 1), contacted_before: !!Number(r.contacted_before ?? 0), campaign_id: Number(r.campaign_id), status_id: r.status_id == null ? null : Number(r.status_id), doctor_id: Number(r.doctor_id), service_id: r.service_id == null ? null : Number(r.service_id) })),
      total,
      limit,
      offset,
    };
  }

  /** Per status for the same filters (minus the status filter itself), plus the pool still to be worked. */
  async counts(user: TenantPrincipal, f: LeadListQuery) {
    const s = this.scope(user);
    const rows: { status: LeadStatus; pooled: string; n: string }[] = await this.applyFilters(this.base(s), { ...f, status: undefined })
      .select('l.status', 'status')
      .addSelect('(l.owner_user_id IS NULL)', 'pooled')
      .addSelect('COUNT(*)', 'n')
      .groupBy('l.status')
      .addGroupBy('pooled')
      .getRawMany();
    const by_status: Partial<Record<LeadStatus, number>> = {};
    let total = 0;
    let unassigned_live = 0;
    for (const r of rows) {
      const n = Number(r.n);
      total += n;
      by_status[r.status] = (by_status[r.status] ?? 0) + n;
      if (Number(r.pooled) && (r.status === 'new' || r.status === 'no_answer')) unassigned_live += n;
    }
    // the «deleted» leads are counted on their own, outside the total, so the list can offer them
    const archived = await this.applyFilters(this.base(s), { ...f, status: 'archived' }).getCount();
    if (archived) by_status.archived = archived;
    return { total, by_status, unassigned_live };
  }

  private async findInScope(user: TenantPrincipal, id: number) {
    const s = this.scope(user);
    const lead = await this.base(s).andWhere('l.id = :id', { id }).getOne();
    if (!lead) throw new NotFoundException({ message: 'العميل غير موجود', code: 'LEAD_NOT_FOUND' });
    return lead;
  }

  async get(user: TenantPrincipal, id: number) {
    await this.findInScope(user, id);
    const one = await this.base(this.scope(user))
      .andWhere('l.id = :id', { id })
      .leftJoin('l.owner', 'm')
      .leftJoin('m.user', 'u')
      .select([
        'l.id AS id', 'l.name AS name', 'l.phone AS phone', 'l.whatsapp_phone AS whatsapp_phone', 'l.alt_name AS alt_name',
        'l.alt_phone AS alt_phone', 'l.status AS status', 'l.source AS source', 'l.owner_user_id AS owner_user_id',
        'l.campaign_id AS campaign_id', 'l.service_id AS service_id', 'l.status_id AS status_id', 'l.notes AS notes', 'l.created_at AS created_at', 'l.version AS version', 'l.contacted_before AS contacted_before', 'l.root_lead_id AS root_lead_id',
        'l.whatsapp_count AS whatsapp_count', 'l.claimed_at AS claimed_at',
        'c.name AS campaign_name', 'd.id AS doctor_id', 'd.name AS doctor_name', 'u.name AS owner_name',
      ])
      .getRawOne();
    const repeats = await this.repeats(this.scope(user).companyId, [one]);
    return { ...one, ...repeats(one), id: Number(one.id), version: Number(one.version ?? 1), contacted_before: !!Number(one.contacted_before ?? 0), campaign_id: Number(one.campaign_id), status_id: one.status_id == null ? null : Number(one.status_id), doctor_id: Number(one.doctor_id), service_id: one.service_id == null ? null : Number(one.service_id) };
  }

  /**
   * «سجّل للمرة الثانية في هذه الحملة … محجوز بالفعل»: for a later version, how many times the client registered in its
   * campaign and their live booking on an earlier version (Cairo wall time), so the list shows the client repeated, not the system.
   */
  private async repeats(companyId: string, rows: { id: unknown; version: unknown; root_lead_id: unknown; campaign_id: unknown }[]) {
    const info = await repeatInfo(this.dataSource, companyId, rows.map((r) => ({ id: Number(r.id), version: Number(r.version ?? 1), root_lead_id: r.root_lead_id == null ? null : Number(r.root_lead_id), campaign_id: r.campaign_id == null ? null : Number(r.campaign_id) })));
    return (r: { id: unknown }) => {
      const x = info.get(Number(r.id));
      return { registrations: x?.registrations ?? 1, booked_before_at: x?.bookedAt ? cairoWallStamp(x.bookedAt).slice(0, 16) : null, also_in: x?.alsoIn ?? [] };
    };
  }

  // ---- writes --------------------------------------------------------------------------------------------------

  /** The campaign a lead goes into, inside the caller's reach; returns its unit's team. */
  private async campaignInScope(s: Scope, campaignId: number): Promise<{ campaign: Campaign; teamId: number | null }> {
    const row = await this.campaigns
      .createQueryBuilder('c')
      .leftJoin(Doctor, 'd', 'd.id = c.doctor_id AND d.company_id = c.company_id')
      .where('c.company_id = :company AND c.id = :id', { company: s.companyId, id: campaignId })
      .addSelect('d.team_id', 'team_id')
      .addSelect('d.active', 'doctor_active')
      .getRawAndEntities();
    const campaign = row.entities[0];
    const teamId = row.raw[0]?.team_id == null ? null : Number(row.raw[0].team_id);
    if (!campaign) throw new BadRequestException({ message: 'الحملة غير موجودة', code: 'CAMPAIGN_NOT_FOUND' });
    if (!s.all && campaign.doctor_id != null && teamId !== s.teamId) throw new ForbiddenException({ message: 'يمكنك إضافة عملاء لحملات فريقك فقط', code: 'OTHER_TEAM' });
    if (campaign.doctor_id != null && row.raw[0] && !Number(row.raw[0].doctor_active)) throw new BadRequestException({ message: 'هذه الجهة متوقفة، فعّلها أولًا', code: 'UNIT_STOPPED' });
    return { campaign, teamId };
  }

  /** The rep a lead is given to: an active member of the company, in the campaign's team when both have one. */
  private async ownerFor(s: Scope, userId: string | null | undefined, teamId: number | null): Promise<string | null> {
    if (userId === undefined || userId === null) return null;
    const m = await this.memberships.findOne({ where: { company_id: s.companyId, user_id: userId }, relations: ['user'] });
    if (!m || m.status !== MembershipStatus.ACTIVE || (m.user && m.user.status !== 'active' && m.user.status !== 'pending')) {
      throw new BadRequestException({ message: 'الموظف غير موجود أو متوقف', code: 'OWNER_NOT_FOUND' });
    }
    if (teamId !== null && m.team_id !== null && m.team_id !== teamId) {
      throw new BadRequestException({ message: 'الموظف ليس في فريق هذه الحملة', code: 'OWNER_OTHER_TEAM' });
    }
    if (!s.all && m.team_id !== null && m.team_id !== s.teamId) throw new ForbiddenException({ message: 'الموظف ليس في فريقك', code: 'OTHER_TEAM' });
    return userId;
  }

  private phoneKey(raw: string | null | undefined, label: string): string | null {
    if (raw === undefined || raw === null || raw === '') return null;
    const key = toCanonicalPhone(raw);
    if (!key) throw new BadRequestException({ message: `${label} غير صحيح: رقم مصري يبدأ بـ01 أو رقم دولي بمفتاح الدولة`, code: 'INVALID_PHONE' });
    return key;
  }

  /** Rewrites a lead's phone keys; a number already used by another lead of the company is a 409 naming it. */
  private async writePhones(em: EntityManager, companyId: string, leadId: number, keys: Partial<Record<PhoneKind, string | null>>) {
    const repo = em.getRepository(LeadPhone);
    const wanted = Object.entries(keys).filter(([, v]) => v !== undefined) as [PhoneKind, string | null][];
    const distinct = new Map<string, PhoneKind>();
    for (const [kind, key] of wanted) if (key) distinct.set(key, distinct.get(key) ?? kind);
    for (const [key] of distinct) {
      const other = await repo.findOne({ where: { company_id: companyId, phone_key: key } });
      if (other && Number(other.lead_id) !== leadId) {
        throw new ConflictException({ message: 'هذا الرقم مسجل لعميل آخر', code: 'PHONE_TAKEN', existing_lead_id: Number(other.lead_id) });
      }
    }
    for (const [kind, key] of wanted) {
      await repo.delete({ company_id: companyId, lead_id: leadId, kind });
      // the same number typed twice (phone = WhatsApp) is stored once, under the first kind
      if (key && distinct.get(key) === kind) {
        await repo.save(repo.create({ company_id: companyId, lead_id: leadId, kind, phone_key: key })).catch((e) => {
          if (isDuplicate(e)) throw new ConflictException({ message: 'هذا الرقم مسجل لعميل آخر', code: 'PHONE_TAKEN' });
          throw e;
        });
      }
    }
  }

  async create(user: TenantPrincipal, dto: CreateLeadDto) {
    const s = this.scope(user);
    const { campaign, teamId } = await this.campaignInScope(s, dto.campaign_id);
    const owner = await this.ownerFor(s, dto.owner_user_id, teamId);
    const keys = {
      phone: this.phoneKey(dto.phone, 'رقم الهاتف'),
      whatsapp: this.phoneKey(dto.whatsapp_phone, 'رقم الواتساب'),
      alt: this.phoneKey(dto.alt_phone, 'الرقم الثاني'),
    };
    const sameAsPhone = !!keys.whatsapp && keys.whatsapp === keys.phone; // the whole number, not a prefix
    if (sameAsPhone) keys.whatsapp = null;
    if (dto.service_id) await this.assertService(s.companyId, dto.service_id);
    const choice = await this.statusChoice(s, campaign, dto, null);
    return this.dataSource.transaction(async (em) => {
      const now = new Date();
      const lead = await em.getRepository(Lead).save(
        em.getRepository(Lead).create({
          company_id: s.companyId,
          name: dto.name,
          phone: dto.phone,
          whatsapp_phone: sameAsPhone ? null : dto.whatsapp_phone || null,
          alt_name: dto.alt_name || null,
          alt_phone: dto.alt_phone || null,
          campaign_id: campaign.id,
          service_id: dto.service_id ?? null,
          notes: dto.notes || null,
          source: 'manual_admin',
          status: 'new',
          owner_user_id: owner,
          // given to a rep by hand = claimed on the spot: someone who rang in waits for a call back now
          claimed_at: owner ? now : null,
          first_claimed_at: owner ? now : null,
        }),
      );
      await this.writePhones(em, s.companyId, Number(lead.id), keys);
      await linkToArchived(em, s.companyId, [Number(lead.id)]);
      if (choice) await this.applyStatus(em, s.companyId, Number(lead.id), choice, user.id, owner ?? user.id);
      return { id: Number(lead.id) };
    });
  }

  async update(user: TenantPrincipal, id: number, dto: UpdateLeadDto) {
    const s = this.scope(user);
    const lead = await this.findInScope(user, id);
    if (lead.status === 'archived') throw new ConflictException({ message: 'العميل محذوف؛ استرجعه أولًا ثم عدّل بياناته', code: 'LEAD_ARCHIVED' });
    let teamId: number | null | undefined;
    const changes: Partial<Lead> = {};
    if (dto.campaign_id !== undefined && dto.campaign_id !== Number(lead.campaign_id)) {
      const target = await this.campaignInScope(s, dto.campaign_id);
      changes.campaign_id = target.campaign.id;
      if (target.campaign.doctor_id != null) changes.doctor_id = null; // the new campaign's doctor, as when a whole campaign is moved
      teamId = target.teamId;
    }
    if (dto.owner_user_id !== undefined) {
      if (teamId === undefined) teamId = (await this.campaignInScope(s, changes.campaign_id ?? Number(lead.campaign_id))).teamId;
      const owner = await this.ownerFor(s, dto.owner_user_id, teamId);
      if (owner !== lead.owner_user_id) {
        changes.owner_user_id = owner;
        if (owner) {
          changes.claimed_at = new Date();
          if (!lead.first_claimed_at) changes.first_claimed_at = changes.claimed_at;
        } else changes.claimed_at = null;
      }
    }
    for (const f of ['name', 'phone', 'whatsapp_phone', 'alt_name', 'alt_phone', 'notes'] as const) {
      if (dto[f] !== undefined) (changes as any)[f] = dto[f] || (f === 'name' || f === 'phone' ? dto[f] : null);
    }
    if (dto.service_id !== undefined) {
      if (dto.service_id) await this.assertService(s.companyId, dto.service_id);
      changes.service_id = dto.service_id;
    }
    const choice = dto.status === undefined && !dto.status_id && !dto.remind_at
      ? null
      : await this.statusChoice(
          s,
          (await this.campaigns.findOneOrFail({ where: { company_id: s.companyId, id: changes.campaign_id ?? Number(lead.campaign_id) } as any })),
          dto,
          lead,
        );
    if (choice) {
      const live = await this.dataSource.getRepository(Booking).findOne({ where: { company_id: s.companyId, lead_id: id, status: 'scheduled' } });
      if (live && choice.status === 'booked') throw new ConflictException({ message: 'للعميل حجز قائم بالفعل؛ عدّل موعده من صفحة الحجوزات', code: 'LEAD_HAS_BOOKING' });
      if (live) throw new ConflictException({ message: 'للعميل حجز قائم؛ ألغِ الحجز من صفحة الحجوزات أولًا ثم غيّر حالته', code: 'LEAD_HAS_BOOKING' });
    }
    const keys: Partial<Record<PhoneKind, string | null>> = {};
    if (dto.phone !== undefined) keys.phone = this.phoneKey(dto.phone, 'رقم الهاتف');
    if (dto.whatsapp_phone !== undefined) keys.whatsapp = this.phoneKey(dto.whatsapp_phone, 'رقم الواتساب');
    if (dto.alt_phone !== undefined) keys.alt = this.phoneKey(dto.alt_phone, 'الرقم الثاني');
    // A WhatsApp number is "separate" only when the WHOLE number differs from the call number (canonical form, never a prefix).
    if (keys.whatsapp && keys.whatsapp === (keys.phone !== undefined ? keys.phone : toCanonicalPhone(lead.phone))) {
      keys.whatsapp = null;
      changes.whatsapp_phone = null;
    }

    await this.dataSource.transaction(async (em) => {
      if (Object.keys(keys).length) await this.writePhones(em, s.companyId, id, keys);
      if (Object.keys(changes).length) await em.getRepository(Lead).update({ id, company_id: s.companyId }, changes);
      if (changes.owner_user_id !== undefined) {
        await em.getRepository(LeadHandover).save(
          em.getRepository(LeadHandover).create({ company_id: s.companyId, lead_id: id, from_user_id: lead.owner_user_id, to_user_id: changes.owner_user_id, reason: 'manual', attempts: 0 }),
        );
      }
      if (choice) {
        const holder = changes.owner_user_id !== undefined ? changes.owner_user_id : lead.owner_user_id;
        await this.applyStatus(em, s.companyId, id, choice, user.id, holder || user.id);
      }
    });
    return this.get(user, id);
  }

  /**
   * «حذف» never removes a lead: it moves to `archived` (lead-archive.ts) with all its history, and can be restored.
   * A lead with a booking still standing is refused until the booking is cancelled.
   */
  async remove(user: TenantPrincipal, id: number) {
    const s = this.scope(user);
    await this.findInScope(user, id);
    const booked = await this.dataSource.getRepository(Booking).count({ where: { company_id: s.companyId, lead_id: id, status: 'scheduled' } });
    if (booked) throw new ConflictException({ message: 'للعميل حجز قائم؛ ألغِ الحجز أولًا ثم احذفه', code: 'LEAD_HAS_BOOKING' });
    await this.dataSource.transaction((em) => archiveLeads(em, s.companyId, [id], user.id));
    return { deleted: true, archived: true };
  }

  /** Brings a «deleted» (archived) lead back with the status it had before. */
  async restore(user: TenantPrincipal, id: number) {
    const s = this.scope(user);
    await this.findInScope(user, id);
    await this.dataSource.transaction((em) => restoreLead(em, s.companyId, id));
    return this.get(user, id);
  }

  /**
   * «كشف قديم»: a visit that already happened, typed in after the fact (an old client, a day nobody entered). One booking
   * born examined and dated to the visit, so reports, the employee's numbers and finance count it on that day.
   */
  async pastVisit(user: TenantPrincipal, id: number, dto: PastVisitDto) {
    const s = this.scope(user);
    const lead = await this.findInScope(user, id);
    if (lead.status === 'archived') throw new ConflictException({ message: 'العميل محذوف؛ استرجعه أولًا', code: 'LEAD_ARCHIVED' });
    const [day, time] = dto.visited_at.replace(' ', 'T').split('T');
    const at = cairoDateTime(day, time);
    if (Number.isNaN(at.getTime())) throw new BadRequestException({ message: 'تاريخ الكشف غير صحيح', code: 'BAD_DATE' });
    if (at.getTime() > Date.now()) throw new BadRequestException({ message: 'تاريخ الكشف لازم يكون فات؛ للمواعيد الجاية سجّل حجز', code: 'VISIT_IN_FUTURE' });
    if (at.getTime() < Date.now() - 3 * 366 * 24 * 3600 * 1000) throw new BadRequestException({ message: 'تاريخ الكشف أقدم من 3 سنين', code: 'VISIT_TOO_OLD' });
    if (dto.service_id) await this.assertService(s.companyId, dto.service_id);
    const { campaign, teamId } = await this.campaignInScope(s, Number(lead.campaign_id));
    // a campaign with its own doctor answers the question; one covering several needs the doctor the client saw
    let doctorId: number | null = null;
    if (campaign.doctor_id == null) {
      const wanted = dto.doctor_id ?? (lead.doctor_id != null ? Number(lead.doctor_id) : null);
      if (!wanted) throw new BadRequestException({ message: 'اختر الطبيب الذي تم الكشف عنده', code: 'DOCTOR_REQUIRED' });
      const ok = await this.dataSource.getRepository(Doctor).count({ where: { id: wanted, company_id: s.companyId } as any });
      if (!ok) throw new BadRequestException({ message: 'الطبيب غير موجود', code: 'DOCTOR_NOT_FOUND' });
      doctorId = wanted;
    }
    const credit = dto.credit_user_id ? await this.ownerFor(s, dto.credit_user_id, teamId) : lead.owner_user_id || user.id;
    const caseName = dto.case_name && dto.case_name !== lead.name ? dto.case_name : null;
    const bookingId = await this.dataSource.transaction((em) =>
      recordPastVisit(em, s.companyId, {
        leadId: id, visitedAt: at, visitedWall: `${day} ${time}`, serviceId: dto.service_id ?? null, doctorId,
        caseName, notes: dto.notes || null, creditUserId: credit as string, byUserId: user.id,
      }),
    );
    return { id: bookingId, lead_id: id, visited_at: `${day} ${time}`, status: 'examined' };
  }

  // ---- status chosen by hand ----------------------------------------------------------------------------------

  /**
   * The status a manager picks when adding a lead or from the leads list, checked: the company's own status (its kind
   * is the status), «new», or «booked» with its appointment. The visit's result comes only from a booking, and
   * «deleted» only from «حذف». Null when nothing changes.
   */
  private async statusChoice(
    s: Scope,
    campaign: Campaign,
    dto: { status?: string; status_id?: number | null; remind_at?: string | null; booking?: { scheduled_for: string; service_id?: number | null; doctor_id?: number | null; case_name?: string | null } },
    current: Lead | null,
  ): Promise<StatusChoice | null> {
    let status = dto.status as LeadStatus | undefined;
    let statusId: number | null = null;
    if (dto.status_id) {
      const def = await this.dataSource.getRepository(LeadStatusDef).findOne({ where: { company_id: s.companyId, id: dto.status_id } as any });
      if (!def || (!def.active && Number(current?.status_id) !== Number(def.id))) throw new BadRequestException({ message: 'الحالة غير موجودة أو متوقفة', code: 'STATUS_NOT_FOUND' });
      if (status && status !== def.kind) throw new BadRequestException({ message: 'الحالة المختارة لا تطابق نوعها', code: 'STATUS_MISMATCH' });
      status = def.kind as LeadStatus;
      statusId = Number(def.id);
    }
    if (!status && dto.remind_at && current) status = current.status;
    if (!status) return null;
    const unchanged =
      current && status === current.status && (!dto.status_id || statusId === (current.status_id == null ? null : Number(current.status_id)));
    // the call-back the manager set (the app's «متابعة لاحقة»: a day and an hour, the holder is reminded then)
    let remindAt: Date | null = null;
    if (dto.remind_at) {
      if (!OPEN.includes(status)) throw new BadRequestException({ message: 'موعد الاتصال يُحدَّد مع حالة ما زالت قيد المتابعة فقط', code: 'REMIND_NOT_OPEN' });
      const [rd, rt] = dto.remind_at.replace(' ', 'T').split('T');
      remindAt = cairoDateTime(rd, rt);
      if (Number.isNaN(remindAt.getTime())) throw new BadRequestException({ message: 'موعد الاتصال غير صحيح', code: 'BAD_DATE' });
      if (remindAt.getTime() <= Date.now()) throw new BadRequestException({ message: 'موعد الاتصال مضى، اختر موعدًا قادمًا', code: 'REMIND_IN_PAST' });
    }
    // the edit form sends the status it was opened with: unchanged is not a change (a booking with it is ignored)
    if (unchanged) return remindAt ? { changed: false, remindAt, status, statusId, booking: null } : null;
    if (status === 'follow_up' && !remindAt) throw new BadRequestException({ message: 'اختر يوم وساعة الاتصال', code: 'REMIND_REQUIRED' });
    if (!current && status === 'new' && !statusId && !remindAt) return null;
    if (status === 'archived') throw new BadRequestException({ message: 'استخدم «حذف» لنقل العميل إلى المحذوفين', code: 'USE_DELETE' });
    if (VISIT_RESULTS.includes(status)) {
      throw new BadRequestException({ message: 'نتيجة الزيارة تُسجَّل من صفحة الحجوزات، أو بخيار «كشف تم بالفعل» عند الإضافة', code: 'USE_ATTENDANCE' });
    }
    if (status !== 'booked') return { changed: true, remindAt, status, statusId, booking: null };

    const b = dto.booking;
    if (!b?.scheduled_for) throw new BadRequestException({ message: 'حدد موعد الحجز (التاريخ والساعة)', code: 'BOOKING_REQUIRED' });
    const [day, time] = b.scheduled_for.replace(' ', 'T').split('T');
    const at = cairoDateTime(day, time);
    if (Number.isNaN(at.getTime())) throw new BadRequestException({ message: 'موعد الحجز غير صحيح', code: 'BAD_DATE' });
    if (day < cairoDay()) throw new BadRequestException({ message: 'موعد الحجز فات؛ لزيارة تمت بالفعل اختر «كشف تم بالفعل»', code: 'BOOKING_IN_PAST' });
    if (b.service_id) await this.assertService(s.companyId, b.service_id);
    // a campaign with its own doctor answers the question; one covering several needs the doctor booked with
    let doctorId: number | null = null;
    if (campaign.doctor_id == null) {
      const wanted = b.doctor_id ?? (current?.doctor_id != null ? Number(current.doctor_id) : null);
      if (!wanted) throw new BadRequestException({ message: 'اختر الطبيب الذي سيُحجز عنده', code: 'DOCTOR_REQUIRED' });
      const qb = this.dataSource.getRepository(Doctor).createQueryBuilder('d').where('d.company_id = :c AND d.id = :id AND d.active = 1', { c: s.companyId, id: wanted });
      if (!s.all) qb.andWhere(s.teamId === null ? '1 = 0' : 'd.team_id = :team', { team: s.teamId });
      if (!(await qb.getCount())) throw new BadRequestException({ message: 'الطبيب غير موجود أو متوقف', code: 'DOCTOR_NOT_FOUND' });
      doctorId = wanted;
    }
    const caseName = b.case_name && b.case_name !== current?.name ? b.case_name : null;
    return { changed: true, remindAt: null, status, statusId: null, booking: { at, wall: `${day} ${time}`, serviceId: b.service_id ?? null, doctorId, caseName } };
  }

  /**
   * Writes a status chosen by hand, the way the rep's own outcomes are written: the lead's status, and a line in its
   * history (call_results, kind 'manual': no call is claimed). Everything (the status line, the booking, the call-back)
   * is the lead's holder's, as if the Call Center had recorded it (the owner's rule): the manager only enters it, and
   * only a lead in the pool is credited to the manager. A closing status takes the lead's follow-ups off.
   */
  private async applyStatus(em: EntityManager, companyId: string, leadId: number, c: StatusChoice, byUserId: string, creditUserId: string) {
    const leads = em.getRepository(Lead);
    if (c.booking) {
      const repo = em.getRepository(Booking);
      const saved = await repo.save(
        repo.create({
          company_id: companyId,
          lead_id: leadId,
          booked_by_user_id: creditUserId,
          service_id: c.booking.serviceId,
          contacted_at: new Date(),
          scheduled_for: c.booking.at,
          reminder_owner_user_id: creditUserId,
          case_name: c.booking.caseName,
        }),
      ).catch((e) => {
        if (isDuplicate(e)) throw new ConflictException({ message: 'للعميل حجز قائم بالفعل', code: 'LEAD_HAS_BOOKING' });
        throw e;
      });
      const bookingId = Number(saved.id);
      await logBookingEvent(em, companyId, bookingId, 'booked', { scheduledFor: c.booking.wall, enteredBy: byUserId }, creditUserId);
      await em.getRepository(CallResult).insert({ company_id: companyId, lead_id: leadId, user_id: creditUserId, outcome: 'booked', kind: 'manual', booking_id: bookingId });
      const changes: Partial<Lead> = { status: 'booked', status_id: null };
      if (c.booking.doctorId !== null) changes.doctor_id = c.booking.doctorId;
      if (c.booking.serviceId !== null) changes.service_id = c.booking.serviceId;
      await leads.update({ id: leadId, company_id: companyId }, changes);
      await dropAutoReminders(em, companyId, leadId);
      return;
    }
    if (c.changed) {
      await em.getRepository(CallResult).insert({ company_id: companyId, lead_id: leadId, user_id: creditUserId, outcome: c.status, status_id: c.statusId, kind: 'manual' });
      await leads.update({ id: leadId, company_id: companyId }, { status: c.status, status_id: c.statusId });
    }
    // the call-back is the holder's to make (whoever set it, when the lead is in the pool)
    if (c.remindAt) await upsertReminder(em, companyId, leadId, creditUserId, c.remindAt);
    if (CLOSING.includes(c.status)) {
      await em.getRepository(Reminder).delete({ company_id: companyId, lead_id: leadId });
      await unlockLead(em, companyId, leadId);
    }
  }

  private async assertService(companyId: string, serviceId: number) {
    const ok = await this.dataSource.getRepository(Service).count({ where: { id: serviceId, company_id: companyId } as any });
    if (!ok) throw new BadRequestException({ message: 'الخدمة غير موجودة', code: 'SERVICE_NOT_FOUND' });
  }

  // ---- timeline ------------------------------------------------------------------------------------------------

  /**
   * What happened to a lead, newest first: entry, hand-overs, call outcomes, reminders, bookings. `full` adds what the
   * rep's app shows beside them: the phones' own calls linked to the lead, the WhatsApp, the client's written contact, and
   * the calls and bookings of the person's other versions (each marked with its `version`).
   */
  async activity(user: TenantPrincipal, id: number, full = false) {
    const s = this.scope(user);
    const lead = await this.findInScope(user, id);
    const where = { company_id: s.companyId, lead_id: id };
    const names = new Map(
      (await this.memberships.find({ where: { company_id: s.companyId }, relations: ['user'] })).map((m) => [m.user_id, m.user?.name ?? '']),
    );
    const who = (uid: string | null | undefined) => (uid ? names.get(uid) ?? null : null);
    // the company's own word for a status picked from its list
    const labels = new Map(
      (await this.dataSource.getRepository(LeadStatusDef).find({ where: { company_id: s.companyId } as any })).map((d) => [Number(d.id), d.label]),
    );
    const [results, handovers, reminders, bookings] = await Promise.all([
      this.dataSource.getRepository(CallResult).find({ where, order: { created_at: 'DESC' }, take: 200 }),
      this.dataSource.getRepository(LeadHandover).find({ where, order: { created_at: 'DESC' }, take: 100 }),
      this.dataSource.getRepository(Reminder).find({ where, order: { created_at: 'DESC' }, take: 100 }),
      this.dataSource.getRepository(Booking).find({ where, order: { contacted_at: 'DESC' }, take: 100 }),
    ]);
    // the after-visit plan chase on the lead's examined visits (clinics that use it; elsewhere there are none)
    const plan: any[] = await this.dataSource.query(
      `SELECT f.created_at AS at, f.outcome, f.note, f.next_on AS nextOn, f.user_id AS userId
       FROM fin_case_followups f JOIN fin_cases c ON c.company_id = f.company_id AND c.id = f.case_id
       JOIN bookings b ON b.company_id = c.company_id AND b.id = c.booking_id
       WHERE f.company_id = ? AND b.lead_id = ? ORDER BY f.id DESC LIMIT 100`, [s.companyId, id]);
    const moves = await doctorChanges(this.dataSource, s.companyId, id);
    const extra = full ? await this.fullActivity(s.companyId, lead, who, labels) : [];
    const events = [
      ...extra,
      { at: lead.created_at, kind: 'created', source: lead.source, by: null as string | null },
      ...plan.map((p) => ({ at: p.at, kind: 'plan_followup', outcome: p.outcome, label: OUTCOME_LABELS[p.outcome] || p.outcome, note: p.note ?? null, next_on: p.nextOn ?? null, by: who(p.userId) })),
      ...results.map((r) => ({ at: r.created_at, kind: 'call_result', outcome: r.outcome, label: r.status_id ? labels.get(Number(r.status_id)) ?? null : null, call_kind: r.kind, by: who(r.user_id) })),
      ...handovers.map((h) => ({ at: h.created_at, kind: 'handover', reason: h.reason, from: who(h.from_user_id), to: who(h.to_user_id), by: null })),
      ...moves.map((m) => ({ at: m.at, kind: 'doctor_change', from: m.from, to: m.to, by: who(m.userId) })),
      ...reminders.map((r) => ({ at: r.created_at, kind: 'reminder', remind_at: r.remind_at, reason: r.reason, by: who(r.user_id) })),
      ...bookings.map((b) => ({ at: b.contacted_at, kind: 'booking', scheduled_for: b.scheduled_for, status: b.status, note: b.notes?.trim() || null, by: who(b.booked_by_user_id) })),
      ...(lead.archived_at ? [{ at: lead.archived_at, kind: 'archived', by: who(lead.archived_by) }] : []),
    ];
    return events.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  }

  private async fullActivity(companyId: string, lead: Lead, who: (uid: string | null | undefined) => string | null, labels: Map<number, string>) {
    const id = Number(lead.id);
    const root = Number(lead.root_lead_id ?? id);
    const others = new Map<number, number>(
      (await this.dataSource.query('SELECT id, version FROM leads WHERE company_id = ? AND (id = ? OR root_lead_id = ?) AND id <> ?', [companyId, root, root, id]))
        .map((r: any) => [Number(r.id), Number(r.version ?? 1)]),
    );
    const old = { company_id: companyId, lead_id: In([...others.keys()]) };
    const [calls, oldResults, oldBookings] = await Promise.all([
      this.dataSource.getRepository(CallLogEntry).find({ where: { company_id: companyId, lead_id: id }, order: { occurred_at: 'DESC' }, take: 100 }),
      others.size ? this.dataSource.getRepository(CallResult).find({ where: old, order: { created_at: 'DESC' }, take: 200 }) : [],
      others.size ? this.dataSource.getRepository(Booking).find({ where: old, order: { contacted_at: 'DESC' }, take: 50 }) : [],
    ]);
    return [
      ...calls.map((c) => ({ at: new Date(Number(c.occurred_at)), kind: 'phone_call', direction: c.direction, duration: Number(c.duration_seconds), note: c.note?.trim() || null, by: who(c.user_id) })),
      ...oldResults.map((r) => ({ at: r.created_at, kind: 'call_result', outcome: r.outcome, label: r.status_id ? labels.get(Number(r.status_id)) ?? null : null, call_kind: r.kind, version: others.get(Number(r.lead_id)), by: who(r.user_id) })),
      ...oldBookings.map((b) => ({ at: b.contacted_at, kind: 'booking', scheduled_for: b.scheduled_for, status: b.status, note: b.notes?.trim() || null, version: others.get(Number(b.lead_id)), by: who(b.booked_by_user_id) })),
      ...(lead.whatsapp_sent_at ? [{ at: lead.whatsapp_sent_at, kind: 'whatsapp', by: null }] : []),
      ...(lead.client_contact_at ? [{ at: lead.client_contact_at, kind: 'written_contact', via: lead.client_contact_via, note: lead.client_contact_note?.trim() || null, by: null }] : []),
    ];
  }
}
