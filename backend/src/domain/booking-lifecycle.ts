import { EntityManager } from 'typeorm';
import { addDays, cairoDateTime, cairoDay } from '../common/clock/cairo-clock';
import { Lead } from './core/lead.entity';
import { Booking } from './history/booking.entity';
import { BookingEvent } from './history/booking-event.entity';
import { CallResult } from './history/call-result.entity';
import { Reminder } from './history/reminder.entity';

/**
 * The writes every booking path shares (the rep's app, the dashboard, the clinic's page): one place for what recording
 * an attendance, a next-day call or a case name means, so no path can write three of the four halves. Each function
 * takes the caller's transaction (`em`) and the verified company.
 */

/** The next-day call (the owner's rule): written as a follow-up for the rep carrying the lead at 10:00 Cairo. */
export const NEXT_DAY_CALL_HOUR = 10;
export const AUTO_REMINDER_REASONS = ['no_show', 'unconfirmed'] as const;
export type AutoReminderReason = (typeof AUTO_REMINDER_REASONS)[number];
export const AUTO_REMINDER_LABELS: Record<AutoReminderReason, string> = {
  no_show: 'لم يحضر، تواصل معه واحجز موعدًا جديدًا',
  unconfirmed: 'حجز ولم يؤكد، اتصل به لتأكيد الموعد',
};

export async function logBookingEvent(em: EntityManager, companyId: string, bookingId: number, kind: string, detail: unknown, byUserId: string | null) {
  await em.getRepository(BookingEvent).insert({
    company_id: companyId,
    booking_id: bookingId,
    kind,
    detail: detail ? JSON.stringify(detail) : null,
    by_user_id: byUserId,
  });
}

/**
 * Writes this rep's one promise on this lead, moving the existing one rather than adding beside it (the original's
 * rule, now also the database's: one reminder per rep per lead).
 */
export async function upsertReminder(em: EntityManager, companyId: string, leadId: number, userId: string, when: Date, reason: string | null = null) {
  const repo = em.getRepository(Reminder);
  const existing = await repo.findOne({ where: { company_id: companyId, lead_id: leadId, user_id: userId }, order: { id: 'DESC' } });
  if (existing) {
    await repo.update({ id: existing.id, company_id: companyId }, { remind_at: when, reason });
    return { id: Number(existing.id), updated: true };
  }
  const saved = await repo.save(repo.create({ company_id: companyId, lead_id: leadId, user_id: userId, remind_at: when, reason }));
  return { id: Number(saved.id), updated: false };
}

/** Takes the system's own reminders off a lead: the reason for them is gone. */
export async function dropAutoReminders(em: EntityManager, companyId: string, leadId: number, reasons: string[] = [...AUTO_REMINDER_REASONS]) {
  const res = await em
    .getRepository(Reminder)
    .createQueryBuilder()
    .delete()
    .where('company_id = :companyId AND lead_id = :leadId AND reason IN (:...reasons)', { companyId, leadId, reasons })
    .execute();
  return res.affected ?? 0;
}

/** 10:00 Cairo on the day after `now`. */
export function nextDayCallAt(now: Date = new Date()): Date {
  return cairoDateTime(addDays(cairoDay(now), 1), `${String(NEXT_DAY_CALL_HOUR).padStart(2, '0')}:00`);
}

/**
 * Writes the next-day call for a booking. The lead's holder gets it (she is the one who can record its outcome); the
 * reminder owner when the lead has no holder. For an unconfirmed booking the call must land before the visit: the
 * morning after, or two hours ahead of the slot when that comes first, and not at all when even that is behind us.
 */
export async function scheduleNextDayCall(em: EntityManager, companyId: string, bookingId: number, reason: AutoReminderReason, now: Date = new Date()) {
  const b = await em.getRepository(Booking).findOne({ where: { company_id: companyId, id: bookingId } });
  if (!b) return null;
  const lead = await em.getRepository(Lead).findOne({ where: { company_id: companyId, id: b.lead_id } });
  const userId = lead?.owner_user_id || b.reminder_owner_user_id;
  if (!userId) return null;
  let when = nextDayCallAt(now);
  if (reason === 'unconfirmed') {
    const visit = b.scheduled_for.getTime();
    if (visit <= when.getTime()) when = new Date(visit - 2 * 3600 * 1000);
    if (when.getTime() <= now.getTime()) return null;
  }
  return upsertReminder(em, companyId, Number(b.lead_id), userId, when, reason);
}

/**
 * The lead after its visit's result (the person's rule): a client who came is «تم الكشف»; one who did not come goes back
 * to «متابعة لاحقة», to be called again and booked anew. The visit itself keeps «لم يحضر» on the booking, which is what
 * the visit counts read. The status id goes too, so the badge is the company's own follow-up status.
 */
export function leadStatusAfterVisit(outcome: 'examined' | 'no_show'): { status: Lead['status']; status_id?: null } {
  return outcome === 'no_show' ? { status: 'follow_up', status_id: null } : { status: 'examined' };
}

/**
 * Everything that recording an attendance means: the booking's status, the lead's, the line on the booking's timeline
 * and the audit row in call_results. The audit row is kind 'manual' (nobody made a call by recording an attendance)
 * and on a correction it is rewritten rather than joined by a second one.
 */
