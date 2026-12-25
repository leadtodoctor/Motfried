import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { addDays, cairoDateTime, cairoDay } from '../../../common/clock/cairo-clock';
import { Booking } from '../../../domain/history/booking.entity';
import { CallLogEntry } from '../../../domain/history/call-log-entry.entity';
import { Lead } from '../../../domain/core/lead.entity';
import { Reminder } from '../../../domain/history/reminder.entity';
import { CompanySetting } from '../../company-settings/entities/company-setting.entity';
import { LIFECYCLE_STATUSES, parseWeeklyOffDays, previousWorkingDay, WEEKLY_OFF_KEY } from '../lifecycle/lifecycle';
import { LATER_FOLLOWUP_SQL, REMINDER_HORIZON_MS, VISIT_GRACE_MS, WORKED_SINCE_CLAIM_SQL } from './claim.constants';
import { loadCallPolicy } from '../lifecycle/call-policy';

export interface RepTodo {
  scheduled: number;
  untouched: number;
  secondDay: number;
  bookings: number;
  messages: number;
  attendance: number;
  total: number;
}

/**
 * What is still owed today on the rep's own list, by tab (the original's repTodo): promised calls whose time has come,
 * leads pulled and never called, yesterday's unanswered ones, bookings owed a reminder call, confirmed visits owed their
 * reminder message, and visits gone past with no result. "No work" is only believable when all of these are empty.
 */
@Injectable()
export class RepTodoService {
  constructor(private readonly dataSource: DataSource) {}

  async offDays(companyId: string) {
    const row = await this.dataSource.getRepository(CompanySetting).findOne({ where: { company_id: companyId, key: WEEKLY_OFF_KEY } });
    return parseWeeklyOffDays(row?.value);
  }

  /** Whether the rep's phone shows an outgoing call to this lead on the Cairo day of `at`. */
  private async rangOnDayOf(companyId: string, userId: string, leadId: number, at: Date | null) {
    if (!at) return false;
    const day = cairoDay(at);
    const n = await this.dataSource
      .getRepository(CallLogEntry)
      .createQueryBuilder('e')
      .where("e.company_id = :c AND e.user_id = :u AND e.lead_id = :l AND e.direction = 'outbound'", { c: companyId, u: userId, l: leadId })
      .andWhere('e.occurred_at >= :from AND e.occurred_at < :to', { from: cairoDateTime(day).getTime(), to: cairoDateTime(addDays(day, 1)).getTime() })
      .getCount();
    return n > 0;
  }

  /** Today's confirmed visits whose reminder message has not gone out (a nudge, never a gate). */
  messagesPending(companyId: string, userId: string, now: Date = new Date()): Promise<number> {
    const today = cairoDay(now);
    const dayStart = cairoDateTime(today);
    const dayEnd = cairoDateTime(addDays(today, 1));
    const passedBefore = new Date(now.getTime() - VISIT_GRACE_MS);
    return this.dataSource
      .getRepository(Booking)
      .createQueryBuilder('b')
      .innerJoin(Lead, 'l', 'l.id = b.lead_id AND l.company_id = b.company_id')
      .where("b.company_id = :c AND b.reminder_owner_user_id = :u AND b.status = 'scheduled' AND b.reminder_outcome = 'reminder_confirmed' AND b.reminder_message_at IS NULL", { c: companyId, u: userId })
      .andWhere('b.scheduled_for >= :dayStart AND b.scheduled_for < :dayEnd AND b.scheduled_for >= :passedBefore', { dayStart, dayEnd, passedBefore })
      .andWhere('(l.whatsapp_sent_at IS NULL OR l.whatsapp_sent_at < :dayStart)', { dayStart })
      .getCount();
  }

