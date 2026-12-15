import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { addDays, cairoDateTime, cairoDay, cairoWallStamp, toInstant } from '../../common/clock/cairo-clock';
import { escapeLike, foldSql, foldText } from '../../common/text/arabic-fold';
import { hasPermission, TenantPrincipal, tenantScope } from '../../common/tenant/tenant-scope';
import { Campaign } from '../../domain/core/campaign.entity';
import { Doctor } from '../../domain/core/doctor.entity';
import { Lead } from '../../domain/core/lead.entity';
import { Service } from '../../domain/core/service.entity';
import { Booking } from '../../domain/history/booking.entity';
import { BookingEvent } from '../../domain/history/booking-event.entity';
import { CallResult } from '../../domain/history/call-result.entity';
import { Reminder } from '../../domain/history/reminder.entity';
import { leadStatusAfterVisit } from '../../domain/booking-lifecycle';
import { Company } from '../../modules/companies/entities/company.entity';
import { effectiveProfile } from '../../modules/companies/industry/industries';
import { CompanyMembership, MembershipStatus } from '../../modules/company-memberships/entities/company-membership.entity';
import { MessageTemplate } from '../../modules/message-templates/entities/message-template.entity';
import { buildContext, renderTemplate } from '../../modules/mobile/messages/templates';
import { companyTemplate } from '../../modules/mobile/messages/company-templates';
import { AttendanceDto, BookingListQuery, UpdateBookingDto } from './dto/bookings.dto';

/** The most rows one page of the list answers, and its size when none is asked for. */
export const MAX_BOOKING_ROWS = 1000;
/** How long a visit may wait for the clinic's answer before the page calls it overdue (the web's RESULT_GRACE_DAYS). */
const RESULT_GRACE_DAYS = 3;
/** When the system's own next-day call rings (owner, 2026-09-29): 10:00 Cairo the morning after. */
const NEXT_DAY_CALL_TIME = '10:00';

const isDuplicate = (e: any) => (e?.code ?? e?.driverError?.code) === 'ER_DUP_ENTRY';
/** An instant as Cairo wall time, "2026-11-05 16:30". */
const wall = (v: unknown) => {
  const at = toInstant(v as any);
  return at ? cairoWallStamp(at).slice(0, 16) : null;
};
/** "2026-11-05 16:30" (Cairo) as the instant it names. */
const fromWall = (s: string) => {
  const [day, time] = s.replace('T', ' ').split(' ');
  return cairoDateTime(day, time);
};

interface Scope {
  companyId: string;
  all: boolean;
  teamId: number | null;
}

/**
 * Bookings for the dashboard (the original's /admin/bookings and its actions), on the rebuilt schema: the list with
 * its reminder-call state, the clinic's attendance report (bulk, correctable, undoable), cancelling, moving a visit,
 * correcting the case's name, handing the reminder call to another rep, and the copy-ready summary. A booking belongs
 * to its lead's unit; a team lead sees and touches only their own team's.
 */
@Injectable()
export class BookingsService {
  constructor(private readonly dataSource: DataSource) {}

  private scope(user: TenantPrincipal): Scope {
    return { companyId: tenantScope(user) as string, all: hasPermission(user, 'scope.all_teams'), teamId: user.team_id ?? null };
  }

  /** Bookings the caller may see, joined to lead `l`, campaign `c` and unit `d`. */
  private base(s: Scope, em: EntityManager = this.dataSource.manager) {
    const qb = em
      .getRepository(Booking)
      .createQueryBuilder('b')
      .innerJoin(Lead, 'l', 'l.id = b.lead_id AND l.company_id = b.company_id')
      .innerJoin(Campaign, 'c', 'c.id = l.campaign_id AND c.company_id = b.company_id')
      .leftJoin(Doctor, 'd', 'd.id = COALESCE(l.doctor_id, c.doctor_id) AND d.company_id = b.company_id')
      .where('b.company_id = :company', { company: s.companyId });
    if (!s.all) qb.andWhere(s.teamId === null ? '1 = 0' : 'd.team_id = :team', { team: s.teamId });
    return qb;
  }

