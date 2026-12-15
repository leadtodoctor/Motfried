import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In, SelectQueryBuilder } from 'typeorm';
import { addDays, cairoDateTime, cairoDay, cairoWallStamp, toInstant } from '../../common/clock/cairo-clock';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { Campaign } from '../../domain/core/campaign.entity';
import { Doctor } from '../../domain/core/doctor.entity';
import { Lead } from '../../domain/core/lead.entity';
import { Service } from '../../domain/core/service.entity';
import { Booking } from '../../domain/history/booking.entity';
import { LeadHandover } from '../../domain/history/lead-handover.entity';
import { Reminder } from '../../domain/history/reminder.entity';
import { CompanySetting } from '../../modules/company-settings/entities/company-setting.entity';
import { CompanyMembership, MembershipStatus } from '../../modules/company-memberships/entities/company-membership.entity';
import {
  LIFECYCLE_STATUSES, nextAction, parseWeeklyOffDays, previousWorkingDay, summarizeAttempts, WEEKLY_OFF_KEY,
} from '../../modules/mobile/lifecycle/lifecycle';
import { FollowupKind, FollowupQuery, OverdueFollowupQuery, OverdueReason, TransferDto } from './dto/followups.dto';
import { escapeLike, foldSql, foldText } from '../../common/text/arabic-fold';
import { liveUser } from '../../common/users/live-user';
import { loadAttemptHistory } from '../../modules/mobile/lifecycle/attempt-history';
import { loadCallPolicy } from '../../modules/mobile/lifecycle/call-policy';
import { WORKED_SINCE_CLAIM_SQL as WORKED_SINCE_CLAIM } from '../../modules/mobile/claim/claim.constants';

/** Rows one tab answers at most. */
export const FOLLOWUP_LIMIT = 500;
/** Rows a page of المتابعات المتأخرة holds unless the caller asks for another size (at most 200). */
export const OVERDUE_PAGE = 50;
/** The words each reason is shown with on the page, so searching «لم يحضر» or «وعد» finds its rows. */
const REASON_WORDS: Record<OverdueReason, string> = {
  promise: 'وعد الموظف',
  no_show: 'لم يحضر الكشف لم يحضر الحجز تواصل معه واحجز موعدا جديدا',
  unconfirmed: 'حجز ولم يؤكد اتصل به لتأكيد الموعد',
};
/** A visit counts as gone by two hours after its slot (the original's VISIT_GRACE_MINUTES). */
const VISIT_GRACE_MS = 120 * 60 * 1000;

const wall = (v: unknown) => {
  const at = toInstant(v as any);
  return at ? cairoWallStamp(at).slice(0, 16) : null;
};


const SKIP_MESSAGES: Record<string, string> = {
  missing: 'غير موجود أو خارج نطاقك',
  already_owned: 'هو مع هذا الموظف بالفعل',
  reminder_called: 'أُجريت مكالمة التذكير بالفعل',
  not_live: 'الحجز لم يعد قائمًا',
  target_team: 'الموظف ليس في فريق الجهة نفسه',
};

interface Scope {
  companyId: string;
  all: boolean;
  teamId: number | null;
}

/**
 * The follow-ups board (the original's التذكيرات / GET /admin/followups): the four lists the rep's app shows -
 * promised calls, bookings and their reminder calls, leads claimed before today and never called, and leads claimed
 * on the last working day that were rung and still owe today's call - for every rep the caller can see, with a bulk
 * hand-over. Each row belongs to its lead's unit; a team lead sees and moves only their own team's. Rows of reps
 * who have left are not listed: nobody can chase them.
 */
@Injectable()
export class FollowupsService {
  constructor(private readonly dataSource: DataSource) {}

  private scope(user: TenantPrincipal): Scope {
    return { companyId: tenantScope(user) as string, all: hasPermission(user, 'scope.all_teams'), teamId: user.team_id ?? null };
  }