  async counts(companyId: string, userId: string, now: Date = new Date()): Promise<RepTodo> {
    const today = cairoDay(now);
    const dayStart = cairoDateTime(today);
    const dayEnd = cairoDateTime(addDays(today, 1));
    const passedBefore = new Date(now.getTime() - VISIT_GRACE_MS);
    const horizon = new Date(now.getTime() + REMINDER_HORIZON_MS);
    const leads = this.dataSource.getRepository(Lead);
    const policy = await loadCallPolicy(this.dataSource, companyId);

    const scheduled = await this.dataSource
      .getRepository(Reminder)
      .createQueryBuilder('r')
      .innerJoin(Lead, 'l', 'l.id = r.lead_id AND l.company_id = r.company_id')
      .where('r.company_id = :c AND r.user_id = :u AND l.owner_user_id = :u AND r.remind_at <= :now', { c: companyId, u: userId, now })
      .andWhere(LATER_FOLLOWUP_SQL)
      .getCount();

    const untouched = await leads
      .createQueryBuilder('l')
      .where('l.company_id = :c AND l.owner_user_id = :u AND l.claimed_at IS NOT NULL AND l.status IN (:...live)', { c: companyId, u: userId, live: LIFECYCLE_STATUSES })
      .andWhere('l.claimed_at < :dayStart', { dayStart })
      .andWhere(`NOT ${WORKED_SINCE_CLAIM_SQL}`)
      .getCount();

    const yesterday = previousWorkingDay(today, await this.offDays(companyId));
    const secondDay = await leads
      .createQueryBuilder('l')
      .where('l.company_id = :c AND l.owner_user_id = :u AND l.claimed_at IS NOT NULL AND l.status IN (:...live)', { c: companyId, u: userId, live: LIFECYCLE_STATUSES })
      .andWhere('l.whatsapp_sent_at IS NULL')
      .andWhere('l.claimed_at >= :yStart AND l.claimed_at < :yEnd', { yStart: cairoDateTime(yesterday), yEnd: cairoDateTime(addDays(yesterday, 1)) })
      .andWhere(WORKED_SINCE_CLAIM_SQL)
      .andWhere(
        "(SELECT COUNT(*) FROM call_results ct WHERE ct.company_id = l.company_id AND ct.lead_id = l.id AND ct.kind = 'lead' AND ct.created_at >= :dayStart AND ct.created_at < :dayEnd) < :perDay",
        { dayStart, dayEnd, perDay: policy.callsPerDay },
      )
      .getCount();

    // Reminder calls due by now. One marked "no answer" stops being owed once it was really rung on the day the rep said so.
    const due = await this.dataSource
      .getRepository(Booking)
      .createQueryBuilder('b')
      .where("b.company_id = :c AND b.reminder_owner_user_id = :u AND b.status = 'scheduled'", { c: companyId, u: userId })
      .andWhere("(b.reminder_call_at IS NULL OR b.reminder_outcome = 'reminder_no_answer')")
      .andWhere('b.scheduled_for <= :horizon AND b.scheduled_for >= :passedBefore', { horizon, passedBefore })
      .select(['b.id', 'b.lead_id', 'b.reminder_call_at', 'b.reminder_outcome'])
      .getMany();
    let bookings = 0;
    for (const b of due) {
      if (b.reminder_outcome !== 'reminder_no_answer' || !(await this.rangOnDayOf(companyId, userId, Number(b.lead_id), b.reminder_call_at))) bookings++;
    }
    // The next-day call to confirm a booking further ahead than that: owed as a booking's call, since «الحجوزات» is its list.
    bookings += await this.dataSource
      .getRepository(Reminder)
      .createQueryBuilder('r')
      .innerJoin(Lead, 'l', 'l.id = r.lead_id AND l.company_id = r.company_id')
      .innerJoin(Booking, 'b', "b.company_id = r.company_id AND b.lead_id = r.lead_id AND b.status = 'scheduled' AND b.reminder_owner_user_id = r.user_id")
      .where("r.company_id = :c AND r.user_id = :u AND l.owner_user_id = :u AND r.reason = 'unconfirmed' AND r.remind_at <= :now", { c: companyId, u: userId, now })
      .andWhere("l.status <> 'archived' AND b.scheduled_for > :horizon", { horizon })
      .getCount();

    const messages = await this.messagesPending(companyId, userId, now);

    // Visits from yesterday and before still owed a result (today's stay recordable, without holding "no work").
    const attendance = await this.dataSource
      .getRepository(Booking)
      .createQueryBuilder('b')
      .where("b.company_id = :c AND b.reminder_owner_user_id = :u AND b.status = 'scheduled' AND b.scheduled_for < :dayStart", { c: companyId, u: userId, dayStart })
      .getCount();

    const counts = { scheduled, untouched, secondDay, bookings, messages, attendance };
    return { ...counts, total: Object.values(counts).reduce((a, b) => a + b, 0) };
  }
}
