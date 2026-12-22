import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource, SelectQueryBuilder } from 'typeorm';
import { addDays, cairoDay, cairoDayRange, cairoWallStamp } from '../../../common/clock/cairo-clock';
import { AUTO_REMINDER_LABELS } from '../../../domain/booking-lifecycle';
import { Lead } from '../../../domain/core/lead.entity';
import { Booking } from '../../../domain/history/booking.entity';
import { Reminder } from '../../../domain/history/reminder.entity';
import { Service } from '../../../domain/core/service.entity';
import { PlanFollowupService } from '../../../features/plan-followup/plan-followup.service';
import { RepTodoService } from '../claim/rep-todo.service';
import { LATER_FOLLOWUP_SQL, VISIT_GRACE_MS, WORKED_SINCE_CLAIM_SQL } from '../claim/claim.constants';
import { LIFECYCLE_STATUSES, previousWorkingDay } from '../lifecycle/lifecycle';
import { stamp, wallTime } from '../leads/mobile-lead.wire';
import { MobileLeadsService } from '../leads/mobile-leads.service';
import { loadCallPolicy } from '../lifecycle/call-policy';

export const FOLLOWUP_KINDS = ['scheduled', 'bookings', 'untouched', 'second_day', 'examined', 'attendance'] as const;
export type FollowupKind = (typeof FOLLOWUP_KINDS)[number];
/** The kinds whose rows are bookings, and so carry the booking fields. */
const BOOKING_KINDS: FollowupKind[] = ['bookings', 'examined', 'attendance'];
const FOLLOWUP_LIMIT_DEFAULT = 200;
const FOLLOWUP_LIMIT_MAX = 500;
/**
 * The bookings and examined tabs are not cut at 200: a rep holding the original app's bookings has hundreds, the tab's
 * count said so, and the list stopped at the newest 200 (the visits behind them seemed lost).
 */
const BOOKING_LIST_LIMIT = 3000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A day the calendar actually has, or null (2026-13-45 matches the shape but is not a day). */
export function isoDateOrNull(value: unknown): string | null {
  const s = String(value ?? '');
  if (!ISO_DATE_RE.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const back = new Date(Date.UTC(y, m - 1, d));
  const text = `${back.getUTCFullYear()}-${String(back.getUTCMonth() + 1).padStart(2, '0')}-${String(back.getUTCDate()).padStart(2, '0')}`;
  return text === s ? s : null;
}

/** A booking's reminder is due 24 hours before it, at the same clock time ('YYYY-MM-DD HH:MM', Cairo wall time). */
export function reminderDueAt(wall: string | null): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(String(wall ?? ''));
  return m ? `${addDays(m[1], -1)} ${m[2]}` : null;
}

interface Opts {
  from: string | null;
  to: string | null;
  bookedFrom: string | null;
  bookedTo: string | null;
  /** «حُجز يوم»: the bookings the rep made (or holds) on that Cairo day, whatever became of them since. */
  bookedOn: string | null;
  /** The phone's alarms: the call to confirm a booking still rings, though its card is in «الحجوزات» only. */
  alarms?: boolean;
  now: Date;
}

interface Row {
  lead: Lead;
  at: string | null;
  reminder?: Reminder;
  booking?: Booking;
}

/**
 * The rep's four (six) follow-up lists and their counts, derived from the leads, reminders and bookings themselves so
 * they survive logout and reinstall. One query builder per kind serves both the list and its count, so a number on
 * the app's tab can never disagree with the rows under it.
 */
/** The accounts' word on an examined visit, as the Android app reads it (null while the visit has no case or the chase is off). */
export interface PlanFollowupItem {
  caseId: number;
  started: boolean;
  startedOn: string | null;
  reportedByName: string | null;
  reportedByRole: string | null;
  closedReason: string | null;
  closedReasonLabel: string | null;
  nextOn: string | null;
}

@Injectable()
export class MobileFollowupsService {
  constructor(private readonly dataSource: DataSource, private readonly reads: MobileLeadsService, private readonly todo: RepTodoService, private readonly plans: PlanFollowupService) {}

  private visitPassedBefore(now: Date) {
    return new Date(now.getTime() - VISIT_GRACE_MS);
  }

  /** Leads of a booking/reminder row with the doctor and service the card shows. */
  private withLead(qb: SelectQueryBuilder<any>, leadPath: string) {
    return qb
      .innerJoinAndSelect(leadPath, 'l')
      .leftJoinAndSelect('l.campaign', 'camp')
      .leftJoinAndSelect('camp.doctor', 'doc')
      // the doctor chosen for the lead itself, in a campaign of several doctors
      .leftJoinAndSelect('l.doctor', 'ldoc')
      .leftJoinAndSelect('l.service', 'svc')
      .leftJoinAndMapOne('camp.serviceRef', Service, 'csvc', 'csvc.id = camp.service_id AND csvc.company_id = camp.company_id');
  }