  /** The lead `l` with its campaign `c`, unit `d` and service `s`, inside the caller's team. */
  private leadJoins<T>(qb: SelectQueryBuilder<T>, s: Scope, ownerColumn: string) {
    qb.innerJoin(Campaign, 'c', 'c.id = l.campaign_id AND c.company_id = l.company_id')
      .leftJoin(Doctor, 'd', 'd.id = COALESCE(l.doctor_id, c.doctor_id) AND d.company_id = l.company_id')
      .leftJoin(Service, 's', 's.id = l.service_id AND s.company_id = l.company_id')
      .innerJoin(CompanyMembership, 'm', `m.company_id = l.company_id AND m.user_id = ${ownerColumn} AND m.status = :active`, { active: MembershipStatus.ACTIVE })
      .innerJoin('m.user', 'u')
      .andWhere('l.company_id = :company', { company: s.companyId });
    if (!s.all) qb.andWhere(s.teamId === null ? '1 = 0' : 'd.team_id = :team', { team: s.teamId });
    return qb;
  }

  private static readonly LEAD_FIELDS = [
    'l.id AS lead_id', 'l.name AS lead_name', 'l.phone AS lead_phone', 'l.alt_name AS alt_name', 'l.alt_phone AS alt_phone', 'l.notes AS notes',
    'l.status AS status', 'l.claimed_at AS claimed_at', 'l.first_claimed_at AS first_claimed_at', 'l.whatsapp_sent_at AS whatsapp_sent_at',
    'd.name AS doctor_name', 'd.team_id AS team_id', 's.name AS service_name', 'u.name AS rep_name',
  ];

  private async offDays(companyId: string) {
    const row = await this.dataSource.getRepository(CompanySetting).findOne({ where: { company_id: companyId, key: WEEKLY_OFF_KEY } });
    return parseWeeklyOffDays(row?.value);
  }

