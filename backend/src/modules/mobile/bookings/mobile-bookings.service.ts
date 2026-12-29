import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { addDays, cairoDateTime, cairoDay, cairoDayRange } from '../../../common/clock/cairo-clock';
import {
  dropAutoReminders, logBookingEvent, recordBookingAttendance, recordPastVisit, renameBookingCase, scheduleNextDayCall,
} from '../../../domain/booking-lifecycle';
import { Lead } from '../../../domain/core/lead.entity';
import { Service } from '../../../domain/core/service.entity';
import { Booking } from '../../../domain/history/booking.entity';
import { CallResult } from '../../../domain/history/call-result.entity';
import { REMINDER_OUTCOMES } from '../../../domain/vocabulary';
import { MessageTemplate } from '../../message-templates/entities/message-template.entity';
import { EvidenceService } from '../evidence/evidence.service';
import { LIFECYCLE_STATUSES } from '../lifecycle/lifecycle';
import { loadCallPolicy } from '../lifecycle/call-policy';
import { RepTodoService } from '../claim/rep-todo.service';
import { stamp, wallTime } from '../leads/mobile-lead.wire';
import { str } from '../leads/mobile-lead-writes.service';
import { NO_BOOKING_BLANKS, buildContext, renderTemplate } from '../messages/templates';
import { companyTemplate } from '../messages/company-templates';
import { AttendanceDto, BookingDto, CaseNameDto, PastVisitDto, ReminderCallDto } from './dto/mobile-booking.dto';
import { isCampaignDoctor, leadDoctor } from '../../../domain/core/lead-doctor';
import { Campaign } from '../../../domain/core/campaign.entity';
import { PlanFollowupService } from '../../../features/plan-followup/plan-followup.service';
import { effectiveWorkHours } from '../../../domain/work-hours';

/** The reminder-call outcomes that only make sense if the client picked up. "No answer" is exactly what nobody answering reports. */
const REMINDER_OUTCOMES_NEEDING_A_CALL = ['reminder_confirmed', 'reminder_cancelled', 'reminder_rescheduled'];
/** Two "no answer" on one booking closer together than this are one ring tapped twice. */
const UNREACHED_RETRY_GAP_MS = 30 * 60 * 1000;
/** How far back a «كشف قديم» may go. */
const PAST_VISIT_MAX_AGE_MS = 3 * 366 * 24 * 3600 * 1000;
const DATETIME_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2})?/;

/** 'YYYY-MM-DDTHH:MM' / 'YYYY-MM-DD HH:MM(:SS)' as a Cairo wall time, or null. */
function parseWall(value: unknown): { wall: string; at: Date } | null {
  const raw = String(value ?? '').trim();
  // A stamp that names its zone ("…Z", "+02:00") is an instant, not a Cairo wall time: the app sent the contact time
  // that way, and reading it as wall time put it two hours early.
  if (/(z|[+-]\d{2}:?\d{2})$/i.test(raw) && /\d{2}:\d{2}/.test(raw)) {
    const instant = new Date(raw);
    if (Number.isNaN(instant.getTime())) return null;
    return { wall: wallTime(instant)!, at: instant };
  }
  const m = DATETIME_RE.exec(raw);
  if (!m) return null;
  const at = cairoDateTime(m[1], m[2]);
  return Number.isNaN(at.getTime()) ? null : { wall: `${m[1]} ${m[2]}`, at };
}

const isDuplicateKey = (e: any) => ['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK'].includes(e?.code ?? e?.driverError?.code);

/**
 * The rep's bookings: taking one (outcome, status and appointment in one transaction), the reminder calls and messages
 * that follow, the visit's attendance and the case name. Every query carries the verified company, and a booking is
 * only ever the rep's through the reminder owner or the lead's holder.
 */
