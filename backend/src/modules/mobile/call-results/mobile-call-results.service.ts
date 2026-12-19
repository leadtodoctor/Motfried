import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { cairoDayRange, cairoDay } from '../../../common/clock/cairo-clock';
import { phoneMatchSets } from '../../../common/phone/call-phone';
import { Lead } from '../../../domain/core/lead.entity';
import { upsertReminder } from '../../../domain/booking-lifecycle';
import { Booking } from '../../../domain/history/booking.entity';
import { CallLogEntry } from '../../../domain/history/call-log-entry.entity';
import { CallResult } from '../../../domain/history/call-result.entity';
import { Reminder } from '../../../domain/history/reminder.entity';
import { LEAD_OUTCOMES } from '../../../domain/vocabulary';
import { CALL_DIRECTIONS, MAX_CALL_DURATION_SECONDS } from '../call-log/mobile-call-log.service';
import { EvidenceService, REAL_CALL_EVIDENCE_WINDOW_MS } from '../evidence/evidence.service';
import { MobileLeadsService } from '../leads/mobile-leads.service';
import { stamp } from '../leads/mobile-lead.wire';
import { str } from '../leads/mobile-lead-writes.service';
import { CallResultDto, CreateReminderDto } from './dto/mobile-call-result.dto';
import { LeadStatusesService } from '../../../features/lead-statuses/lead-statuses.service';
import { loadWorkWindow, outsideHoursReason } from '../claim/work-window';
import { loadCallPolicy } from '../lifecycle/call-policy';
import { lockLead, unlockLead } from '../lifecycle/lead-lock';

const MAX_LEAD_NOTES = 2000;
export const NEEDS_NEW_CALL_CODE = 'NEEDS_NEW_CALL';
/** A phone whose log reached the server this recently is one whose calls we can count. */
const LIVE_CALL_LOG_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Without a live log, only a second tap this close to the first is refused. */
const DOUBLE_TAP_WINDOW_MS = 30 * 1000;
/** How long after writing an outcome the rep may change their mind about it (a wrong tap is a correction, not a second call). */
export const OUTCOME_CORRECTION_WINDOW_MS = 30 * 60 * 1000;
/** Outcomes that claim the client responded: never accepted on trust, always backed by a connected call or written contact. */
export const REQUIRES_REAL_CALL_OUTCOMES = ['very_interested', 'interested', 'not_interested', 'follow_up', 'won'];
const REP_RESULT_KINDS = ['lead', 'manual'];