  private async build(companyId: string, userId: string, kind: FollowupKind, o: Opts): Promise<SelectQueryBuilder<any>> {
    const today = cairoDay(o.now);
    const todayRange = cairoDayRange(today);
    const fromDate = o.from ? cairoDayRange(o.from).start : null;
    const toDate = o.to ? cairoDayRange(o.to).end : null;

    if (kind === 'scheduled') {
      const qb = this.withLead(this.dataSource.getRepository(Reminder).createQueryBuilder('r'), 'r.lead')
        .where('r.company_id = :companyId AND r.user_id = :userId', { companyId, userId })
        // only the postponed clients and the ones who missed their visit; a booking or a visit is on its own tab
        .andWhere(o.alarms ? `((${LATER_FOLLOWUP_SQL}) OR (r.reason = 'unconfirmed' AND l.status <> 'archived'))` : LATER_FOLLOWUP_SQL);
      if (fromDate) qb.andWhere('r.remind_at >= :fromDate', { fromDate });
      if (toDate) qb.andWhere('r.remind_at < :toDate', { toDate });
      return qb.orderBy('r.remind_at', 'ASC').addOrderBy('r.id', 'ASC');
    }

    if (kind === 'attendance') {
      // Visits gone past with no result, oldest first (the one the clinic will remember least); no date filters.
      return this.withLead(this.dataSource.getRepository(Booking).createQueryBuilder('b'), 'b.lead')
        .where("b.company_id = :companyId AND b.reminder_owner_user_id = :userId AND b.status = 'scheduled' AND b.scheduled_for < :passed", {
          companyId, userId, passed: this.visitPassedBefore(o.now),
        })
        .orderBy('b.scheduled_for', 'ASC')
        .addOrderBy('b.id', 'ASC');
    }

    if (kind === 'examined' || kind === 'bookings') {
      // the service the booking was made for, which may differ from the one on the lead
      const qb = this.withLead(this.dataSource.getRepository(Booking).createQueryBuilder('b'), 'b.lead').leftJoinAndSelect('b.service', 'bsvc').where('b.company_id = :companyId', { companyId });
      if (kind === 'examined') {
        // The visits that happened, for the rep who booked them or held their reminder; newest visit first.
        qb.andWhere("(b.booked_by_user_id = :userId OR b.reminder_owner_user_id = :userId) AND b.status = 'examined'", { userId });
      } else if (o.bookedOn) {
        // «حُجز يوم»: a look back at one day's bookings, so the ones since examined, missed or cancelled are kept too.
        const day = cairoDayRange(o.bookedOn);
        qb.andWhere('(b.booked_by_user_id = :userId OR b.reminder_owner_user_id = :userId)', { userId })
          .andWhere('b.created_at >= :bookedOnStart AND b.created_at < :bookedOnEnd', { bookedOnStart: day.start, bookedOnEnd: day.end });
        return qb.orderBy('b.created_at', 'ASC').addOrderBy('b.id', 'ASC');
      } else {
        // Every scheduled booking stays on the tab whatever its reminder state; it leaves only when its status does.
        qb.andWhere("b.reminder_owner_user_id = :userId AND b.status = 'scheduled'", { userId });
      }
      if (fromDate) qb.andWhere('b.scheduled_for >= :fromDate', { fromDate });
      if (toDate) qb.andWhere('b.scheduled_for < :toDate', { toDate });
      // When it was booked, which is a different question from when the visit is.
      if (o.bookedFrom) qb.andWhere('b.created_at >= :bookedFrom', { bookedFrom: cairoDayRange(o.bookedFrom).start });
      if (o.bookedTo) qb.andWhere('b.created_at < :bookedTo', { bookedTo: cairoDayRange(o.bookedTo).end });
      if (kind === 'examined') return qb.orderBy('b.scheduled_for', 'DESC').addOrderBy('b.id', 'DESC');
      // Narrowed to visit days it is a day's work, in the order the clinic sees people; asked for everything it is a lookup.
      return o.from || o.to ? qb.orderBy('b.scheduled_for', 'ASC').addOrderBy('b.id', 'ASC') : qb.orderBy('b.created_at', 'DESC').addOrderBy('b.id', 'DESC');
    }

    const leads = this.reads
      .baseQuery()
      .where('l.company_id = :companyId AND l.owner_user_id = :userId AND l.status IN (:...live) AND l.claimed_at IS NOT NULL', { companyId, userId, live: LIFECYCLE_STATUSES });
    if (kind === 'untouched') {
      // Claimed on a Cairo day strictly before today and never called since. No date filter: it answers "who is waiting now".
      return leads.andWhere('l.claimed_at < :dayStart', { dayStart: todayRange.start }).andWhere(`NOT ${WORKED_SINCE_CLAIM_SQL}`).orderBy('l.claimed_at', 'ASC').addOrderBy('l.id', 'ASC');
    }
    // second_day: claimed on the last working day, called at least once, calls left today and no WhatsApp yet.
    const yesterday = cairoDayRange(previousWorkingDay(today, await this.todo.offDays(companyId)));
    return leads
      .andWhere('l.whatsapp_sent_at IS NULL')
      .andWhere('l.claimed_at >= :yStart AND l.claimed_at < :yEnd', { yStart: yesterday.start, yEnd: yesterday.end })
      .andWhere(WORKED_SINCE_CLAIM_SQL)
      .andWhere(
        "(SELECT COUNT(*) FROM call_results ct WHERE ct.company_id = l.company_id AND ct.lead_id = l.id AND ct.kind = 'lead' AND ct.created_at >= :dayStart AND ct.created_at < :dayEnd) < :perDay",
        { dayStart: todayRange.start, dayEnd: todayRange.end, perDay: (await loadCallPolicy(this.dataSource, companyId)).callsPerDay },
      )
      .orderBy('l.claimed_at', 'ASC')
      .addOrderBy('l.id', 'ASC');
  }