  async list(user: TenantPrincipal, f: FollowupQuery) {
    const s = this.scope(user);
    const now = new Date();
    const today = cairoDay(now);
    let rows: any[];

    if (f.kind === 'scheduled') {
      const qb = this.dataSource
        .getRepository(Reminder)
        .createQueryBuilder('r')
        .innerJoin(Lead, 'l', "l.id = r.lead_id AND l.company_id = r.company_id AND l.status <> 'archived'")
        .where('r.company_id = :company', { company: s.companyId });
      this.leadJoins(qb, s, 'r.user_id');
      if (f.from) qb.andWhere('r.remind_at >= :from', { from: cairoDateTime(f.from) });
      if (f.to) qb.andWhere('r.remind_at < :to', { to: cairoDateTime(addDays(f.to, 1)) });
      if (f.owner) qb.andWhere('r.user_id = :owner', { owner: f.owner });
      rows = await qb
        .select([
          ...FollowupsService.LEAD_FIELDS, 'r.id AS id', 'r.user_id AS rep_id', 'r.remind_at AS at', 'r.reason AS reason',
          // the name the lead's latest booking was made under: the next-day call after a missed visit names it
          "(SELECT COALESCE(NULLIF(TRIM(b.case_name), ''), l.name) FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id ORDER BY b.scheduled_for DESC, b.id DESC LIMIT 1) AS case_name",
        ])
        .orderBy('r.remind_at', 'ASC')
        .addOrderBy('r.id', 'ASC')
        .limit(FOLLOWUP_LIMIT)
        .getRawMany();
      const nowMs = now.getTime();
      return {
        kind: f.kind,
        items: rows.map((r) => ({ ...this.common(r), id: Number(r.id), at: wall(r.at), reason: r.reason, case_name: r.case_name, overdue: (toInstant(r.at)?.getTime() ?? 0) < nowMs })),
      };
    }

    if (f.kind === 'bookings') {
      const qb = this.dataSource
        .getRepository(Booking)
        .createQueryBuilder('b')
        .innerJoin(Lead, 'l', 'l.id = b.lead_id AND l.company_id = b.company_id')
        .where("b.company_id = :company AND b.status = 'scheduled'", { company: s.companyId });
      this.leadJoins(qb, s, 'b.reminder_owner_user_id');
      if (f.from) qb.andWhere('b.scheduled_for >= :from', { from: cairoDateTime(f.from) });
      if (f.to) qb.andWhere('b.scheduled_for < :to', { to: cairoDateTime(addDays(f.to, 1)) });
      if (f.owner) qb.andWhere('b.reminder_owner_user_id = :owner', { owner: f.owner });
      // a day's work reads in visit order; everything at once is a lookup, newest booking first
      if (f.from || f.to) qb.orderBy('b.scheduled_for', 'ASC').addOrderBy('b.id', 'ASC');
      else qb.orderBy('b.created_at', 'DESC').addOrderBy('b.id', 'DESC');
      rows = await qb
        .select([
          ...FollowupsService.LEAD_FIELDS, 'b.id AS id', 'b.reminder_owner_user_id AS rep_id', 'b.scheduled_for AS at', 'b.case_name AS case_name',
          'b.notes AS booking_notes', 'b.reminder_call_at AS reminder_call_at', 'b.reminder_outcome AS reminder_outcome',
          'b.reminder_message_at AS reminder_message_at', 'b.reminder_no_answer_count AS no_answer_count',
        ])
        .limit(FOLLOWUP_LIMIT)
        .getRawMany();
      const nowWall = cairoWallStamp(now).slice(0, 16);
      const passedBefore = now.getTime() - VISIT_GRACE_MS;
      return {
        kind: f.kind,
        items: rows.map((r) => {
          const at = wall(r.at);
          const due = at ? `${addDays(at.slice(0, 10), -1)} ${at.slice(11)}` : null;
          const visitPassed = (toInstant(r.at)?.getTime() ?? 0) < passedBefore;
          const owed = !r.reminder_call_at || r.reminder_outcome === 'reminder_no_answer';
          return {
            ...this.common(r),
            id: Number(r.id),
            at,
            case_name: r.case_name,
            booking_notes: r.booking_notes,
            reminder_call_at: wall(r.reminder_call_at),
            reminder_outcome: r.reminder_outcome,
            reminder_message_at: wall(r.reminder_message_at),
            no_answer_count: Number(r.no_answer_count) || 0,
            reminder_due_at: due,
            reminder_late: !visitPassed && owed && !!due && due < nowWall,
            visit_passed: visitPassed,
          };
        }),
      };
    }

    // untouched / second_day: states, not appointments, so no date range applies
    const qb = this.dataSource.getRepository(Lead).createQueryBuilder('l').where('l.status IN (:...live)', { live: LIFECYCLE_STATUSES });
    this.leadJoins(qb, s, 'l.owner_user_id');
    qb.andWhere('l.owner_user_id IS NOT NULL AND l.claimed_at IS NOT NULL');
    if (f.kind === 'untouched') {
      // claimed on a Cairo day before today and never rung since
      qb.andWhere('l.claimed_at < :todayStart', { todayStart: cairoDateTime(today) }).andWhere(`NOT ${WORKED_SINCE_CLAIM}`);
    } else {
      // claimed on the last working day, rung at least once, no WhatsApp yet, and today's calls not used up
      const yesterday = previousWorkingDay(today, await this.offDays(s.companyId));
      qb.andWhere('l.whatsapp_sent_at IS NULL')
        .andWhere('l.claimed_at >= :yStart AND l.claimed_at < :yEnd', { yStart: cairoDateTime(yesterday), yEnd: cairoDateTime(addDays(yesterday, 1)) })
        .andWhere(WORKED_SINCE_CLAIM)
        .andWhere(
          "(SELECT COUNT(*) FROM call_results ct WHERE ct.company_id = l.company_id AND ct.lead_id = l.id AND ct.kind = 'lead' AND ct.created_at >= :todayStart AND ct.created_at < :tomorrowStart) < :perDay",
          { todayStart: cairoDateTime(today), tomorrowStart: cairoDateTime(addDays(today, 1)), perDay: (await loadCallPolicy(this.dataSource, s.companyId)).callsPerDay },
        );
    }
    if (f.owner) qb.andWhere('l.owner_user_id = :owner', { owner: f.owner });
    rows = await qb
      .select([...FollowupsService.LEAD_FIELDS, 'l.id AS id', 'l.owner_user_id AS rep_id', 'l.claimed_at AS at'])
      .orderBy('l.claimed_at', 'ASC')
      .addOrderBy('l.id', 'ASC')
      .limit(FOLLOWUP_LIMIT)
      .getRawMany();
    const next = await this.nextActions(s, rows, now);
    return { kind: f.kind, items: rows.map((r) => ({ ...this.common(r), id: Number(r.id), at: wall(r.at), next_action: next.get(Number(r.lead_id)) ?? null })) };
  }