  async list(user: TenantPrincipal, f: BookingListQuery) {
    const s = this.scope(user);
    const qb = this.base(s)
      .leftJoin(Service, 's', 's.id = b.service_id AND s.company_id = b.company_id')
      .leftJoin('b.booked_by', 'bm')
      .leftJoin('bm.user', 'bu')
      .leftJoin('b.reminder_owner', 'rm')
      .leftJoin('rm.user', 'ru');

    const text = (f.q ?? '').trim();
    const needs = f.needs_attendance === '1' || f.needs_attendance === 'true';
    if (text.length >= 2) {
      // A name is not a question about a day: it searches every booking, and the date filters step aside.
      const like = `%${escapeLike(foldText(text))}%`;
      const digits = text.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\D/g, '').replace(/^0+/, '');
      const fields = ['l.name', 'l.alt_name', 'b.case_name', 'b.notes'].map((x) => `${foldSql(x)} LIKE :like ESCAPE '\\\\'`);
      if (digits.length >= 3) fields.push('l.phone LIKE :digits', 'l.whatsapp_phone LIKE :digits', 'l.alt_phone LIKE :digits');
      qb.andWhere(`(${fields.join(' OR ')})`, { like, digits: `%${digits}%` });
    } else if (needs) {
      // Every visit whose day has come with no result recorded, across all dates: a worklist, not one day's view.
      qb.andWhere("b.status = 'scheduled' AND b.scheduled_for < :tomorrow", { tomorrow: cairoDateTime(addDays(cairoDay(), 1)) });
    } else {
      if (f.from) qb.andWhere('b.scheduled_for >= :from', { from: cairoDateTime(f.from) });
      if (f.to) qb.andWhere('b.scheduled_for < :to', { to: cairoDateTime(addDays(f.to, 1)) });
    }
    // When the booking was made is a separate question and narrows every view except a search.
    if (text.length < 2) {
      if (f.booked_from) qb.andWhere('b.created_at >= :bfrom', { bfrom: cairoDateTime(f.booked_from) });
      if (f.booked_to) qb.andWhere('b.created_at < :bto', { bto: cairoDateTime(addDays(f.booked_to, 1)) });
    }
    if (f.doctor_id) qb.andWhere('d.id = :doctor', { doctor: f.doctor_id });
    if (f.owner) qb.andWhere('l.owner_user_id = :owner', { owner: f.owner });

    // What the whole list says about itself, every page of it: how many, how many still owe the reminder call, how many
    // of those are past its time, and how many visits have waited longer than the grace days for their result.
    const nowWall = cairoWallStamp().slice(0, 16);
    const today = nowWall.slice(0, 10);
    const owedSql = "b.status = 'scheduled' AND (b.reminder_call_at IS NULL OR b.reminder_outcome = 'reminder_no_answer')";
    const sums = await qb
      .clone()
      .select('COUNT(DISTINCT b.id)', 'total')
      .addSelect(`COALESCE(SUM(CASE WHEN ${owedSql} THEN 1 ELSE 0 END), 0)`, 'owed')
      .addSelect(`COALESCE(SUM(CASE WHEN ${owedSql} AND b.scheduled_for < :lateBefore THEN 1 ELSE 0 END), 0)`, 'late')
      .addSelect(`COALESCE(SUM(CASE WHEN b.status = 'scheduled' AND b.scheduled_for < :overdueBefore THEN 1 ELSE 0 END), 0)`, 'overdue')
      // the reminder is due a day before the visit at its time: late once that wall time has passed
      .setParameter('lateBefore', cairoDateTime(addDays(today, 1), nowWall.slice(11)))
      .setParameter('overdueBefore', cairoDateTime(addDays(today, -RESULT_GRACE_DAYS)))
      .getRawOne();
    const total = Number(sums?.total) || 0;
    const counts = { owed: Number(sums?.owed) || 0, late: Number(sums?.late) || 0, overdue: Number(sums?.overdue) || 0 };
    const limit = Math.min(Math.max(Number(f.limit) || MAX_BOOKING_ROWS, 1), MAX_BOOKING_ROWS);
    const pages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(Math.max(Number(f.page) || 1, 1), pages);

    // Newest booking first: the one an admin looks for is usually the one just added. A day's work (the worklist or
    // a visit-day range) reads in the order the clinic will see people.
    const dayOrder = needs || !!f.from || !!f.to;
    if (dayOrder && text.length < 2) qb.orderBy('b.scheduled_for', 'ASC').addOrderBy('b.id', 'ASC');
    else qb.orderBy('b.created_at', 'DESC').addOrderBy('b.id', 'DESC');