  private async rows(companyId: string, userId: string, kind: FollowupKind, o: Opts, limit: number): Promise<Row[]> {
    const qb = (await this.build(companyId, userId, kind, o)).limit(limit);
    const found = await qb.getMany();
    if (kind === 'scheduled') return (found as Reminder[]).map((reminder) => ({ lead: reminder.lead, reminder, at: stamp(reminder.remind_at) }));
    if (BOOKING_KINDS.includes(kind)) return (found as Booking[]).map((booking) => ({ lead: booking.lead, booking, at: wallTime(booking.scheduled_for) }));
    return (found as Lead[]).map((lead) => ({ lead, at: stamp(lead.claimed_at) }));
  }

  /** The name each lead's latest booking was made under (the client's own name stands in when none was given). */
  private async caseNames(companyId: string, leadIds: number[]) {
    const map = new Map<number, string>();
    if (!leadIds.length) return map;
    const bookings = await this.dataSource
      .getRepository(Booking)
      .createQueryBuilder('b')
      .where('b.company_id = :companyId AND b.lead_id IN (:...leadIds)', { companyId, leadIds })
      .orderBy('b.scheduled_for', 'DESC')
      .addOrderBy('b.id', 'DESC')
      .getMany();
    for (const b of bookings) {
      const id = Number(b.lead_id);
      if (!map.has(id)) map.set(id, b.case_name && b.case_name.trim() ? b.case_name.trim() : '');
    }
    return map;
  }