  /**
   * المتابعات المتأخرة: the promised calls whose time has passed (oldest first), with the board's own scope (the caller's
   * team, active reps, live leads), narrowed by rep, unit or campaign, reason, the call's day and the search words, one
   * page at a time. Also names the reps who have overdue calls (stopped accounts left out), for the rep filter.
   */
  async overdue(user: TenantPrincipal, f: OverdueFollowupQuery) {
    const s = this.scope(user);
    const now = new Date();
    const base = () => {
      const qb = this.dataSource
        .getRepository(Reminder)
        .createQueryBuilder('r')
        .innerJoin(Lead, 'l', "l.id = r.lead_id AND l.company_id = r.company_id AND l.status <> 'archived'")
        .where('r.company_id = :company', { company: s.companyId });
      this.leadJoins(qb, s, 'r.user_id');
      return qb.andWhere('r.remind_at < :now', { now });
    };

    const qb = base();
    if (f.owner) qb.andWhere('r.user_id = :owner', { owner: f.owner });
    if (f.campaign_id) qb.andWhere('l.campaign_id = :campaign', { campaign: f.campaign_id });
    else if (f.doctor_id) qb.andWhere('d.id = :doctor', { doctor: f.doctor_id });
    if (f.reason === 'promise') qb.andWhere("(r.reason IS NULL OR r.reason = '')");
    else if (f.reason) qb.andWhere('r.reason = :reason', { reason: f.reason });
    if (f.from) qb.andWhere('r.remind_at >= :from', { from: cairoDateTime(f.from) });
    if (f.to) qb.andWhere('r.remind_at < :to', { to: cairoDateTime(addDays(f.to, 1)) });
    const text = (f.q ?? '').trim();
    if (text) {
      const digits = text.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '');
      if (digits.length >= 4) {
        const plain = (col: string) => `REPLACE(REPLACE(REPLACE(COALESCE(${col}, ''), ' ', ''), '-', ''), '+', '')`;
        qb.andWhere(`(${plain('l.phone')} LIKE :od OR ${plain('l.alt_phone')} LIKE :od)`, { od: `%${escapeLike(digits.replace(/^0+/, ''))}%` });
      } else {
        const folded = foldText(text);
        const reasons = (Object.keys(REASON_WORDS) as OverdueReason[]).filter((k) => foldText(REASON_WORDS[k]).includes(folded));
        const byReason = reasons.map((k) => (k === 'promise' ? "(r.reason IS NULL OR r.reason = '')" : `r.reason = '${k}'`));
        qb.andWhere(
          `(${foldSql('l.name')} LIKE :ot OR ${foldSql('l.alt_name')} LIKE :ot OR ${foldSql('u.name')} LIKE :ot OR ${foldSql('r.reason')} LIKE :ot
            OR EXISTS (SELECT 1 FROM bookings ob WHERE ob.company_id = l.company_id AND ob.lead_id = l.id AND ${foldSql('ob.case_name')} LIKE :ot)
            ${byReason.map((c) => `OR ${c}`).join(' ')})`,
          { ot: `%${escapeLike(folded)}%` },
        );
      }
    }

    const limit = Math.min(Math.max(Number(f.limit) || OVERDUE_PAGE, 1), 200);
    const total = await qb.getCount();
    const pages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(Math.max(Number(f.page) || 1, 1), pages);
    const rows = await qb
      .select([
        ...FollowupsService.LEAD_FIELDS, 'r.id AS id', 'r.user_id AS rep_id', 'r.remind_at AS at', 'r.reason AS reason',
        "(SELECT COALESCE(NULLIF(TRIM(b.case_name), ''), l.name) FROM bookings b WHERE b.company_id = l.company_id AND b.lead_id = l.id ORDER BY b.scheduled_for DESC, b.id DESC LIMIT 1) AS case_name",
      ])
      .orderBy('r.remind_at', 'ASC')
      .addOrderBy('r.id', 'ASC')
      .offset((page - 1) * limit)
      .limit(limit)
      .getRawMany();