    const rows = !total ? [] : await qb
      .select([
        'b.id AS id', 'b.status AS status', 'b.scheduled_for AS scheduled_for', 'b.contacted_at AS contacted_at', 'b.created_at AS booked_at',
        'b.reminder_call_at AS reminder_call_at', 'b.reminder_outcome AS reminder_outcome', 'b.reminder_message_at AS reminder_message_at',
        'b.reminder_no_answer_count AS no_answer_count', 'b.notes AS notes', 'b.case_name AS case_name',
        'b.booked_by_user_id AS booked_by_id', 'b.reminder_owner_user_id AS reminder_owner_id',
        'l.id AS lead_id', 'l.name AS lead_name', 'l.phone AS lead_phone', 'l.notes AS lead_notes', 'l.alt_name AS alt_name', 'l.alt_phone AS alt_phone',
        's.name AS service_name', 'd.id AS doctor_id', 'd.name AS doctor_name', 'd.team_id AS team_id',
        'bu.name AS booked_by_name', 'ru.name AS reminder_owner_name',
      ])
      .offset((page - 1) * limit)
      .limit(limit)
      .getRawMany();

    const bookings = rows.map((r) => {
      const scheduledFor = wall(r.scheduled_for);
      // The reminder's own clock, the one the app's rows carry: due a day before the visit at its time, late once
      // that has passed with no answer (مردّش is no answer).
      const dueAt = scheduledFor ? `${addDays(scheduledFor.slice(0, 10), -1)} ${scheduledFor.slice(11)}` : null;
      const owed = r.status === 'scheduled' && (!r.reminder_call_at || r.reminder_outcome === 'reminder_no_answer');
      return {
        id: Number(r.id),
        status: r.status,
        scheduled_for: scheduledFor,
        contacted_at: wall(r.contacted_at),
        booked_at: wall(r.booked_at),
        reminder_call_at: wall(r.reminder_call_at),
        reminder_outcome: r.reminder_outcome,
        reminder_message_at: wall(r.reminder_message_at),
        no_answer_count: Number(r.no_answer_count) || 0,
        reminder_due_at: dueAt,
        reminder_late: owed && !!dueAt && dueAt < nowWall,
        notes: r.notes,
        case_name: r.case_name,
        lead_id: Number(r.lead_id),
        lead_name: r.lead_name,
        lead_phone: r.lead_phone,
        lead_notes: r.lead_notes,
        alt_name: r.alt_name,
        alt_phone: r.alt_phone,
        service_name: r.service_name,
        doctor_id: Number(r.doctor_id),
        doctor_name: r.doctor_name,
        team_id: r.team_id == null ? null : Number(r.team_id),
        booked_by_id: r.booked_by_id,
        booked_by_name: r.booked_by_name,
        reminder_owner_id: r.reminder_owner_id,
        reminder_owner_name: r.reminder_owner_name,
      };
    });
    return { bookings, total, page, pages, limit, counts, truncated: page < pages };
  }

  /** One booking in the caller's reach, with its lead's name and owner and its unit's team. */
  private async findInScope(s: Scope, id: number, em?: EntityManager) {
    const row = await this.base(s, em)
      .andWhere('b.id = :id', { id })
      .select([
        'b.id AS id', 'b.lead_id AS lead_id', 'b.status AS status', 'b.scheduled_for AS scheduled_for', 'b.created_at AS created_at',
        'b.reminder_call_at AS reminder_call_at', 'b.reminder_owner_user_id AS reminder_owner_id', 'b.case_name AS case_name',
        'l.name AS lead_name', 'l.owner_user_id AS lead_owner_id', 'd.team_id AS team_id',
      ])
      .getRawOne();
    if (!row) throw new NotFoundException({ message: 'الحجز غير موجود', code: 'BOOKING_NOT_FOUND' });
    return { ...row, id: Number(row.id), lead_id: Number(row.lead_id), team_id: row.team_id == null ? null : Number(row.team_id) };
  }

  private event(em: EntityManager, s: Scope, bookingId: number, kind: string, by: string, detail: unknown = null) {
    return em.getRepository(BookingEvent).insert({ company_id: s.companyId, booking_id: bookingId, kind, by_user_id: by, detail: detail ? JSON.stringify(detail) : null });
  }

  /** Takes the system's own reminders off a lead: the reason for them is gone. */
  private dropAutoReminders(em: EntityManager, s: Scope, leadId: number, reasons = ['no_show', 'unconfirmed']) {
    return em.getRepository(Reminder).delete({ company_id: s.companyId, lead_id: leadId, reason: In(reasons) });
  }

  /**
   * The next-day call after a no-show ("اللي ما بيحضرش لازم نكلمه تاني يوم"): a follow-up on the lead at 10:00 Cairo the
   * next morning, for the rep holding it (the reminder owner when nobody does). One reminder per lead and rep is moved,
   * never doubled.
   */
  private async scheduleNextDayCall(em: EntityManager, s: Scope, b: { lead_id: number; lead_owner_id: string | null; reminder_owner_id: string | null }) {
    const userId = b.lead_owner_id || b.reminder_owner_id;
    if (!userId) return;
    const when = cairoDateTime(addDays(cairoDay(), 1), NEXT_DAY_CALL_TIME);
    const repo = em.getRepository(Reminder);
    const existing = await repo.findOne({ where: { company_id: s.companyId, lead_id: b.lead_id, user_id: userId }, order: { id: 'DESC' } });
    if (existing) await repo.update({ id: existing.id }, { remind_at: when, reason: 'no_show' });
    else await repo.insert({ company_id: s.companyId, lead_id: b.lead_id, user_id: userId, remind_at: when, reason: 'no_show' });
  }

  /**
   * The clinic's report of who came (the original's /admin/bookings/attendance), for a batch at once. A booking is
   * recorded once; re-recording one needs `force` (a correction from its own row), so a report pasted twice cannot
   * flip leads back and forth. A cancelled booking never happened; a visit still ahead has nothing to report yet.
   * `attended: null` puts a recorded booking back to "needs recording". The audit row is a `manual` call result, so it
   * never counts as a call anyone made.
   */
  async attendance(user: TenantPrincipal, dto: AttendanceDto) {
    const s = this.scope(user);
    const clearing = dto.attended === null;
    const outcome = clearing ? null : dto.attended ? 'examined' : 'no_show';
    const ids = [...new Set(dto.booking_ids)];
    const rows = await this.base(s)
      .andWhere('b.id IN (:...ids)', { ids })
      .select(['b.id AS id', 'b.lead_id AS lead_id', 'b.status AS status', 'b.scheduled_for AS scheduled_for', 'b.reminder_owner_user_id AS reminder_owner_id', 'l.owner_user_id AS lead_owner_id'])
      .getRawMany();
    const now = Date.now();
    const reasons = { cancelled: 0, already_recorded: 0, future: 0, out_of_reach: ids.length - rows.length, not_recorded: 0 };
    const eligible = rows.filter((b) => {
      if (b.status === 'cancelled') return reasons.cancelled++, false;
      if (clearing) {
        if (b.status !== 'examined' && b.status !== 'no_show') return reasons.not_recorded++, false;
        return true;
      }
      if (b.status !== 'scheduled' && dto.force !== true) return reasons.already_recorded++, false;
      if ((toInstant(b.scheduled_for)?.getTime() ?? 0) > now) return reasons.future++, false;
      return true;
    });
    if (!eligible.length) {
      const why =
        reasons.not_recorded > 0
          ? 'لم تُسجَّل نتيجة هذه الحجوزات، فلا يوجد ما يُسترجع'
          : reasons.already_recorded > 0
            ? 'سُجّلت نتيجة هذه الحجوزات؛ صحّحها من سطر الحجز نفسه'
            : reasons.future > 0
              ? 'لم يحن موعد الحجز بعد؛ لا يمكن تسجيل حضور لموعد مستقبلي'
              : 'لا توجد حجوزات صالحة للتسجيل ضمن المحدد';
      throw new BadRequestException({ message: why, code: 'NOTHING_TO_RECORD', reasons });
    }

    try {
      await this.dataSource.transaction(async (em) => {
        for (const raw of eligible) {
          const b = { id: Number(raw.id), lead_id: Number(raw.lead_id), lead_owner_id: raw.lead_owner_id, reminder_owner_id: raw.reminder_owner_id };
          const results = em.getRepository(CallResult);
          if (clearing) {
            await em.getRepository(Booking).update({ company_id: s.companyId, id: b.id }, { status: 'scheduled' });
            await this.dropAutoReminders(em, s, b.lead_id, ['no_show']);
            await this.event(em, s, b.id, 'attendance_cleared', user.id);
            await em.getRepository(Lead).update({ company_id: s.companyId, id: b.lead_id }, { status: 'booked' });
            await results.delete({ company_id: s.companyId, booking_id: b.id, kind: 'manual', outcome: In(['examined', 'no_show']) });
            continue;
          }
          await em.getRepository(Booking).update({ company_id: s.companyId, id: b.id }, { status: outcome! });
          await this.event(em, s, b.id, outcome!, user.id);
          // a no-show goes back to «متابعة لاحقة» (leadStatusAfterVisit); the booking keeps «لم يحضر»
          await em.getRepository(Lead).update({ company_id: s.companyId, id: b.lead_id }, leadStatusAfterVisit(outcome!));
          // The visit is over either way: a "call before the visit" reminder has nothing left to say.
          await this.dropAutoReminders(em, s, b.lead_id);
          if (outcome === 'no_show') await this.scheduleNextDayCall(em, s, b);
          // One audit row per visit: a correction rewrites it rather than adding a second attendance.
          const prior = await results.findOne({ where: { company_id: s.companyId, booking_id: b.id, kind: 'manual', outcome: In(['examined', 'no_show']) }, order: { id: 'DESC' } });
          if (prior) await results.update({ id: prior.id }, { outcome: outcome!, user_id: user.id, created_at: new Date() });
          else await results.insert({ company_id: s.companyId, lead_id: b.lead_id, user_id: user.id, outcome: outcome!, kind: 'manual', booking_id: b.id });
        }
      });
    } catch (e) {
      // putting a result back would make a second live booking for a lead that has booked again since
      if (isDuplicate(e)) throw new ConflictException({ message: 'لدى العميل حجز آخر قائم، لا يمكن استرجاع هذا الحجز', code: 'LEAD_HAS_LIVE_BOOKING' });
      throw e;
    }
    return { updated: eligible.length, skipped: ids.length - eligible.length, outcome, reasons };
  }

  /** Cancels a booking known to be off before the reminder call; the lead goes back to follow-up. */
  async cancel(user: TenantPrincipal, id: number) {
    const s = this.scope(user);
    const b = await this.findInScope(s, id);
    if (b.status === 'cancelled') throw new BadRequestException({ message: 'الحجز ملغى بالفعل', code: 'ALREADY_CANCELLED' });
    // Once attendance is recorded the visit already happened: nothing is left to cancel.
    if (b.status !== 'scheduled') throw new BadRequestException({ message: 'سُجّلت نتيجة الحجز، ولا يمكن إلغاؤه', code: 'ALREADY_RECORDED' });
    await this.dataSource.transaction(async (em) => {
      await em.getRepository(Booking).update({ company_id: s.companyId, id }, { status: 'cancelled' });
      await this.event(em, s, id, 'cancelled', user.id);
      await this.dropAutoReminders(em, s, b.lead_id, ['unconfirmed']);
      await em.getRepository(Lead).update({ company_id: s.companyId, id: b.lead_id }, { status: 'follow_up' });
    });
    return { id, status: 'cancelled' };
  }

  /** The case's name (the patient, when not the client). The client's own name means "no case name". */
  private async renameCase(em: EntityManager, s: Scope, b: { id: number; case_name: string | null; lead_name: string }, caseName: string, by: string) {
    const clean = caseName.trim().slice(0, 200) || null;
    const next = clean && clean !== b.lead_name ? clean : null;
    if ((b.case_name || null) === next) return false;
    await em.getRepository(Booking).update({ company_id: s.companyId, id: b.id }, { case_name: next });
    await this.event(em, s, b.id, 'case_renamed', by, { from: b.case_name || b.lead_name, to: next || b.lead_name });
    return true;
  }

  /**
   * Moves a visit (the clinic rang to change it) and/or corrects the case's name. A live booking's reminder call starts
   * over, since a call made for the old date says nothing about the new one. A visit already recorded can only have
   * its day corrected to a moment already gone (it was entered on the wrong day).
   */
  async update(user: TenantPrincipal, id: number, dto: UpdateBookingDto) {
    const s = this.scope(user);
    if (dto.scheduled_for === undefined && dto.case_name === undefined) {
      throw new BadRequestException({ message: 'لا يوجد ما يتغيّر', code: 'NOTHING_TO_CHANGE' });
    }
    const b = await this.findInScope(s, id);
    const next = dto.scheduled_for ? fromWall(dto.scheduled_for) : null;
    if (next) {
      if (b.status === 'cancelled') throw new BadRequestException({ message: 'الحجز ملغى، ولا يمكن تغيير موعده', code: 'BOOKING_CANCELLED' });
      if (b.status !== 'scheduled' && next.getTime() > Date.now()) {
        throw new BadRequestException({ message: 'سُجّل الكشف؛ يجب أن يكون تاريخه في الماضي', code: 'RECORDED_IN_FUTURE' });
      }
    }
    await this.dataSource.transaction(async (em) => {
      if (dto.case_name !== undefined) await this.renameCase(em, s, b, dto.case_name, user.id);
      if (!next) return;
      const reset = b.status === 'scheduled' ? { reminder_call_at: null, reminder_outcome: null, reminder_no_answer_count: 0, reminder_first_no_answer_at: null } : {};
      await em.getRepository(Booking).update({ company_id: s.companyId, id }, { scheduled_for: next, ...reset });
      await this.event(em, s, id, 'rescheduled', user.id, { from: wall(b.scheduled_for), to: wall(next) });
    });
    return { id, scheduled_for: next ? wall(next) : wall(b.scheduled_for), previous_scheduled_for: wall(b.scheduled_for) };
  }

  /**
   * Hands the reminder call to another rep (the one who booked it is out today). Only the call moves: the lead stays
   * with its rep. Never across teams.
   */
  async reminderOwner(user: TenantPrincipal, id: number, userId: string) {
    const s = this.scope(user);
    const b = await this.findInScope(s, id);
    if (b.status !== 'scheduled') throw new BadRequestException({ message: 'الحجز غير قائم: أُلغي أو سُجّلت نتيجته', code: 'BOOKING_NOT_LIVE' });
    if (b.reminder_call_at) throw new BadRequestException({ message: 'أُجريت مكالمة التذكير بالفعل', code: 'REMINDER_DONE' });
    const m = await this.dataSource.getRepository(CompanyMembership).findOne({ where: { company_id: s.companyId, user_id: userId }, relations: ['user'] });
    if (!m || m.status !== MembershipStatus.ACTIVE || (m.user && m.user.status !== 'active' && m.user.status !== 'pending')) {
      throw new BadRequestException({ message: 'الموظف غير موجود أو متوقف', code: 'OWNER_NOT_FOUND' });
    }
    if (b.team_id !== null && m.team_id !== null && m.team_id !== b.team_id) {
      throw new BadRequestException({ message: 'الموظف ليس في فريق الحجز نفسه', code: 'OWNER_OTHER_TEAM' });
    }
    if (!s.all && m.team_id !== null && m.team_id !== s.teamId) throw new ForbiddenException({ message: 'الموظف ليس في فريقك', code: 'OTHER_TEAM' });
    await this.dataSource.getRepository(Booking).update({ company_id: s.companyId, id }, { reminder_owner_user_id: userId });
    return { id, reminder_owner_id: userId, reminder_owner_name: m.user?.name ?? null };
  }

  /** The copy-ready booking summary the rep gets in the app (the company's own wording when it has one). */
  async summary(user: TenantPrincipal, id: number) {
    const s = this.scope(user);
    await this.findInScope(s, id);
    const r = await this.base(s)
      .andWhere('b.id = :id', { id })
      .leftJoin(Service, 's', 's.id = b.service_id AND s.company_id = b.company_id')
      .leftJoin('b.booked_by', 'bm')
      .leftJoin('bm.user', 'bu')
      .leftJoin('l.owner', 'om')
      .leftJoin('om.user', 'ou')
      .select([
        'l.name AS name', 'l.phone AS phone', 'l.whatsapp_phone AS whatsapp_phone', 'ou.name AS rep_name', 'd.name AS doctor_name', 'c.name AS campaign_name',
        'b.scheduled_for AS scheduled_for', 'b.contacted_at AS contacted_at', 'b.notes AS notes', 'b.case_name AS case_name',
        's.name AS service_name', 'bu.name AS booked_by',
      ])
      .getRawOne();
    // the company's own wording, else the shipped one in its industry's words (campaign, not doctor)
    const template = (await companyTemplate(this.dataSource, s.companyId, 'booking_summary'))!;
    return renderTemplate(
      template,
      buildContext({
        lead: { name: r.name, phone: r.phone, whatsapp_phone: r.whatsapp_phone, rep_name: r.rep_name, doctor_name: r.doctor_name, campaign_name: r.campaign_name },
        booking: { scheduled_for: wall(r.scheduled_for), contacted_at: wall(r.contacted_at), notes: r.notes, case_name: r.case_name, service_name: r.service_name, booked_by: r.booked_by },
      }),
    );
  }
}