  // ───────────────────────────── GET /mobile/my/followups ─────────────────────────────
  async list(companyId: string, userId: string, q: Record<string, unknown>) {
    const kind = String(q.kind ?? '') as FollowupKind;
    if (!FOLLOWUP_KINDS.includes(kind)) throw new BadRequestException(`نوع المتابعة لازم يكون واحد من: ${FOLLOWUP_KINDS.join('، ')}`);
    const from = isoDateOrNull(q.from);
    const to = isoDateOrNull(q.to);
    const opts: Opts = { from, to, bookedFrom: isoDateOrNull(q.bookedFrom), bookedTo: isoDateOrNull(q.bookedTo), bookedOn: kind === 'bookings' ? isoDateOrNull(q.bookedOn) : null, alarms: q.alarms === '1', now: new Date() };
    const requested = Number(q.limit);
    const cap = BOOKING_KINDS.includes(kind) ? BOOKING_LIST_LIMIT : FOLLOWUP_LIMIT_MAX;
    const limit = Number.isFinite(requested) && requested > 0 ? Math.min(Math.floor(requested), cap) : BOOKING_KINDS.includes(kind) ? BOOKING_LIST_LIMIT : FOLLOWUP_LIMIT_DEFAULT;

    const rows = await this.rows(companyId, userId, kind, opts, limit);
    // One batched attempts query for the whole page rather than one per row.
    const leads = [...new Map(rows.map((r) => [Number(r.lead.id), r.lead])).values()];
    const decorated = new Map((await this.reads.decorate(companyId, leads)).map((d) => [d.id, d]));
    const names = kind === 'scheduled' ? await this.caseNames(companyId, leads.map((l) => Number(l.id))) : new Map<number, string>();
    const items: (ReturnType<MobileFollowupsService['item']> & { bookedByName?: string | null })[] = rows.map((row) => this.item(row, decorated.get(Number(row.lead.id))!, kind, opts.now, names));
    // A booking another rep made and this one was handed: «محوّل من فلان» on its card.
    const others = [...new Set(rows.map((r) => r.booking?.booked_by_user_id).filter((id): id is string => !!id && id !== userId))];
    if (others.length) {
      const users: { id: string; name: string }[] = await this.dataSource.query(`SELECT id, name FROM users WHERE id IN (${others.map(() => '?').join(',')})`, others);
      const byId = new Map(users.map((u) => [String(u.id), u.name]));
      rows.forEach((r, i) => {
        const by = r.booking?.booked_by_user_id;
        items[i].bookedByName = by && by !== userId ? byId.get(String(by)) ?? null : null;
      });
    }
    if (kind === 'examined' && items.length && (await this.plans.enabled(companyId))) {
      const plans = await this.plans.planByBooking(companyId, items.map((i) => i.bookingId).filter((id): id is number => id != null));
      for (const item of items) item.plan = ((item.bookingId != null ? plans.get(item.bookingId) : null) as PlanFollowupItem | null | undefined) ?? null;
    }
    return { kind, from, to, count: items.length, items };
  }

  private item(row: Row, lead: any, kind: FollowupKind, now: Date, names: Map<number, string>) {
    const b = row.booking;
    const isBooking = BOOKING_KINDS.includes(kind);
    const todayStart = cairoDayRange(cairoDay(now)).start;
    const nowWall = cairoWallStamp(now).slice(0, 16);

    // "اللي مردّش": unanswered once, the booking waits for one more ring and a WhatsApp; with both done it is ordinary again.
    const firstNoAnswer = b?.reminder_first_no_answer_at ?? null;
    const whatsappAt = row.lead.whatsapp_sent_at ?? null;
    const unreachedMessageSent = Boolean(b?.reminder_message_at) || Boolean(firstNoAnswer && whatsappAt && whatsappAt.getTime() >= firstNoAnswer.getTime());
    // Past its time with no result: it waits in "عدّى ميعادها", and a reminder for a visit that already happened is owed no more.
    const visitPassed = !!b && b.status === 'scheduled' && kind !== 'examined' && isBooking && b.scheduled_for < this.visitPassedBefore(now);
    // Owed, as against merely past: a day before today.
    const resultOverdue = visitPassed && !!b && b.scheduled_for < todayStart;
    const noAnswerCount = b?.reminder_no_answer_count ?? 0;
    const unreachedPending = kind === 'bookings' && b?.status === 'scheduled' && !visitPassed && b?.reminder_outcome === 'reminder_no_answer' && !(noAnswerCount >= 2 && unreachedMessageSent);
    const dueAt = kind === 'bookings' ? reminderDueAt(row.at) : null;

    return {
      visitPassed,
      resultOverdue,
      noAnswerCount: kind === 'bookings' ? noAnswerCount : 0,
      unreachedPending,
      unreachedMessageSent: kind === 'bookings' ? unreachedMessageSent : false,
      leadId: lead.id,
      leadName: lead.name,
      leadPhone: lead.phone,
      whatsappPhone: lead.whatsappPhone ?? null,
      at: row.at,
      status: lead.status,
      doctorName: lead.doctorName ?? null,
      serviceName: lead.serviceName ?? null,
      notes: lead.notes ?? null,
      altName: lead.altName ?? null,
      altPhone: lead.altPhone ?? null,
      attemptsToday: lead.attemptsToday,
      attemptsTotal: lead.attemptsTotal,
      callCount: lead.callCount ?? 0,
      // How the client was last reached when it was not a phone call: explains "we called twice" beside a refusal.
      clientContactVia: lead.clientContactVia ?? null,
      // Null whenever the lead is no longer in the follow-up lifecycle: a booked lead has an appointment, not a next call.
      nextAction: lead.nextAction,
      reminderId: kind === 'scheduled' ? Number(row.reminder!.id) : null,
      // Why the system set this reminder, when it did - null for the rep's own promise.
      reminderReason: kind === 'scheduled' ? row.reminder!.reason ?? null : null,
      reminderReasonLabel: kind === 'scheduled' && row.reminder!.reason ? (AUTO_REMINDER_LABELS as Record<string, string>)[row.reminder!.reason] || row.reminder!.reason : null,
      bookingId: isBooking ? Number(b!.id) : null,
      // scheduled on the tab itself; «حُجز يوم» also lists the ones examined, missed or cancelled since
      bookingStatus: isBooking ? b!.status : null,
      // what was booked («نوع الحجز»), so the card says it without opening the lead's history
      bookingServiceName: isBooking ? b!.service?.name ?? null : null,
      bookingNotes: isBooking ? b!.notes ?? null : null,
      caseName: isBooking ? b!.case_name ?? null : kind === 'scheduled' ? (names.has(Number(row.lead.id)) ? names.get(Number(row.lead.id)) || lead.name : null) : null,
      bookedAt: isBooking ? stamp(b!.created_at) : null,
      // The reminder's own clock: due a day before the visit at the visit's time, late once that has passed with no call.
      reminderDueAt: dueAt,
      reminderLate: kind === 'bookings' && !visitPassed && !!dueAt ? (!b!.reminder_call_at || b!.reminder_outcome === 'reminder_no_answer') && dueAt < nowWall : false,
      reminderMessageAt: kind === 'bookings' ? stamp(b!.reminder_message_at) : null,
      // What the reminder call ended in, so a card already worked says which of the four it was.
      reminderOutcome: isBooking ? b!.reminder_outcome ?? null : null,
      reminderCallAt: isBooking ? stamp(b!.reminder_call_at) : null,
      // Nothing records the slot a booking was moved *from* (rescheduling overwrites in place); kept for the app's shape.
      rescheduledFrom: null,
      // The accounts' word on the plan arrives with the finance module; until a visit has a case it is null.
      plan: null as PlanFollowupItem | null,
    };
  }