export async function recordBookingAttendance(
  em: EntityManager,
  companyId: string,
  p: { bookingId: number; leadId: number; outcome: 'examined' | 'no_show'; byUserId: string; detail?: unknown },
) {
  await em.getRepository(Booking).update({ id: p.bookingId, company_id: companyId }, { status: p.outcome });
  await logBookingEvent(em, companyId, p.bookingId, p.outcome, p.detail ?? null, p.byUserId);
  await em.getRepository(Lead).update({ id: p.leadId, company_id: companyId }, leadStatusAfterVisit(p.outcome));
  await dropAutoReminders(em, companyId, p.leadId);
  if (p.outcome === 'no_show') await scheduleNextDayCall(em, companyId, p.bookingId, 'no_show');
  const results = em.getRepository(CallResult);
  const prior = await results
    .createQueryBuilder('r')
    .where("r.company_id = :companyId AND r.booking_id = :bookingId AND r.kind = 'manual' AND r.outcome IN ('examined', 'no_show')", { companyId, bookingId: p.bookingId })
    .orderBy('r.id', 'DESC')
    .getOne();
  if (prior) {
    await results.update({ id: prior.id, company_id: companyId }, { outcome: p.outcome, user_id: p.byUserId, booking_id: p.bookingId, created_at: new Date() });
  } else {
    await results.insert({ company_id: companyId, lead_id: p.leadId, user_id: p.byUserId, outcome: p.outcome, kind: 'manual', booking_id: p.bookingId });
  }
}

/** The exact inverse of recordBookingAttendance: the booking and its lead go back, the audit row is removed, the event stays. */
export async function clearBookingAttendance(em: EntityManager, companyId: string, p: { bookingId: number; leadId: number; byUserId: string }) {
  await em.getRepository(Booking).update({ id: p.bookingId, company_id: companyId }, { status: 'scheduled' });
  await dropAutoReminders(em, companyId, p.leadId, ['no_show']);
  await logBookingEvent(em, companyId, p.bookingId, 'attendance_cleared', null, p.byUserId);
  await em.getRepository(Lead).update({ id: p.leadId, company_id: companyId }, { status: 'booked' });
  await em
    .getRepository(CallResult)
    .createQueryBuilder()
    .delete()
    .where("company_id = :companyId AND booking_id = :bookingId AND kind = 'manual' AND outcome IN ('examined', 'no_show')", { companyId, bookingId: p.bookingId })
    .execute();
}

/** Renames the patient the booking is for; the client's own name means "no case name". */
export async function renameBookingCase(em: EntityManager, companyId: string, bookingId: number, caseName: string | null, byUserId: string) {
  const booking = await em.getRepository(Booking).findOneOrFail({ where: { company_id: companyId, id: bookingId } });
  const lead = await em.getRepository(Lead).findOneOrFail({ where: { company_id: companyId, id: booking.lead_id } });
  const next = caseName && caseName !== lead.name ? caseName : null;
  if ((booking.case_name || null) === next) return { caseName: next, changed: false };
  await em.getRepository(Booking).update({ id: bookingId, company_id: companyId }, { case_name: next });
  await logBookingEvent(em, companyId, bookingId, 'case_renamed', { from: booking.case_name || lead.name, to: next || lead.name }, byUserId);
  return { caseName: next, changed: true };
}

/**
 * «كشف قديم»: a visit that already happened, recorded after the fact (a client examined before the CRM, or on a day
 * nobody entered it). One booking, born examined, dated to the visit: `contacted_at`, `created_at` and both audit rows
 * (booked + examined, kind 'manual': no phone call is claimed) carry the visit time, so reports, the rep's numbers and
 * finance (which reads `scheduled_for`) count it on the day it happened, not today. Its timeline says it was backfilled.
 * The lead becomes «examined» unless it has a live booking of its own, which keeps its status.
 */
export async function recordPastVisit(
  em: EntityManager,
  companyId: string,
  p: {
    leadId: number;
    visitedAt: Date;
    visitedWall: string;
    serviceId: number | null;
    doctorId: number | null;
    caseName: string | null;
    notes: string | null;
    /** Who the visit is credited to (booked_by and reminder owner). */
    creditUserId: string;
    /** Who typed it in. */
    byUserId: string;
  },
) {
  const repo = em.getRepository(Booking);
  const saved = await repo.save(
    repo.create({
      company_id: companyId,
      lead_id: p.leadId,
      booked_by_user_id: p.creditUserId,
      service_id: p.serviceId,
      contacted_at: p.visitedAt,
      scheduled_for: p.visitedAt,
      reminder_owner_user_id: p.creditUserId,
      // the reminder call is long past: nobody should be asked to make it
      reminder_call_at: p.visitedAt,
      status: 'examined',
      notes: p.notes,
      case_name: p.caseName,
      created_at: p.visitedAt,
    }),
  );
  const bookingId = Number(saved.id);
  await logBookingEvent(em, companyId, bookingId, 'booked', { scheduledFor: p.visitedWall, backfilled: true }, p.byUserId);
  await logBookingEvent(em, companyId, bookingId, 'examined', { reportedBy: 'backfill', backfilled: true }, p.byUserId);
  await em.getRepository(CallResult).insert([
    { company_id: companyId, lead_id: p.leadId, user_id: p.creditUserId, outcome: 'booked', kind: 'manual', booking_id: bookingId, created_at: p.visitedAt },
    { company_id: companyId, lead_id: p.leadId, user_id: p.creditUserId, outcome: 'examined', kind: 'manual', booking_id: bookingId, created_at: p.visitedAt },
  ]);
  const live = await repo.findOne({ where: { company_id: companyId, lead_id: p.leadId, status: 'scheduled' } });
  const changes: Partial<Lead> = {};
  if (!live) changes.status = 'examined';
  if (p.doctorId !== null) changes.doctor_id = p.doctorId;
  if (p.serviceId !== null) changes.service_id = p.serviceId;
  if (Object.keys(changes).length) await em.getRepository(Lead).update({ id: p.leadId, company_id: companyId }, changes);
  if (!live) await dropAutoReminders(em, companyId, p.leadId);
  return bookingId;
}