    // the rep filter: whoever holds an overdue call in reach, stopped accounts left out
    const reps: { id: string; name: string }[] = (
      await base().andWhere(liveUser('u')).select(['r.user_id AS id', 'u.name AS name']).groupBy('r.user_id').addGroupBy('u.name').orderBy('u.name', 'ASC').getRawMany()
    ).map((r) => ({ id: r.id, name: r.name }));

    return {
      items: rows.map((r) => ({ ...this.common(r), id: Number(r.id), at: wall(r.at), reason: r.reason, case_name: r.case_name, overdue: true })),
      total,
      page,
      pages,
      limit,
      reps,
    };
  }

  /**
   * Per rep, how many rows each list holds (the dashboard's header over the board): promised calls and bookings on `date`,
   * the untouched and second-day states as they stand. Only active reps in the caller's reach, so a count of four opens onto a
   * list of four.
   */
  async counts(user: TenantPrincipal, date?: string) {
    const s = this.scope(user);
    const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && addDays(date, 0) === date ? date : cairoDay();
    const reps: any[] = await this.dataSource.query(
      `SELECT u.id, u.name, cm.team_id AS teamId FROM company_memberships cm JOIN users u ON u.id = cm.user_id
       WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND u.status IN ('active','pending')
         ${s.all ? '' : 'AND cm.team_id <=> ?'} ORDER BY cm.team_id, u.name`,
      s.all ? [s.companyId] : [s.companyId, s.teamId]);
    const rows = new Map(reps.map((r) => [r.id as string, { id: r.id as string, name: r.name as string, teamId: r.teamId == null ? null : Number(r.teamId), scheduled: 0, bookings: 0, untouched: 0, secondDay: 0, total: 0 }]));
    const tally = async (kind: FollowupKind, key: 'scheduled' | 'bookings' | 'untouched' | 'secondDay') => {
      const dated = kind === 'scheduled' || kind === 'bookings';
      const { items } = await this.list(user, { kind, ...(dated ? { from: day, to: day } : {}) } as FollowupQuery);
      for (const it of items) { const r = rows.get(it.rep_id); if (r) r[key] += 1; }
    };
    await tally('scheduled', 'scheduled'); await tally('bookings', 'bookings'); await tally('untouched', 'untouched'); await tally('second_day', 'secondDay');
    // Visits gone past (by the grace period) with no result yet, and visits on the day marked examined: the old dashboard's two
    // other columns. The first is owed work and counts in the total; the second is the day's outcome and does not.
    const extra = new Map<string, { attendance: number; examined: number }>();
    const ids = [...rows.keys()];
    if (ids.length) {
      const q = ids.map(() => '?').join(',');
      const cutoff = new Date(Math.min(Date.now() - VISIT_GRACE_MS, cairoDateTime(addDays(day, 1)).getTime()));
      for (const r of await this.dataSource.query(
        `SELECT reminder_owner_user_id AS uid, COUNT(*) AS n FROM bookings WHERE company_id = ? AND status = 'scheduled' AND scheduled_for < ? AND reminder_owner_user_id IN (${q}) GROUP BY reminder_owner_user_id`,
        [s.companyId, cutoff, ...ids],
      )) extra.set(r.uid, { attendance: Number(r.n), examined: 0 });
      for (const r of await this.dataSource.query(
        `SELECT reminder_owner_user_id AS uid, COUNT(*) AS n FROM bookings WHERE company_id = ? AND status = 'examined' AND scheduled_for >= ? AND scheduled_for < ? AND reminder_owner_user_id IN (${q}) GROUP BY reminder_owner_user_id`,
        [s.companyId, cairoDateTime(day), cairoDateTime(addDays(day, 1)), ...ids],
      )) extra.set(r.uid, { attendance: extra.get(r.uid)?.attendance ?? 0, examined: Number(r.n) });
    }
    const out = [...rows.values()].map((r) => {
      const e = extra.get(r.id) ?? { attendance: 0, examined: 0 };
      return { ...r, ...e, total: r.scheduled + r.bookings + r.untouched + r.secondDay + e.attendance };
    });
    const totals = out.reduce(
      (a, r) => ({ scheduled: a.scheduled + r.scheduled, bookings: a.bookings + r.bookings, untouched: a.untouched + r.untouched, secondDay: a.secondDay + r.secondDay, attendance: a.attendance + r.attendance, examined: a.examined + r.examined, total: a.total + r.total }),
      { scheduled: 0, bookings: 0, untouched: 0, secondDay: 0, attendance: 0, examined: 0, total: 0 },
    );
    return { date: day, reps: out, totals };
  }

  private common(r: any) {
    return {
      lead_id: Number(r.lead_id),
      lead_name: r.lead_name,
      lead_phone: r.lead_phone,
      alt_name: r.alt_name,
      alt_phone: r.alt_phone,
      notes: r.notes,
      status: r.status,
      doctor_name: r.doctor_name,
      service_name: r.service_name,
      team_id: r.team_id == null ? null : Number(r.team_id),
      rep_id: r.rep_id,
      rep_name: r.rep_name,
    };
  }

  /** "What now" for each lead, counted the way the rep's app counts it (outcomes and dials, per Cairo day, since the first claim). */
  private async nextActions(s: Scope, rows: any[], now: Date) {
    const out = new Map<number, string | null>();
    if (!rows.length) return out;
    const ids = rows.map((r) => Number(r.lead_id));
    const history = await loadAttemptHistory(this.dataSource, s.companyId, ids);
    const policy = await loadCallPolicy(this.dataSource, s.companyId);
    for (const r of rows) {
      const id = Number(r.lead_id);
      const h = history.get(id)!;
      const tries = summarizeAttempts({ results: h.results, dials: h.dials, starts: h.starts, firstClaimedAt: r.first_claimed_at }, now);
      out.set(id, nextAction({ createdAt: r.claimed_at, status: r.status, whatsappSentAt: r.whatsapp_sent_at, attemptsToday: tries.today, attemptDays: tries.days, attemptsTotal: tries.total, now, policy })?.label ?? null);
    }
    return out;
  }

  /** A lead and everything trailing it (its promised calls, its owed booking reminder calls) to another rep, as a fresh claim. */
  private async handOver(em: EntityManager, s: Scope, leadId: number, fromUserId: string | null, toUserId: string, now: Date) {
    // the first claim is kept before claimed_at moves (MySQL applies SET left to right, so one statement would read the new value)
    await em
      .getRepository(Lead)
      .createQueryBuilder()
      .update()
      .set({ first_claimed_at: () => 'COALESCE(first_claimed_at, claimed_at, :now)' } as any)
      .where('company_id = :c AND id = :id', { c: s.companyId, id: leadId, now })
      .execute();
    await em.getRepository(Lead).update({ company_id: s.companyId, id: leadId }, { owner_user_id: toUserId, claimed_at: now });
    await em.getRepository(LeadHandover).insert({ company_id: s.companyId, lead_id: leadId, from_user_id: fromUserId, to_user_id: toUserId, reason: 'redistributed', attempts: 0 });
    const moved = fromUserId ? (await em.getRepository(Reminder).update({ company_id: s.companyId, lead_id: leadId, user_id: fromUserId }, { user_id: toUserId })).affected ?? 0 : 0;
    await em
      .getRepository(Booking)
      .createQueryBuilder()
      .update()
      .set({ reminder_owner_user_id: toUserId })
      .where("company_id = :c AND lead_id = :id AND status = 'scheduled' AND reminder_call_at IS NULL", { c: s.companyId, id: leadId })
      .execute();
    return moved;
  }

  /**
   * Hands selected rows of one tab to one rep. A promised call moves with its lead (only the lead's holder can record
   * the outcome); a booking moves only its reminder call (the lead stays with the rep the month's share is measured
   * against); an untouched or second-day lead moves itself. What stays is named, with the reason.
   */
  async transfer(user: TenantPrincipal, dto: TransferDto) {
    const s = this.scope(user);
    const target = await this.dataSource.getRepository(CompanyMembership).findOne({ where: { company_id: s.companyId, user_id: dto.user_id }, relations: ['user'] });
    if (!target || target.status !== MembershipStatus.ACTIVE || (target.user && target.user.status !== 'active' && target.user.status !== 'pending')) {
      throw new BadRequestException({ message: 'لازم تحدد موظف موجود', code: 'OWNER_NOT_FOUND' });
    }
    if (!s.all && target.team_id !== null && target.team_id !== s.teamId) throw new ForbiddenException({ message: 'الموظف ليس في فريقك', code: 'OTHER_TEAM' });

    const ids = [...new Set(dto.ids)];
    const kind: FollowupKind = dto.kind;
    const base = (qb: SelectQueryBuilder<any>) => {
      qb.innerJoin(Campaign, 'c', 'c.id = l.campaign_id AND c.company_id = l.company_id')
        .leftJoin(Doctor, 'd', 'd.id = COALESCE(l.doctor_id, c.doctor_id) AND d.company_id = l.company_id')
        .andWhere('l.company_id = :company', { company: s.companyId });
      if (!s.all) qb.andWhere(s.teamId === null ? '1 = 0' : 'd.team_id = :team', { team: s.teamId });
      return qb;
    };
    let rows: { id: number; owner: string | null; lead_id: number; team_id: number | null; called: boolean; live: boolean }[];
    if (kind === 'scheduled') {
      const qb = this.dataSource.getRepository(Reminder).createQueryBuilder('r').innerJoin(Lead, 'l', 'l.id = r.lead_id AND l.company_id = r.company_id').where('r.id IN (:...ids)', { ids });
      rows = (await base(qb).select(['r.id AS id', 'r.user_id AS owner', 'r.lead_id AS lead_id', 'd.team_id AS team_id']).getRawMany()).map((r) => ({ ...r, called: false, live: true }));
    } else if (kind === 'bookings') {
      const qb = this.dataSource.getRepository(Booking).createQueryBuilder('b').innerJoin(Lead, 'l', 'l.id = b.lead_id AND l.company_id = b.company_id').where('b.id IN (:...ids)', { ids });
      rows = (await base(qb).select(['b.id AS id', 'b.reminder_owner_user_id AS owner', 'b.lead_id AS lead_id', 'd.team_id AS team_id', 'b.reminder_call_at AS called', 'b.status AS status']).getRawMany()).map((r) => ({
        ...r,
        called: !!r.called,
        live: r.status === 'scheduled',
      }));
    } else {
      const qb = this.dataSource.getRepository(Lead).createQueryBuilder('l').where('l.id IN (:...ids)', { ids });
      rows = (await base(qb).select(['l.id AS id', 'l.owner_user_id AS owner', 'l.id AS lead_id', 'd.team_id AS team_id']).getRawMany()).map((r) => ({ ...r, called: false, live: true }));
    }

    const byId = new Map(rows.map((r) => [Number(r.id), { ...r, id: Number(r.id), lead_id: Number(r.lead_id), team_id: r.team_id == null ? null : Number(r.team_id) }]));
    const skipped: { id: number; reason: string; message: string }[] = [];
    const eligible: typeof rows = [];
    const skip = (id: number, reason: string) => skipped.push({ id, reason, message: SKIP_MESSAGES[reason] });
    for (const id of ids) {
      const row = byId.get(id);
      if (!row) skip(id, 'missing');
      else if (!row.live) skip(id, 'not_live');
      else if (row.called) skip(id, 'reminder_called');
      else if (row.owner === target.user_id) skip(id, 'already_owned');
      else if (row.team_id !== null && target.team_id !== null && target.team_id !== row.team_id) skip(id, 'target_team');
      else eligible.push(row);
    }

    let movedReminders = 0;
    if (eligible.length) {
      const now = new Date();
      await this.dataSource.transaction(async (em) => {
        if (kind === 'bookings') {
          await em.getRepository(Booking).update({ company_id: s.companyId, id: In(eligible.map((r) => r.id)) }, { reminder_owner_user_id: target.user_id });
          return;
        }
        // a lead named twice (two promises on one lead) moves once
        const leads = new Map(eligible.map((r) => [r.lead_id, r.owner]));
        for (const [leadId, from] of leads) movedReminders += await this.handOver(em, s, leadId, from, target.user_id, now);
      });
    }
    return { kind, to_name: target.user?.name ?? null, moved_count: eligible.length, skipped, moved_reminder_count: movedReminders };
  }
}