  // ───────────────────────────── GET /mobile/my/followups/counts ─────────────────────────────
  /** The row counts of the lists as the app opens them (not the dashboard's per-day figures), plus the morning-notification numbers. */
  async counts(companyId: string, userId: string) {
    const now = new Date();
    const opts: Opts = { from: null, to: null, bookedFrom: null, bookedTo: null, bookedOn: null, now };
    const countOf = async (kind: FollowupKind) => (await this.build(companyId, userId, kind, opts)).getCount();
    const [scheduled, bookings, untouched, secondDay, examined] = await Promise.all([
      countOf('scheduled'), countOf('bookings'), countOf('untouched'), countOf('second_day'), countOf('examined'),
    ]);
    const today = cairoDay(now);
    // For the phone's morning notification: the calls for today's and tomorrow's visits still without an answer.
    const reminderCallsDue = await this.dataSource
      .getRepository(Booking)
      .createQueryBuilder('b')
      .where("b.company_id = :companyId AND b.reminder_owner_user_id = :userId AND b.status = 'scheduled'", { companyId, userId })
      .andWhere("(b.reminder_call_at IS NULL OR b.reminder_outcome = 'reminder_no_answer')")
      .andWhere('b.scheduled_for >= :from AND b.scheduled_for < :to', { from: cairoDayRange(today).start, to: cairoDayRange(addDays(today, 1)).end })
      .getCount();
    const attendanceOwed = await this.dataSource
      .getRepository(Booking)
      .createQueryBuilder('b')
      .where("b.company_id = :companyId AND b.reminder_owner_user_id = :userId AND b.status = 'scheduled' AND b.scheduled_for < :dayStart", { companyId, userId, dayStart: cairoDayRange(today).start })
      .getCount();
    // «التذكيرات» on the app: the bookings whose visit is still ahead.
    const reminders = await this.dataSource
      .getRepository(Booking)
      .createQueryBuilder('b')
      .where("b.company_id = :companyId AND b.reminder_owner_user_id = :userId AND b.status = 'scheduled' AND b.scheduled_for >= :now", { companyId, userId, now })
      .getCount();
    const messagesPending = (await this.todo.counts(companyId, userId, now)).messages;
    const plan = (await this.plans.enabled(companyId)) ? await this.plans.countsForRep(companyId, userId, today) : { due: 0, pending: 0 };
    return {
      date: today,
      scheduled, bookings, untouched, secondDay, reminders,
      total: scheduled + bookings + untouched + secondDay,
      // Listed, not owed: the visits that happened are not work, so they stay out of total.
      examined,
      reminderCallsDue,
      messagesPending,
      // The post-visit plan chase: zero while the company does not use it.
      planFollowupsDue: plan.due,
      attendanceOwed,
      planFollowupsPending: plan.pending,
    };
  }
}