@Injectable()
export class MobileBookingsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly evidence: EvidenceService,
    private readonly todo: RepTodoService,
    private readonly plan: PlanFollowupService,
  ) {}

  // ───────────────────────────── rendering ─────────────────────────────
  /** One message template rendered for one lead and one booking: the app opens the chat with one tap. */
  private async render(companyId: string, key: string, leadId: number, bookingId: number | null) {
    const lead = await this.dataSource
      .getRepository(Lead)
      .createQueryBuilder('l')
      .leftJoinAndSelect('l.campaign', 'c')
      .leftJoinAndSelect('c.doctor', 'd')
      .leftJoinAndSelect('l.doctor', 'ld')
      .leftJoinAndSelect('l.owner', 'm')
      .leftJoinAndSelect('m.user', 'owner')
      .where('l.company_id = :companyId AND l.id = :leadId', { companyId, leadId })
      .getOne();
    if (!lead) return null;
    const template = await companyTemplate(this.dataSource, companyId, key);
    if (!template) return null;
    let booking = null;
    if (bookingId) {
      const b = await this.dataSource
        .getRepository(Booking)
        .createQueryBuilder('b')
        .leftJoinAndSelect('b.service', 's')
        .leftJoinAndSelect('b.booked_by', 'bm')
        .leftJoinAndSelect('bm.user', 'bu')
        .where('b.company_id = :companyId AND b.id = :bookingId', { companyId, bookingId })
        .getOne();
      if (b) {
        booking = {
          scheduled_for: wallTime(b.scheduled_for),
          contacted_at: wallTime(b.contacted_at),
          notes: b.notes,
          case_name: b.case_name,
          service_name: b.service?.name ?? null,
          booked_by: b.booked_by?.user?.name ?? null,
        };
      }
    }
    const context = {
      ...buildContext({
        lead: { name: lead.name, phone: lead.phone, whatsapp_phone: lead.whatsapp_phone, rep_name: lead.owner?.user?.name ?? null, doctor_name: leadDoctor(lead)?.name ?? null, campaign_name: lead.campaign?.name ?? null },
        booking,
      }),
      ...(booking ? {} : NO_BOOKING_BLANKS),
    };
    return renderTemplate(template, context);
  }

  // ───────────────────────────── POST /mobile/bookings ─────────────────────────────
  async create(companyId: string, userId: string, dto: BookingDto) {
    if (!dto.leadId || !dto.scheduledFor) throw new BadRequestException('leadId and scheduledFor required');
    // Blank means the client is the patient; stored as null so every reader can tell "not given" from a name.
    const caseName = str(dto.caseName, 200) || null;
    const scheduled = parseWall(dto.scheduledFor);
    if (!scheduled) throw new BadRequestException('تاريخ الحجز لازم يكون بصيغة YYYY-MM-DD HH:MM');
    // Defaults to now: the usual case is booking during the call that secured it.
    const contacted = dto.contactedAt ? parseWall(dto.contactedAt) : null;
    if (dto.contactedAt && !contacted) throw new BadRequestException('تاريخ التواصل لازم يكون بصيغة YYYY-MM-DD HH:MM');

    const leadId = Number(dto.leadId);
    if (!Number.isInteger(leadId) || leadId <= 0) throw new NotFoundException('Lead not found for this user');
    const lead = await this.dataSource.getRepository(Lead).findOne({ where: { company_id: companyId, id: leadId, owner_user_id: userId } });
    if (!lead) throw new NotFoundException('Lead not found for this user');

    // A client who agrees to a time in the chat books as truly as one who says it on the phone; the booking's
    // call result is then 'manual', so a booking taken in writing adds no phone call to any "calls made" figure.
    const written = this.evidence.written(dto);
    if (written.error) throw new BadRequestException(written.error);
    const realCall = await this.evidence.hasRecentConnectedCall(companyId, userId, EvidenceService.phonesOf(lead));
    if (!realCall && !this.evidence.contactedRecently(lead) && !written.via && !(await this.evidence.isUnrestricted(companyId, userId))) {
      this.evidence.refuse();
    }
    const bookedOnWrittenContact = !realCall;

    // One live booking per lead (the database enforces it too): reschedule through the reminder call, or cancel first.
    const live = await this.dataSource.getRepository(Booking).findOne({ where: { company_id: companyId, lead_id: leadId, status: 'scheduled' } });
    if (live) {
      throw new BadRequestException({ message: `لدى الليد حجز قائم (${wallTime(live.scheduled_for)})؛ ألغِه أو أجّله من مكالمة التذكير أولًا`, bookingId: Number(live.id) });
    }

    // A several-doctor campaign leaves the doctor to this moment: the client picks the doctor (branch) and the lead keeps it.
    const doctorId = await this.bookingDoctor(companyId, lead, dto.doctorId);

    let serviceId: number | null = null;
    if (dto.serviceId) {
      const service = await this.dataSource.getRepository(Service).findOne({ where: { company_id: companyId, id: Number(dto.serviceId), active: true } });
      if (!service) throw new BadRequestException('الخدمة غير موجودة');
      serviceId = Number(service.id);
    }

    let bookingId = 0;
    try {
      await this.dataSource.transaction(async (em) => {
        const saved = await em.getRepository(Booking).save(
          em.getRepository(Booking).create({
            company_id: companyId,
            lead_id: leadId,
            booked_by_user_id: userId,
            service_id: serviceId,
            contacted_at: contacted?.at ?? new Date(),
            scheduled_for: scheduled.at,
            reminder_owner_user_id: userId,
            notes: str(dto.notes, 2000),
            case_name: caseName,
          }),
        );
        bookingId = Number(saved.id);
        await logBookingEvent(em, companyId, bookingId, 'booked', { scheduledFor: scheduled.wall }, userId);
        await em.getRepository(CallResult).insert({
          company_id: companyId, lead_id: leadId, user_id: userId, outcome: 'booked', kind: bookedOnWrittenContact ? 'manual' : 'lead', booking_id: bookingId,
        });
        if (written.via) await this.evidence.recordWrittenContact(em, companyId, leadId, written);
        await em.getRepository(Lead).update({ id: leadId, company_id: companyId }, doctorId === null ? { status: 'booked' } : { status: 'booked', doctor_id: doctorId });
        // A new appointment is what the no-show call was for.
        await dropAutoReminders(em, companyId, leadId);
      });
    } catch (e) {
      if (isDuplicateKey(e)) throw new BadRequestException('لدى الليد حجز قائم؛ ألغِه أو أجّله من مكالمة التذكير أولًا');
      throw e;
    }
    // Returned with the booking so the rep can copy it straight away.
    return { id: bookingId, leadId, scheduledFor: scheduled.wall, summary: await this.render(companyId, 'booking_summary', leadId, bookingId) };
  }

  // ───────────────────────────── POST /mobile/bookings/past-visit ─────────────────────────────
  /**
   * «كشف قديم»: the rep records a client who was already examined, on the day it happened. No call is asked for (the
   * visit is the proof, and it is long past); the lead must be the rep's (adding it with forBooking makes it so).
   */
  async pastVisit(companyId: string, userId: string, dto: PastVisitDto) {
    if (!dto.leadId || !dto.visitedAt) throw new BadRequestException('leadId and visitedAt required');
    const visited = parseWall(dto.visitedAt);
    if (!visited) throw new BadRequestException('تاريخ الكشف لازم يكون بصيغة YYYY-MM-DD HH:MM');
    if (visited.at.getTime() > Date.now()) throw new BadRequestException('تاريخ الكشف لازم يكون فات؛ للمواعيد الجاية سجّل حجز');
    if (visited.at.getTime() < Date.now() - PAST_VISIT_MAX_AGE_MS) throw new BadRequestException('تاريخ الكشف أقدم من 3 سنين');
    const leadId = Number(dto.leadId);
    if (!Number.isInteger(leadId) || leadId <= 0) throw new NotFoundException('Lead not found for this user');
    const lead = await this.dataSource.getRepository(Lead).findOne({ where: { company_id: companyId, id: leadId, owner_user_id: userId } });
    if (!lead) throw new NotFoundException('Lead not found for this user');
    const doctorId = await this.bookingDoctor(companyId, lead, dto.doctorId);
    let serviceId: number | null = null;
    if (dto.serviceId) {
      const service = await this.dataSource.getRepository(Service).findOne({ where: { company_id: companyId, id: Number(dto.serviceId) } });
      if (!service) throw new BadRequestException('الخدمة غير موجودة');
      serviceId = Number(service.id);
    }
    const caseName = str(dto.caseName, 200) || null;
    const bookingId = await this.dataSource.transaction((em) =>
      recordPastVisit(em, companyId, {
        leadId, visitedAt: visited.at, visitedWall: visited.wall, serviceId, doctorId,
        caseName: caseName && caseName !== lead.name ? caseName : null, notes: str(dto.notes, 2000),
        creditUserId: userId, byUserId: userId,
      }),
    );
    // «بدأ الخطة العلاجية» from the follow-ups list: the visit's case, started on the visit's own day. The visit stays
    // recorded if the plan cannot be (the feature is off, or the person already started it on another visit).
    let planStarted = false;
    let planError: string | null = null;
    if (dto.planStarted === true) {
      try {
        await this.plan.assertEnabled(companyId);
        await this.plan.finance.syncCases(companyId);
        const [c] = await this.dataSource.query('SELECT id FROM fin_cases WHERE company_id = ? AND booking_id = ? AND arrived = 1 LIMIT 1', [companyId, bookingId]);
        if (!c) throw new BadRequestException('لم تُنشأ حالة لهذا الكشف');
        await this.plan.setPlanStarted(companyId, Number(c.id), true, userId, { today: visited.wall.slice(0, 10) });
        planStarted = true;
      } catch (e: any) {
        const r = e?.getResponse?.();
        planError = (typeof r === 'object' && r?.message ? String(r.message) : e?.message) || 'تعذّر تسجيل بدء الخطة';
      }
    }
    return { id: bookingId, leadId, visitedAt: visited.wall, outcome: 'examined', ...(dto.planStarted === true ? { planStarted, planError } : {}) };
  }

  /** The doctors a lead may be booked with: its campaign's doctor list (or every active doctor for an all-doctors campaign). */
  async doctorsForLead(companyId: string, userId: string, leadId: number) {
    const lead = await this.dataSource.getRepository(Lead).findOne({ where: { company_id: companyId, id: leadId, owner_user_id: userId } });
    if (!lead) throw new NotFoundException('Lead not found for this user');
    const campaign = await this.dataSource.getRepository(Campaign).findOne({ where: { company_id: companyId, id: lead.campaign_id } });
    const rows: any[] = campaign?.doctor_id != null
      ? await this.dataSource.query('SELECT id, name, city FROM doctors WHERE company_id = ? AND id = ?', [companyId, campaign.doctor_id])
      : campaign?.all_doctors
        ? await this.dataSource.query('SELECT id, name, city FROM doctors WHERE company_id = ? AND active = 1 ORDER BY name', [companyId])
        : await this.dataSource.query(
            'SELECT d.id, d.name, d.city FROM campaign_doctors cd JOIN doctors d ON d.company_id = cd.company_id AND d.id = cd.doctor_id WHERE cd.company_id = ? AND cd.campaign_id = ? AND d.active = 1 ORDER BY d.name',
            [companyId, lead.campaign_id],
          );
    const moved = lead.doctor_id != null && !rows.some((d) => Number(d.id) === lead.doctor_id);
    // moved to a doctor outside the campaign («تغيير الطبيب»): booked with that doctor
    if (moved) rows.unshift(...(await this.dataSource.query('SELECT id, name, city FROM doctors WHERE company_id = ? AND id = ? AND active = 1', [companyId, lead.doctor_id])));
    return { needsDoctor: campaign?.doctor_id == null && lead.doctor_id == null, currentDoctorId: lead.doctor_id ?? campaign?.doctor_id ?? null, doctors: rows.map((d) => ({ id: Number(d.id), name: d.name, city: d.city ?? null })) };
  }

  // ───────────────────────────── GET /mobile/doctors/:id/booking-load ─────────────────────────────
  /**
   * How booked one doctor already is, for the app's day buttons and 15-minute time boxes: the working hours that apply
   * (the campaign's own when it has them, else the doctor's, else 09:00–23:00) and the doctor's bookings per Cairo day
   * and per 15-minute slot, between `from` and `to` (Cairo days, at most 92). A booking is the doctor's by its lead
   * (COALESCE(l.doctor_id, c.doctor_id)); cancelled ones do not count. Nothing here blocks a booking: it only informs.
   */
  async bookingLoad(companyId: string, doctorIdIn: number | null, q: { from?: string; to?: string; campaignId?: string; excludeLeadId?: string; doctorId?: string }, leadId?: number) {
    const DAY = /^\d{4}-\d{2}-\d{2}$/;
    const from = q.from && DAY.test(q.from) ? q.from : cairoDay();
    let to = q.to && DAY.test(q.to) ? q.to : addDays(from, 30);
    if (to < from) to = from;
    if (addDays(from, 92) < to) to = addDays(from, 92);
    // by lead: its doctor (the one chosen at booking, else its campaign's; ?doctorId= for a several-doctor campaign) and
    // its campaign's hours; its own booking is left out (moving it should not count against itself)
    let campaignId = Number(q.campaignId);
    let doctorId = doctorIdIn;
    if (leadId != null) {
      const [lead] = await this.dataSource.query(
        'SELECT l.id, l.campaign_id, COALESCE(l.doctor_id, c.doctor_id) AS doctor_id FROM leads l LEFT JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id WHERE l.company_id = ? AND l.id = ?',
        [companyId, leadId],
      );
      if (!lead) throw new NotFoundException('Lead not found');
      campaignId = Number(lead.campaign_id);
      const asked = Number(q.doctorId);
      doctorId = Number.isInteger(asked) && asked > 0 ? asked : lead.doctor_id == null ? null : Number(lead.doctor_id);
      q = { ...q, excludeLeadId: String(leadId) };
    }
    const [doctor] = doctorId == null ? [] : await this.dataSource.query('SELECT id, work_start, work_end FROM doctors WHERE company_id = ? AND id = ?', [companyId, doctorId]);
    if (doctorId != null && !doctor) throw new NotFoundException('Doctor not found');
    // the campaign's hours are its own doctors': a client moved to another doctor gets that doctor's
    const [campaign] = Number.isInteger(campaignId) && campaignId > 0 && (!doctor || (await isCampaignDoctor(this.dataSource, companyId, campaignId, Number(doctor.id))))
      ? await this.dataSource.query('SELECT work_start, work_end FROM campaigns WHERE company_id = ? AND id = ?', [companyId, campaignId])
      : [];
    const hours = effectiveWorkHours(doctor, campaign);
    const excludeLead = Number(q.excludeLeadId);
    const rows: { scheduled_for: Date }[] = !doctor ? [] : await this.dataSource.query(
      `SELECT b.scheduled_for FROM bookings b
         JOIN leads l ON l.company_id = b.company_id AND l.id = b.lead_id
         LEFT JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
        WHERE b.company_id = ? AND b.status <> 'cancelled' AND COALESCE(l.doctor_id, c.doctor_id) = ?
          AND b.scheduled_for >= ? AND b.scheduled_for < ?${Number.isInteger(excludeLead) && excludeLead > 0 ? ' AND b.lead_id <> ?' : ''}`,
      [companyId, doctorId, cairoDateTime(from, '00:00'), cairoDateTime(addDays(to, 1), '00:00'), ...(Number.isInteger(excludeLead) && excludeLead > 0 ? [excludeLead] : [])],
    );
    const days = new Map<string, number>();
    const slots = new Map<string, number>();
    for (const r of rows) {
      const wall = wallTime(r.scheduled_for); // 'YYYY-MM-DD HH:MM', Cairo
      if (!wall) continue;
      const date = wall.slice(0, 10);
      const h = wall.slice(11, 13);
      const m = Math.floor(Number(wall.slice(14, 16)) / 15) * 15;
      const key = `${date} ${h}:${String(m).padStart(2, '0')}`;
      days.set(date, (days.get(date) ?? 0) + 1);
      slots.set(key, (slots.get(key) ?? 0) + 1);
    }
    const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const slotsPerDay = Math.max(1, Math.ceil((toMin(hours.workEnd) - toMin(hours.workStart)) / 15));
    return {
      doctorId: doctor ? Number(doctor.id) : null, from, to,
      workStart: hours.workStart, workEnd: hours.workEnd, hoursSource: hours.source, slotMinutes: 15, slotsPerDay,
      days: [...days.entries()].sort().map(([date, count]) => ({ date, count })),
      slots: [...slots.entries()].sort().map(([k, count]) => ({ date: k.slice(0, 10), time: k.slice(11), count })),
    };
  }

  /** null when the campaign has its own doctor; otherwise the chosen doctor, checked against the campaign's list. */
  private async bookingDoctor(companyId: string, lead: Lead, raw: unknown): Promise<number | null> {
    const campaign = await this.dataSource.getRepository(Campaign).findOne({ where: { company_id: companyId, id: lead.campaign_id } });
    if (!campaign || campaign.doctor_id != null) return null;
    const id = raw === undefined || raw === null || raw === '' ? Number(lead.doctor_id ?? NaN) : Number(raw);
    if (!Number.isInteger(id) || id <= 0) throw new BadRequestException({ message: 'اختر الطبيب الذي سيتم الحجز عنده', code: 'DOCTOR_REQUIRED' });
    // the doctor the lead is already with may be outside the campaign («تغيير الطبيب»): only an active one is asked for
    const [ok] = campaign.all_doctors || id === lead.doctor_id
      ? await this.dataSource.query('SELECT id FROM doctors WHERE company_id = ? AND id = ? AND active = 1', [companyId, id])
      : await this.dataSource.query(
          'SELECT d.id FROM campaign_doctors cd JOIN doctors d ON d.company_id = cd.company_id AND d.id = cd.doctor_id WHERE cd.company_id = ? AND cd.campaign_id = ? AND d.id = ? AND d.active = 1',
          [companyId, campaign.id, id],
        );
    if (!ok) throw new BadRequestException({ message: 'هذا الطبيب ليس ضمن أطباء الحملة', code: 'DOCTOR_NOT_IN_CAMPAIGN' });
    return id;
  }

  // ───────────────────────────── GET /mobile/bookings/today ─────────────────────────────
  /** Today's reminder calls: derived from the bookings themselves, so a moved or cancelled one simply drops out. */
  async today(companyId: string, userId: string) {
    const { start, end } = cairoDayRange(cairoDay());
    const rows = await this.dataSource
      .getRepository(Booking)
      .createQueryBuilder('b')
      .innerJoinAndSelect('b.lead', 'l')
      .leftJoinAndSelect('l.campaign', 'c')
      .leftJoinAndSelect('c.doctor', 'd')
      .leftJoinAndSelect('l.doctor', 'ld')
      .leftJoinAndSelect('b.service', 's')
      .leftJoinAndSelect('b.booked_by', 'bm')
      .leftJoinAndSelect('bm.user', 'booker')
      .where("b.company_id = :companyId AND b.reminder_owner_user_id = :userId AND b.reminder_call_at IS NULL AND b.status = 'scheduled'", { companyId, userId })
      .andWhere('b.scheduled_for >= :start AND b.scheduled_for < :end', { start, end })
      .orderBy('b.scheduled_for', 'ASC')
      .addOrderBy('b.id', 'ASC')
      .getMany();

    const bookings = [];
    for (const b of rows) {
      bookings.push({
        id: Number(b.id),
        leadId: Number(b.lead_id),
        scheduledFor: wallTime(b.scheduled_for),
        notes: b.notes,
        caseName: b.case_name,
        leadName: b.lead.name,
        leadPhone: b.lead.phone,
        serviceName: b.service?.name ?? null,
        doctorName: leadDoctor(b.lead)?.name ?? null,
        bookedById: b.booked_by_user_id,
        bookedByName: b.booked_by?.user?.name ?? null,
        // Flagged so a rep handed someone else's reminders can tell which calls are not from their own book.
        isReassigned: b.booked_by_user_id !== userId,
        script: await this.render(companyId, 'reminder_call_script', Number(b.lead_id), Number(b.id)),
      });
    }
    return { bookings };
  }

  // ───────────────────────────── GET /mobile/my/worklist ─────────────────────────────
  /** Everything waiting on this rep in one number: today's reminder calls plus the leads past their follow-up window. */
  async worklist(companyId: string, userId: string) {
    const { start, end } = cairoDayRange(cairoDay());
    const reminders = await this.dataSource
      .getRepository(Booking)
      .createQueryBuilder('b')
      .where("b.company_id = :companyId AND b.reminder_owner_user_id = :userId AND b.reminder_call_at IS NULL AND b.status = 'scheduled'", { companyId, userId })
      .andWhere('b.scheduled_for >= :start AND b.scheduled_for < :end', { start, end })
      .getCount();
    // The dashboard's definition of overdue, written once: claimed before the start of the follow-up window, still in a lifecycle status.
    const overdueBefore = cairoDayRange(addDays(cairoDay(), -((await loadCallPolicy(this.dataSource, companyId)).windowDays - 1))).start;
    const overdue = await this.dataSource
      .getRepository(Lead)
      .createQueryBuilder('l')
      .where('l.company_id = :companyId AND l.owner_user_id = :userId AND l.status IN (:...statuses) AND l.claimed_at < :overdueBefore', {
        companyId, userId, statuses: LIFECYCLE_STATUSES, overdueBefore,
      })
      .getCount();
    return { reminders, overdue, total: reminders + overdue };
  }

  // ───────────────────────────── booking access ─────────────────────────────
  /** A booking that is the rep's: the reminder they hold, or one on a lead they hold. */
  private async ownBooking(companyId: string, userId: string, bookingId: number) {
    const b = await this.dataSource
      .getRepository(Booking)
      .createQueryBuilder('b')
      .innerJoinAndSelect('b.lead', 'l')
      .where('b.company_id = :companyId AND b.id = :bookingId', { companyId, bookingId })
      .getOne();
    if (!b || (b.reminder_owner_user_id !== userId && b.lead.owner_user_id !== userId)) throw new NotFoundException('هذا الحجز ليس في قائمتك');
    return b;
  }

  // ───────────────────────────── POST /mobile/bookings/:id/reminder-message ─────────────────────────────
  async reminderMessage(companyId: string, userId: string, bookingId: number) {
    const b = await this.ownBooking(companyId, userId, bookingId);
    if (b.status !== 'scheduled') throw new BadRequestException('الحجز غير قائم');
    let sentAt = b.reminder_message_at;
    if (!sentAt) {
      sentAt = new Date();
      await this.dataSource.transaction(async (em) => {
        await em.getRepository(Booking).update({ id: bookingId, company_id: companyId }, { reminder_message_at: sentAt });
        await logBookingEvent(em, companyId, bookingId, 'reminder_message', null, userId);
      });
    }
    const owed = (await this.todo.counts(companyId, userId, new Date())).messages;
    return { ok: true, id: bookingId, reminderMessageAt: stamp(sentAt), messagesOwed: owed };
  }

  // ───────────────────────────── POST /mobile/bookings/:id/reminder-call ─────────────────────────────
  async reminderCall(companyId: string, userId: string, bookingId: number, dto: ReminderCallDto) {
    const outcome = String(dto.outcome ?? '');
    if (!(REMINDER_OUTCOMES as readonly string[]).includes(outcome)) throw new BadRequestException('Invalid reminder outcome');

    const booking = await this.dataSource.getRepository(Booking).findOne({ where: { company_id: companyId, id: bookingId } });
    if (!booking) throw new NotFoundException('الحجز غير موجود');
    if (booking.reminder_owner_user_id !== userId) throw new ForbiddenException('لست مكلفًا بهذا التذكير');
    // The write below puts the booking back to 'scheduled' for every outcome but a cancel: it must not resurrect or reopen one.
    if (booking.status !== 'scheduled') throw new BadRequestException('الحجز غير قائم: أُلغي أو سُجّلت نتيجته');

    const lead = await this.dataSource.getRepository(Lead).findOneOrFail({ where: { company_id: companyId, id: booking.lead_id } });
    // A client who cancels over WhatsApp may say so on the record; the channel rides into the booking's timeline.
    const written = this.evidence.written(dto);
    if (written.error) throw new BadRequestException(written.error);
    const realCall = await this.evidence.hasRecentConnectedCall(companyId, userId, EvidenceService.phonesOf(lead));
    const guarded = REMINDER_OUTCOMES_NEEDING_A_CALL.includes(outcome);
    const contactedRecently = this.evidence.contactedRecently(lead);
    const withoutEvidence = guarded && !realCall && !contactedRecently && !written.via;
    if (withoutEvidence && !(await this.evidence.isUnrestricted(companyId, userId))) this.evidence.refuse();
    // What let it through decides what the row is: a chat or a stamp is not a reminder *call*.
    const onWrittenContact = !realCall && (Boolean(written.via) || (guarded && contactedRecently) || withoutEvidence);

    let next: { wall: string; at: Date } | null = null;
    if (outcome === 'reminder_rescheduled') {
      next = parseWall(dto.rescheduledTo);
      if (!next) throw new BadRequestException('حدد الموعد الجديد');
    }
    const nextStatus = outcome === 'reminder_cancelled' ? 'cancelled' : 'scheduled';

    const now = new Date();
    // One more unanswered ring, unless it is the same ring tapped twice.
    const lastNoAnswerMs = booking.reminder_outcome === 'reminder_no_answer' && booking.reminder_call_at ? booking.reminder_call_at.getTime() : null;
    const countsAsRing = outcome === 'reminder_no_answer' && !(lastNoAnswerMs && now.getTime() - lastNoAnswerMs < UNREACHED_RETRY_GAP_MS);
    // A moved appointment starts over: its reminder is a new call on a new day.
    const startsOver = outcome === 'reminder_rescheduled';

    await this.dataSource.transaction(async (em) => {
      await em.getRepository(Booking).update(
        { id: bookingId, company_id: companyId },
        {
          reminder_call_at: next ? null : now,
          reminder_outcome: outcome,
          status: nextStatus,
          scheduled_for: next ? next.at : booking.scheduled_for,
          reminder_no_answer_count: startsOver ? 0 : booking.reminder_no_answer_count + (countsAsRing ? 1 : 0),
          reminder_first_no_answer_at: startsOver ? null : countsAsRing ? booking.reminder_first_no_answer_at ?? now : booking.reminder_first_no_answer_at,
        },
      );
      const detail: Record<string, unknown> = {};
      if (next) {
        detail.from = wallTime(booking.scheduled_for);
        detail.to = next.wall;
      }
      if (written.via) {
        detail.contactedVia = written.via;
        detail.contactNote = written.note;
      }
      await logBookingEvent(em, companyId, bookingId, outcome, Object.keys(detail).length ? detail : null, userId);
      if (written.via) await this.evidence.recordWrittenContact(em, companyId, Number(booking.lead_id), written);

      await em.getRepository(CallResult).insert({
        company_id: companyId, lead_id: booking.lead_id, user_id: userId, outcome, kind: onWrittenContact ? 'manual' : 'reminder', booking_id: bookingId,
      });
      // A cancelled booking hands the lead back to whoever works the follow-up list, rather than guessing at a sentiment.
      if (outcome === 'reminder_cancelled') await em.getRepository(Lead).update({ id: booking.lead_id, company_id: companyId }, { status: 'follow_up' });
      // Unanswered: rung again the next morning (or before the visit). Confirmed, moved or cancelled: that call is no longer owed.
      if (outcome === 'reminder_no_answer') await scheduleNextDayCall(em, companyId, bookingId, 'unconfirmed');
      else await dropAutoReminders(em, companyId, Number(booking.lead_id), ['unconfirmed']);
    });
    return { ok: true, id: bookingId, outcome, scheduledFor: next ? next.wall : null, contactedVia: written.via || null };
  }

  // ───────────────────────────── POST /mobile/bookings/:id/attendance ─────────────────────────────
  /** The rep's own "تم الكشف" / "مجاش": attributable (reportedBy: rep) rather than refused, and never before the slot. */
  async attendance(companyId: string, userId: string, bookingId: number, dto: AttendanceDto) {
    if (typeof dto.attended !== 'boolean') throw new BadRequestException('attended لازم يكون true أو false');
    const booking = await this.dataSource.getRepository(Booking).findOne({ where: { company_id: companyId, id: bookingId } });
    if (!booking) throw new NotFoundException('الحجز غير موجود');
    // The rep carrying this booking, and nobody else, whether or not they made it.
    if (booking.reminder_owner_user_id !== userId) throw new ForbiddenException('لست مكلفًا بهذا الحجز');
    // Correcting a booking with a result is the dashboard's job (it rewrites an audit row).
    if (booking.status !== 'scheduled') throw new BadRequestException('الحجز غير قائم: أُلغي أو سُجّلت نتيجته');
    // «تم الكشف» may come early (people turn up before their time); «لم يحضر» waits for the time to pass.
    if (!dto.attended && booking.scheduled_for.getTime() > Date.now()) throw new BadRequestException('لم يحن موعد الكشف بعد؛ سجّل الغياب بعد الموعد');

    const outcome = dto.attended ? 'examined' : 'no_show';
    await this.dataSource.transaction((em: EntityManager) =>
      recordBookingAttendance(em, companyId, { bookingId, leadId: Number(booking.lead_id), outcome, byUserId: userId, detail: { reportedBy: 'rep' } }),
    );
    return { ok: true, id: bookingId, outcome };
  }

  // ───────────────────────────── PATCH /mobile/bookings/:id/case-name ─────────────────────────────
  async caseName(companyId: string, userId: string, bookingId: number, dto: CaseNameDto) {
    await this.ownBooking(companyId, userId, bookingId);
    const clean = str(dto.caseName, 200);
    if (!clean) throw new BadRequestException('أدخل اسم الحالة');
    const result = await this.dataSource.transaction((em) => renameBookingCase(em, companyId, bookingId, clean, userId));
    return { ok: true, id: bookingId, ...result };
  }
}

export { ConflictException };