/** A reminder time as a Date, or null when it is not a real date. A stamp without a zone is UTC (how the app stores it). */
export function parseRemindAt(value: unknown): Date | null {
  const raw = str(value, 40);
  if (!raw) return null;
  const zoned = /(z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const at = new Date(zoned ? raw : `${raw.replace(' ', 'T')}${/T\d{2}:\d{2}(:\d{2})?$/.test(raw.replace(' ', 'T')) ? 'Z' : ''}`);
  return Number.isNaN(at.getTime()) ? null : at;
}

/**
 * Recording what happened on a call, with the original's proof rules: an outcome that says the client answered needs
 * a connected call in the rep's synced log (or written contact with a reason), one outcome per call (a correction
 * inside half an hour replaces rather than adds), nothing while a booking stands or after an examined visit, and the
 * close ("unreachable") only after the whole chase. The outcome row, the status move and the promise are one fact,
 * written in one transaction.
 */
@Injectable()
export class MobileCallResultsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly reads: MobileLeadsService,
    private readonly evidence: EvidenceService,
    private readonly statuses: LeadStatusesService,
  ) {}

  /** The rep's own last outcome on the lead, if it is still young enough to correct. */
  private async correctableOutcome(companyId: string, userId: string, leadId: number, now: Date) {
    const last = await this.dataSource
      .getRepository(CallResult)
      .createQueryBuilder('r')
      .where("r.company_id = :companyId AND r.lead_id = :leadId AND r.user_id = :userId AND r.kind IN ('lead', 'manual')", { companyId, leadId, userId })
      .orderBy('r.id', 'DESC')
      .getOne();
    if (!last) return null;
    const age = now.getTime() - last.created_at.getTime();
    return age >= 0 && age < OUTCOME_CORRECTION_WINDOW_MS ? last : null;
  }

  /**
   * Why this outcome would be one more than the calls behind it, or null when it is fine. Judged on the Cairo day
   * from the phone's own log: today's 'lead' outcomes by this rep on this lead against today's calls to any of its
   * numbers, in either direction. A phone that has not synced for a day cannot be held to a log it is not sending:
   * there, only the plain double tap is refused.
   */
  private async outcomeWithoutNewCall(companyId: string, userId: string, lead: Lead, now: Date): Promise<string | null> {
    const { start, end } = cairoDayRange(cairoDay(now));
    const results = this.dataSource.getRepository(CallResult);
    const outcomesToday = await results
      .createQueryBuilder('r')
      .where("r.company_id = :companyId AND r.lead_id = :leadId AND r.user_id = :userId AND r.kind = 'lead' AND r.created_at >= :start AND r.created_at < :end", {
        companyId, leadId: lead.id, userId, start, end,
      })
      .getCount();
    if (outcomesToday === 0) return null;

    const log = this.dataSource.getRepository(CallLogEntry);
    const logLive = await log
      .createQueryBuilder('e')
      .where('e.company_id = :companyId AND e.user_id = :userId AND e.created_at >= :since', { companyId, userId, since: new Date(now.getTime() - LIVE_CALL_LOG_WINDOW_MS) })
      .getCount();
    if (logLive) {
      const { keys, tails } = phoneMatchSets(EvidenceService.phonesOf(lead));
      let callsToday = 0;
      if (keys.length || tails.length) {
        const clauses: string[] = [];
        if (keys.length) clauses.push('e.phone_number IN (:...keys)');
        if (tails.length) clauses.push('RIGHT(e.phone_number, 10) IN (:...tails)');
        callsToday = await log
          .createQueryBuilder('e')
          .where('e.company_id = :companyId AND e.user_id = :userId AND e.occurred_at >= :from AND e.occurred_at < :to', {
            companyId, userId, from: start.getTime(), to: end.getTime(),
          })
          .andWhere(`(${clauses.join(' OR ')})`, { keys, tails })
          .getCount();
      }
      if (outcomesToday >= callsToday) return `بلغ عدد النتائج التي سجّلتها اليوم لهذا الليد (${outcomesToday}) عدد مكالماتك له (${callsToday})؛ اتصل به مرة أخرى قبل تسجيل نتيجة جديدة`;
      return null;
    }

    const last = await results
      .createQueryBuilder('r')
      .where('r.company_id = :companyId AND r.lead_id = :leadId AND r.user_id = :userId', { companyId, leadId: lead.id, userId })
      .orderBy('r.id', 'DESC')
      .getOne();
    if (last && now.getTime() - last.created_at.getTime() < DOUBLE_TAP_WINDOW_MS) {
      return 'سجّلت نتيجة لهذا الليد قبل ثوانٍ؛ إن اتصلت مرة أخرى فانتظر لحظة ثم سجّل';
    }
    return null;
  }

  private async examinedLastVisit(companyId: string, leadId: number) {
    const last = await this.dataSource
      .getRepository(Booking)
      .createQueryBuilder('b')
      .where("b.company_id = :companyId AND b.lead_id = :leadId AND b.status <> 'cancelled'", { companyId, leadId })
      .orderBy('b.scheduled_for', 'DESC')
      .addOrderBy('b.id', 'DESC')
      .getOne();
    return !!last && last.status === 'examined';
  }

  // ───────────────────────────── POST /mobile/call-results ─────────────────────────────
  async record(companyId: string, userId: string, dto: CallResultDto) {
    // A result the app resends (its first try reached the server but the reply was lost) is answered from the stored row.
    const clientRequestId = typeof dto.clientRequestId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(dto.clientRequestId) ? dto.clientRequestId : null;
    if (clientRequestId) {
      const seen = await this.alreadyRecorded(companyId, userId, clientRequestId);
      if (seen) return seen;
    }
    // The company's own status names the outcome: its kind is what the system does with the lead. An app that still sends
    // a bare outcome gets the company's first status of that kind, so the results count it either way.
    let outcome = dto.outcome;
    let statusId: number | null = null;
    if (dto.statusId !== undefined && dto.statusId !== null && dto.statusId !== '') {
      const picked = await this.statuses.pick(companyId, dto.statusId);
      outcome = picked.kind;
      statusId = picked.id;
    } else if (outcome) {
      statusId = (await this.statuses.active(companyId)).find((s) => s.kind === outcome)?.id ?? null;
    }
    if (!dto.leadId || !outcome) throw new BadRequestException('leadId and outcome required');
    // The call screen saves the notes with the outcome: absent leaves them alone, an empty string clears them.
    const hasNotes = dto.notes !== undefined;
    const cleanNotes = hasNotes ? str(dto.notes, MAX_LEAD_NOTES) : null;
    if (!(LEAD_OUTCOMES as readonly string[]).includes(String(outcome))) throw new BadRequestException('Invalid outcome');
    const safeDirection = CALL_DIRECTIONS.includes(String(dto.direction)) ? String(dto.direction) : null;
    const safeDuration =
      dto.durationSeconds != null && Number.isFinite(Number(dto.durationSeconds)) && Number(dto.durationSeconds) >= 0
        ? Math.min(Math.floor(Number(dto.durationSeconds)), MAX_CALL_DURATION_SECONDS)
        : null;
    // A booking carries an appointment and payment terms only the booking form collects.
    if (outcome === 'booked') throw new BadRequestException('يُسجَّل الحجز من نموذج الحجز فقط');
    const resultKind = REP_RESULT_KINDS.includes(String(dto.kind)) ? (String(dto.kind) as 'lead' | 'manual') : 'lead';

    const leadId = Number(dto.leadId);
    if (!Number.isInteger(leadId) || leadId <= 0) throw new NotFoundException('Lead not found for this user');
    const lead = await this.reads.ownLead(companyId, userId, leadId);

    // A lead with an active booking is the reminder-call system's territory, not this endpoint's.
    const activeBooking = await this.dataSource.getRepository(Booking).count({ where: { company_id: companyId, lead_id: leadId, status: 'scheduled' } });
    if (activeBooking) throw new BadRequestException('لدى الليد حجز نشط؛ ألغِه أولًا أو استخدم مكالمة التذكير');
    // A client whose last visit was examined is chased from the after-visit card; these outcomes are not for them.
    if (await this.examinedLastVisit(companyId, leadId)) {
      throw new BadRequestException('تم الكشف على العميل؛ سجّل النتيجة من تبويب «تم الكشف» في المتابعات، أو احجز له موعدًا جديدًا');
    }

    const written = this.evidence.written(dto);
    if (written.error) throw new BadRequestException(written.error);
    const now = new Date();
    // Outside the company's working hours nobody calls or records results (an unrestricted account excepted). A result the
    // app kept while offline carries the time it was recorded, and is judged by that.
    if (!(await this.evidence.isUnrestricted(companyId, userId))) {
      const w = await loadWorkWindow(this.dataSource, companyId, now);
      const recordedAt = typeof dto.recordedAt === 'string' ? new Date(dto.recordedAt) : null;
      const late = outsideHoursReason(w.openHour, w.closeHour, now, recordedAt && !Number.isNaN(recordedAt.getTime()) ? recordedAt : null);
      if (late) throw new BadRequestException({ message: late, code: 'OUTSIDE_WORK_HOURS', window: { from: w.from, to: w.to } });
    }
    const realCall = await this.evidence.hasRecentConnectedCall(companyId, userId, EvidenceService.phonesOf(lead), now.getTime());
    const guarded = REQUIRES_REAL_CALL_OUTCOMES.includes(String(outcome));
    // An unrestricted account is not asked for the evidence; what it records without a call is written 'manual'.
    const free = await this.evidence.isUnrestricted(companyId, userId);
    const contactedRecently = this.evidence.contactedRecently(lead, now.getTime());
    const withoutEvidence = guarded && !realCall && !contactedRecently && !written.via;
    if (withoutEvidence && !free) this.evidence.refuse();
    // Which evidence let this through decides what the row is: a chat or a stamp means no phone call happened, so the
    // row is 'manual' and adds no call to any "calls made" figure.
    const onWrittenContact = !realCall && (Boolean(written.via) || (guarded && contactedRecently) || withoutEvidence);

    // One outcome per call; the same call corrected within half an hour is replaced rather than joined.
    let correcting: CallResult | null = null;
    if (!written.via && !onWrittenContact && resultKind === 'lead' && !free) {
      const twice = await this.outcomeWithoutNewCall(companyId, userId, lead, now);
      if (twice) {
        correcting = await this.correctableOutcome(companyId, userId, leadId, now);
        if (correcting && correcting.outcome === outcome) correcting = null;
        if (!correcting) {
          throw new BadRequestException({ message: `${twice}. وإن أخطأت في النتيجة فيمكنك تعديلها خلال نصف ساعة من تسجيلها`, code: NEEDS_NEW_CALL_CODE });
        }
      }
    }

    // "تعذّر الوصول" closes a lead for good, so it is held to the whole chase (the same words the app shows in place of the button).
    if (outcome === 'unreachable') {
      const [decorated] = await this.reads.decorate(companyId, [lead]);
      if (decorated.closeReason && !free) {
        throw new BadRequestException({ message: `لا يمكن إغلاق الليد بعد: ${decorated.closeReason}`, closeReason: decorated.closeReason });
      }
    }

    // A follow-up may carry the time it was promised for, written with the outcome: the two are one fact.
    let remindWhen: Date | null = null;
    if (dto.remindAt !== undefined && dto.remindAt !== null) {
      if (outcome !== 'follow_up') throw new BadRequestException('موعد التذكير متاح مع نتيجة «متابعة لاحقة» فقط');
      remindWhen = parseRemindAt(dto.remindAt);
      if (!remindWhen) throw new BadRequestException('يجب أن يكون موعد التذكير تاريخًا ووقتًا صحيحين');
    }

    let id = 0;
    let reminder: { id: number; updated: boolean; remindAt: string | null } | null = null;
    try {
      await this.dataSource.transaction(async (em) => {
        if (correcting) {
          await em.getRepository(CallResult).update({ id: correcting.id, company_id: companyId }, { outcome: String(outcome), status_id: statusId, ...(clientRequestId ? { client_request_id: clientRequestId } : {}) });
          // A promise made under the old answer is withdrawn unless the new one renews it below.
          if (correcting.outcome === 'follow_up' && outcome !== 'follow_up') {
            await em.getRepository(Reminder).delete({ company_id: companyId, lead_id: leadId, user_id: userId });
          }
          id = Number(correcting.id);
        } else {
          const inserted = await em.getRepository(CallResult).insert({
            company_id: companyId,
            lead_id: leadId,
            user_id: userId,
            outcome: String(outcome),
            status_id: statusId,
            kind: onWrittenContact ? 'manual' : resultKind,
            direction: onWrittenContact ? null : safeDirection,
            duration_seconds: onWrittenContact ? null : safeDuration,
            client_request_id: clientRequestId,
          });
          id = Number(inserted.identifiers[0].id);
        }
        if (written.via) await this.evidence.recordWrittenContact(em, companyId, leadId, written);
        await em.getRepository(Lead).update({ id: leadId, company_id: companyId }, { status: outcome as Lead['status'], status_id: statusId, ...(hasNotes ? { notes: cleanNotes } : {}) });
        if (remindWhen) {
          const saved = await upsertReminder(em, companyId, leadId, userId, remindWhen);
          reminder = { ...saved, remindAt: stamp(remindWhen) };
        }
      });
    } catch (e: any) {
      // the same submission arriving twice at once: the second meets the unique index and gets the first one's answer
      if (clientRequestId && e?.code === 'ER_DUP_ENTRY') {
        const seen = await this.alreadyRecorded(companyId, userId, clientRequestId);
        if (seen) return seen;
      }
      throw e;
    }

    // «لم يرد» on the very last call the policy allows closes the lead at once (no more calls), but it stays in the rep's
    // list for the WhatsApp message until they close it themselves (the person's rule; lead-lock.ts). A company whose
    // finished leads go back to the pool is left as it was.
    let locked = false;
    if (outcome === 'no_answer') {
      const policy = await loadCallPolicy(this.dataSource, companyId);
      if (policy.finalAction === 'unreachable') {
        const fresh = await this.reads.ownLead(companyId, userId, leadId);
        const [d] = await this.reads.decorate(companyId, [fresh]);
        if (d.nextAction && ['whatsapp', 'close'].includes(d.nextAction.action)) {
          const closedId = (await this.statuses.active(companyId)).find((s) => s.kind === 'unreachable')?.id ?? null;
          locked = await lockLead(this.dataSource, companyId, leadId, closedId, new Date());
          if (locked) await this.dataSource.getRepository(Reminder).delete({ company_id: companyId, lead_id: leadId });
        }
      }
    }

    return { id, leadId, outcome, statusId, reminder, contactedVia: written.via || null, corrected: correcting ? (correcting as CallResult).outcome : null, locked };
  }

  /** The stored answer to a submission the app already made (same client request id), or null. */
  private async alreadyRecorded(companyId: string, userId: string, clientRequestId: string) {
    const row = await this.dataSource.getRepository(CallResult).findOne({ where: { company_id: companyId, user_id: userId, client_request_id: clientRequestId } });
    if (!row) return null;
    return { id: Number(row.id), leadId: Number(row.lead_id), outcome: row.outcome, statusId: row.status_id, reminder: null, contactedVia: null, corrected: null, duplicate: true };
  }

  // ───────────────────────────── POST /mobile/reminders ─────────────────────────────
  /** A promise to call a lead back, held to the same evidence as the outcome it belongs to. */
  async createReminder(companyId: string, userId: string, dto: CreateReminderDto) {
    if (!dto.leadId || !dto.remindAt) throw new BadRequestException('leadId and remindAt required');
    const when = parseRemindAt(dto.remindAt);
    if (!when) throw new BadRequestException('يجب أن يكون موعد التذكير تاريخًا ووقتًا صحيحين');
    const leadId = Number(dto.leadId);
    if (!Number.isInteger(leadId) || leadId <= 0) throw new NotFoundException('Lead not found for this user');
    const lead = await this.reads.ownLead(companyId, userId, leadId);

    const written = this.evidence.written(dto);
    if (written.error) throw new BadRequestException(written.error);
    const realCall = await this.evidence.hasRecentConnectedCall(companyId, userId, EvidenceService.phonesOf(lead));
    if (!realCall && !this.evidence.contactedRecently(lead) && !written.via && !(await this.evidence.isUnrestricted(companyId, userId))) {
      this.evidence.refuse();
    }
    const saved = await this.dataSource.transaction(async (em) => {
      if (written.via) await this.evidence.recordWrittenContact(em, companyId, leadId, written);
      return upsertReminder(em, companyId, leadId, userId, when);
    });
    return { id: saved.id, leadId, remindAt: stamp(when), updated: saved.updated, contactedVia: written.via || null };
  }

  // ───────────────────────────── POST /mobile/leads/:id/close ─────────────────────────────
  /**
   * The rep closes a lead on purpose, from the lead or from the list: wrong number, asked not to be called, not
   * interested, or simply done. Unlike an outcome it claims no call, so it needs no call evidence, is not held to the
   * one-result-per-call rule or the chase, and its row is 'manual' (no call is counted). Not while a booking stands
   * or after an examined visit: those have their own cards. The lead's follow-ups go with it.
   */
  async close(companyId: string, userId: string, leadId: number, body: { reason?: unknown; notes?: unknown }) {
    if (!Number.isInteger(leadId) || leadId <= 0) throw new NotFoundException('Lead not found for this user');
    await this.reads.ownLead(companyId, userId, leadId);
    const activeBooking = await this.dataSource.getRepository(Booking).count({ where: { company_id: companyId, lead_id: leadId, status: 'scheduled' } });
    if (activeBooking) throw new BadRequestException('لدى الليد حجز نشط؛ ألغِه أولًا من بطاقة الحجز');
    if (await this.examinedLastVisit(companyId, leadId)) {
      throw new BadRequestException('تم الكشف على العميل؛ سجّل النتيجة من تبويب «تم الكشف» في المتابعات');
    }
    const outcome = body?.reason === 'not_interested' ? 'not_interested' : 'unreachable';
    const statusId = (await this.statuses.active(companyId)).find((s) => s.kind === outcome)?.id ?? null;
    const hasNotes = body?.notes !== undefined && body?.notes !== null;
    const cleanNotes = hasNotes ? str(body.notes, MAX_LEAD_NOTES) : null;
    let id = 0;
    await this.dataSource.transaction(async (em) => {
      const inserted = await em.getRepository(CallResult).insert({
        company_id: companyId,
        lead_id: leadId,
        user_id: userId,
        outcome,
        status_id: statusId,
        kind: 'manual',
        direction: null,
        duration_seconds: null,
        client_request_id: null,
      });
      id = Number(inserted.identifiers[0].id);
      await em.getRepository(Lead).update({ id: leadId, company_id: companyId }, { status: outcome as Lead['status'], status_id: statusId, ...(hasNotes ? { notes: cleanNotes } : {}) });
      await em.getRepository(Reminder).delete({ company_id: companyId, lead_id: leadId });
      await unlockLead(em, companyId, leadId);
    });
    return { ok: true, id, leadId, outcome, statusId };
  }

  // ───────────────────────────── DELETE /mobile/reminders/:id ─────────────────────────────
  /** Scoped by user in the DELETE itself; someone else's reminder reads as missing, never as forbidden. */
  async deleteReminder(companyId: string, userId: string, id: number) {
    const res = await this.dataSource.getRepository(Reminder).delete({ id, company_id: companyId, user_id: userId });
    if (!res.affected) throw new NotFoundException('التذكير غير موجود');
    return { ok: true };
  }
}

export { REAL_CALL_EVIDENCE_WINDOW_MS };
