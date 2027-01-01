import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { archiveLeads } from '../../../domain/core/lead-archive';
import { DataSource, EntityManager } from 'typeorm';
import { cairoDay, addDays, cairoDayRange } from '../../../common/clock/cairo-clock';
import { extractPhone, toCanonicalPhone } from '../../../common/phone/phone';
import { Campaign } from '../../../domain/core/campaign.entity';
import { DoctorMessage } from '../../../domain/core/doctor-message.entity';
import { Lead } from '../../../domain/core/lead.entity';
import { findLeadByPhoneKey, writeLeadPhones } from '../../../domain/core/lead-phones';
import { linkToArchived } from '../../../domain/core/lead-archived-link';
import { Booking } from '../../../domain/history/booking.entity';
import { BookingEvent } from '../../../domain/history/booking-event.entity';
import { CallLogEntry } from '../../../domain/history/call-log-entry.entity';
import { CallResult } from '../../../domain/history/call-result.entity';
import { LeadHandover } from '../../../domain/history/lead-handover.entity';
import { Reminder } from '../../../domain/history/reminder.entity';
import { MessageTemplate } from '../../message-templates/entities/message-template.entity';
import { UserStatus } from '../../users/entities/user.entity';
import { liveUser } from '../../../common/users/live-user';
import { makeVersion, repAddExisting } from '../../../features/leads/lead-returns';
import { MobileCallLogService } from '../call-log/mobile-call-log.service';
import { ContextBooking, NO_BOOKING_BLANKS, buildContext, fill, renderTemplate, toInternational } from '../messages/templates';
import { companyTemplate } from '../messages/company-templates';
import { ChangeDoctorDto, CreateMobileLeadDto, StartCallDto, TransferLeadDto, UpdateMobileLeadDto, WrittenContactDto } from './dto/mobile-lead-write.dto';
import { MobileLeadsService } from './mobile-leads.service';
import { LEAD_GONE_MESSAGE, TERMINAL_LEAD_STATUSES, stamp, wallTime } from './mobile-lead.wire';
import { isCampaignDoctor, leadDoctor } from '../../../domain/core/lead-doctor';
import { dropAutoReminders, logBookingEvent } from '../../../domain/booking-lifecycle';
import { CampaignMessage } from '../../../domain/core/campaign-extras.entity';
import { unlockLead } from '../lifecycle/lead-lock';

const MAX_LEAD_NOTES = 2000;
/** A booking whose visit came: it belongs to the doctor it was with. */
const VISITED = ['examined', 'no_show'];
export const MAX_CONTACT_NOTE = 300;
export const WRITTEN_CONTACT_CHANNELS = ['whatsapp'];

/** Trimmed text clipped to `max`, or null when there is nothing left (the legacy `str`). */
export function str(value: unknown, max: number): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

/** Where a lead added by hand goes. `doctorId`: one other than the campaign's own; null leaves it to the campaign. */
interface AddTarget { campaignId: number; serviceId: number | null; doctorId: number | null }

const isDuplicateKey = (e: any) => ['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK'].includes(e?.code ?? e?.driverError?.code);
const isPhoneTaken = (e: any) => e instanceof ConflictException && (e.getResponse() as any)?.code === 'PHONE_TAKEN';

/**
 * The rep's writes to their own leads, with the legacy rules and messages, on the unified lead model. As for the reads,
 * every query carries the verified company, and a lead id from the app only resolves to this rep's own leads (reopen is
 * the one exception, by design: it is how a rep takes back a lead they once worked). A number belongs to one lead per
 * company: lead_phones' unique key is what stops two simultaneous requests.
 */
@Injectable()
export class MobileLeadWritesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly reads: MobileLeadsService,
    private readonly callLog: MobileCallLogService,
  ) {}

  private async leadView(companyId: string, userId: string, leadId: number) {
    return (await this.reads.get(companyId, userId, leadId)).lead;
  }

  /** The company's lead (any owner) that already uses this canonical number, with its holder. */
  private async findByNumber(companyId: string, key: string, exceptId?: number) {
    const id = await findLeadByPhoneKey(this.dataSource.manager, companyId, key, exceptId);
    if (id === null) return null;
    return this.dataSource
      .getRepository(Lead)
      .createQueryBuilder('l')
      .leftJoinAndSelect('l.owner', 'm')
      .leftJoinAndSelect('m.user', 'owner')
      .where('l.company_id = :companyId AND l.id = :id', { companyId, id })
      .getOne();
  }

  private duplicateError(existing: Lead, userId: string, where = '') {
    const owner = existing.owner?.user;
    const mine = existing.owner_user_id === userId;
    const ownerActive = !!owner && [UserStatus.ACTIVE, UserStatus.PENDING].includes(owner.status);
    const message = mine
      ? `الرقم موجود لديك باسم "${existing.name}"`
      : owner && ownerActive
        ? `الرقم موجود كليد باسم "${existing.name}" مع ${owner.name}${where}`
        : `الرقم موجود كليد باسم "${existing.name}" دون مسؤول حاليًا؛ يمكنك استعادته من سجل الليدز`;
    return new ConflictException({ message, leadId: Number(existing.id), leadName: existing.name, mine, ownerName: owner ? owner.name : null });
  }

  // ───────────────────────────── create ─────────────────────────────
  async create(companyId: string, userId: string, dto: CreateMobileLeadDto) {
    const name = str(dto.name, 120);
    if (!name) throw new BadRequestException('أدخل اسم العميل');
    const phone = extractPhone(String(dto.phone || ''));
    if (!phone) throw new BadRequestException('رقم الهاتف غير صحيح: رقم مصري مثل 01xxxxxxxxx أو رقم دولي بمفتاح الدولة مثل +966…');
    const waRaw = String(dto.whatsappPhone || '').trim();
    const whatsapp = waRaw ? extractPhone(waRaw) : null;
    if (waRaw && !whatsapp) throw new BadRequestException('رقم الواتساب غير صحيح');

    let serviceId: number | null = null;
    if (dto.serviceId) {
      const [svc] = await this.dataSource.query('SELECT id FROM services WHERE company_id = ? AND id = ? AND active = 1', [companyId, Number(dto.serviceId)]);
      if (!svc) throw new BadRequestException('الخدمة غير موجودة');
      serviceId = Number(svc.id);
    }

    const existing = await this.findByNumber(companyId, phone);

    // Any campaign and any active doctor of the company, linked to this employee or not (the person's rule 2027-01-01). A
    // doctor alone means their latest campaign. With neither (an older app), it is the employee's only campaign, or their
    // linked doctor.
    let target: AddTarget | null = null;
    let legacyDoctorId: number | null = null;
    if (dto.campaignId || dto.doctorId) {
      target = await this.addTarget(companyId, userId, dto.campaignId, dto.doctorId);
    } else {
      const mine = await this.reads.myCampaigns(companyId, userId);
      if (mine.length > 1) throw new BadRequestException('اختر الحملة التي يتبعها العميل');
      if (mine.length) target = { campaignId: mine[0].id, serviceId: mine[0].serviceId, doctorId: null };
      else {
        const [linked] = await this.reads.linkedDoctors(companyId, userId);
        if (!linked) throw new BadRequestException('اختر الحملة التي يتبعها العميل؛ إن لم تظهر لك فحدّث التطبيق');
        legacyDoctorId = Number(linked.id);
      }
    }

    if (existing && target) return this.addExisting(companyId, userId, existing, { name, serviceId, notes: str(dto.notes, MAX_LEAD_NOTES), campaign: target, forBooking: !!dto.forBooking });
    if (existing && !dto.forBooking) throw this.duplicateError(existing, userId);
    if (existing) return this.takeForBooking(companyId, userId, existing, { name, serviceId });

    let leadId: number;
    try {
      leadId = await this.dataSource.transaction(async (em) => {
        const campaign = target ? { id: target.campaignId, service_id: target.serviceId } : await this.doctorCampaign(em, companyId, legacyDoctorId as number);
        const now = new Date();
        const saved = await em.getRepository(Lead).save(
          em.getRepository(Lead).create({
            company_id: companyId,
            name,
            phone,
            whatsapp_phone: whatsapp,
            notes: str(dto.notes, MAX_LEAD_NOTES),
            campaign_id: campaign.id,
            ...(target?.doctorId != null ? { doctor_id: target.doctorId } : {}),
            owner_user_id: userId,
            claimed_at: now,
            first_claimed_at: now,
            status: 'new',
            source: 'manual_rep',
            // added to be booked: the client is in front of the clinic or on the line with it, which is the contact
            ...(dto.forBooking
              ? { client_contact_at: now, client_contact_via: 'added_for_booking' }
              : // the client is on the line: their call is the contact
                dto.fromCall
                ? { client_contact_at: now, client_contact_via: 'called_in' }
                : {}),
            ...(serviceId != null ? { service_id: serviceId } : campaign.service_id != null ? { service_id: Number(campaign.service_id) } : {}),
          }),
        );
        await writeLeadPhones(em, companyId, Number(saved.id), { phone, whatsapp });
        await linkToArchived(em, companyId, [Number(saved.id)]);
        return Number(saved.id);
      });
    } catch (e) {
      // Two simultaneous requests for one number: the unique key lets exactly one through.
      if (isPhoneTaken(e) || isDuplicateKey(e)) {
        const winner = (await this.findByNumber(companyId, phone)) ?? (whatsapp ? await this.findByNumber(companyId, whatsapp) : null);
        if (winner) throw this.duplicateError(winner, userId);
      }
      throw e;
    }
    await this.callLog.attachCallsToLead(companyId, leadId); // calls made to this number before the lead existed
    return { ok: true, lead: await this.leadView(companyId, userId, leadId) };
  }

  /** The campaign, and the doctor when it is not the campaign's own, that a lead added by hand goes under. */
  private async addTarget(companyId: string, userId: string, campaignId?: number, doctorId?: number): Promise<AddTarget> {
    const { campaigns, doctors } = await this.reads.addTargets(companyId, userId);
    const picked = campaignId ? campaigns.find((c) => c.id === campaignId) : null;
    if (campaignId && !picked) throw new BadRequestException('الحملة غير موجودة أو متوقفة');
    if (picked && (!doctorId || doctorId === picked.doctorId)) return { campaignId: picked.id, serviceId: picked.serviceId, doctorId: null };
    if (!doctors.some((d) => d.id === doctorId)) throw new BadRequestException('الطبيب غير موجود أو متوقف');
    if (picked) return { campaignId: picked.id, serviceId: picked.serviceId, doctorId: doctorId as number };
    const campaign = await this.doctorCampaign(this.dataSource.manager, companyId, doctorId as number);
    return { campaignId: Number(campaign.id), serviceId: campaign.service_id == null ? null : Number(campaign.service_id), doctorId: null };
  }

  /** The doctor's latest campaign; one for leads entered by hand is made when they have none. */
  private async doctorCampaign(em: EntityManager, companyId: string, doctorId: number) {
    const campaigns = em.getRepository(Campaign);
    return (
      (await campaigns.findOne({ where: { company_id: companyId, doctor_id: doctorId }, order: { id: 'DESC' } })) ??
      (await campaigns.save(campaigns.create({ company_id: companyId, doctor_id: doctorId, name: 'إدخال يدوي' })))
    );
  }

  /**
   * A number the company already has, added by the rep into a campaign (repAddExisting: the version rules,
   * with the rep first in line). Another active rep's open lead in the same campaign and service is refused for a plain add, and stays with them beside the rep's new version for a booking; one the rep
   * holds already is refused with `mine` for a plain add (the app offers to open it) and taken as it is for a booking.
   */
  private async addExisting(
    companyId: string,
    userId: string,
    existing: Lead,
    o: { name: string; serviceId: number | null; notes: string | null; campaign: AddTarget; forBooking: boolean },
  ) {
    const owner = existing.owner?.user;
    const ownerActive = !!owner && [UserStatus.ACTIVE, UserStatus.PENDING].includes(owner.status);
    const r = await this.dataSource.transaction((em) =>
      repAddExisting(em, {
        companyId, userId, leadId: Number(existing.id), campaignId: o.campaign.campaignId, doctorId: o.campaign.doctorId, serviceId: o.serviceId,
        name: o.name, note: o.notes, ownerActive, forBooking: o.forBooking,
      }),
    );
    if (r.action === 'taken' || (r.action === 'mine' && !o.forBooking)) throw this.duplicateError(existing, userId, ' في الحملة نفسها');
    if (o.forBooking) {
      const now = new Date();
      await this.dataSource.getRepository(Lead).update({ company_id: companyId, id: r.leadId }, { client_contact_at: now, client_contact_via: 'added_for_booking', client_contact_note: null });
    }
    const message =
      r.action === 'version'
        ? `${o.name} مسجّل من قبل؛ أُضيف لك كتسجيل جديد له`
        : `${o.name} موجود في الحملة نفسها، وصار معك الآن`;
    return { ok: true, existed: true, version: r.action === 'version', message, lead: await this.leadView(companyId, userId, r.leadId) };
  }

  /**
   * A number the company already has, added again to be booked by an employee with no campaign, from an app that sends
   * none: no «already in the system» refusal. The lead comes to this employee (with the service given) ready for its booking, so nobody else calls it.
   * Only a lead with a live booking is refused: it is booked already.
   */
  private async takeForBooking(
    companyId: string,
    userId: string,
    existing: Lead,
    o: { name: string; serviceId: number | null },
  ) {
    const leadId = Number(existing.id);
    const live = await this.dataSource.getRepository(Booking).findOne({ where: { company_id: companyId, lead_id: leadId, status: 'scheduled' } });
    if (live) {
      throw new ConflictException({ message: `هذا العميل محجوز بالفعل (${wallTime(live.scheduled_for)})؛ يُدار الحجز من المتابعات`, leadId, booked: true });
    }
    const now = new Date();
    const fromUser = existing.owner_user_id && existing.owner_user_id !== userId ? existing.owner_user_id : null;
    await this.dataSource.transaction(async (em) => {
      await em.getRepository(Lead).update(
        { company_id: companyId, id: leadId },
        {
          owner_user_id: userId,
          claimed_at: now,
          first_claimed_at: existing.first_claimed_at ?? existing.claimed_at ?? now,
          client_contact_at: now,
          client_contact_via: 'added_for_booking',
          client_contact_note: null,
          // closed or finished: open again, so the booking can be taken
          ...(TERMINAL_LEAD_STATUSES.includes(existing.status) ? { status: 'follow_up' as Lead['status'] } : {}),
          ...(o.name && (existing.name || '').trim() !== o.name ? { name: o.name } : {}),
          ...(o.serviceId != null ? { service_id: o.serviceId } : {}),
        },
      );
      if (existing.owner_user_id !== userId) {
        await em.getRepository(LeadHandover).insert({ company_id: companyId, lead_id: leadId, from_user_id: fromUser, to_user_id: userId, reason: 'added_for_booking', attempts: 0, created_at: now });
      }
    });
    return { ok: true, existed: true, lead: await this.leadView(companyId, userId, leadId) };
  }

  // ───────────────────────────── update ─────────────────────────────
  async update(companyId: string, userId: string, leadId: number, dto: UpdateMobileLeadDto) {
    const lead = await this.reads.ownLead(companyId, userId, leadId);
    const updates: Partial<Lead> = {};
    const keys: { phone?: string | null; whatsapp?: string | null; alt?: string | null } = {};

    // The call number can be fixed only on a lead the rep added; a separate WhatsApp number can be added to any lead the rep
    // holds, because the number the client chats on is often not the one they answer calls on. Numbers are compared whole
    // (canonical form), never by a prefix: a WhatsApp number equal to the call number is simply "the same number" (stored empty).
    if (dto.phone !== undefined && lead.source !== 'manual_rep') {
      throw new BadRequestException('يمكن تعديل رقم الاتصال في الليدز التي أضفتها بنفسك فقط');
    }
    if (dto.phone !== undefined || dto.whatsappPhone !== undefined) {
      const nextPhone = dto.phone !== undefined ? toCanonicalPhone(String(dto.phone || '')) : toCanonicalPhone(lead.phone);
      if (!nextPhone) throw new BadRequestException('الرقم غير صحيح: رقم مصري من 11 خانة أو رقم دولي بمفتاح الدولة');
      const waRaw = dto.whatsappPhone !== undefined ? String(dto.whatsappPhone || '').trim() : null;
      let nextWhatsapp = waRaw === null ? lead.whatsapp_phone : waRaw ? toCanonicalPhone(waRaw) : null;
      if (waRaw && !nextWhatsapp) throw new BadRequestException('رقم الواتساب غير صحيح: رقم مصري من 11 خانة أو رقم دولي بمفتاح الدولة');
      if (nextWhatsapp && nextWhatsapp === nextPhone) nextWhatsapp = null; // the very same number: nothing separate to keep
      for (const candidate of [nextPhone, nextWhatsapp]) {
        if (candidate && (await findLeadByPhoneKey(this.dataSource.manager, companyId, candidate, Number(lead.id))) !== null) {
          throw new ConflictException('الرقم مسجّل لليد آخر');
        }
      }
      if (dto.phone !== undefined) {
        updates.phone = nextPhone;
        keys.phone = nextPhone;
      }
      updates.whatsapp_phone = nextWhatsapp;
      keys.whatsapp = nextWhatsapp;
      if (nextWhatsapp && lead.alt_phone === nextWhatsapp) {
        // the second number turned out to be the WhatsApp one: keep it once, as WhatsApp
        updates.alt_phone = null;
        keys.alt = null;
      }
    }
    if (dto.name !== undefined) {
      const clean = str(dto.name, 200);
      if (!clean) throw new BadRequestException('لا يمكن أن يكون اسم العميل فارغًا');
      updates.name = clean;
    }
    if (dto.altName !== undefined) updates.alt_name = str(dto.altName, 200);
    if (dto.altPhone !== undefined) {
      const raw = String(dto.altPhone || '').trim();
      const cleanAlt = raw ? extractPhone(raw) : null;
      if (raw && !cleanAlt) throw new BadRequestException('الرقم الثاني غير صحيح: رقم مصري من 11 خانة أو رقم دولي بمفتاح الدولة مثل +966…');
      const callPhone = updates.phone !== undefined ? updates.phone : toCanonicalPhone(lead.phone);
      const waPhone = updates.whatsapp_phone !== undefined ? updates.whatsapp_phone : lead.whatsapp_phone;
      if (cleanAlt && cleanAlt === callPhone) {
        throw new BadRequestException('هذا رقم العميل نفسه؛ يجب أن يكون الرقم الثاني مختلفًا');
      }
      const keptAlt = cleanAlt && cleanAlt === waPhone ? null : cleanAlt; // already kept as the WhatsApp number
      updates.alt_phone = keptAlt;
      keys.alt = keptAlt;
      if (keptAlt && keptAlt !== lead.alt_phone) {
        // A second number the client gave is the client reaching out: it counts as contact evidence.
        updates.client_contact_at = new Date();
        updates.client_contact_via = 'second_number';
        updates.client_contact_note = null;
      }
    }
    if (dto.notes !== undefined) {
      updates.notes = str(dto.notes, MAX_LEAD_NOTES);
      if ((updates.notes ?? '') !== (lead.notes ?? '')) updates.notes_at = new Date(); // a note is a follow-up
    }
    if (Object.keys(updates).length === 0) throw new BadRequestException('لا يوجد ما يُحدَّث');

    try {
      await this.dataSource.transaction(async (em) => {
        if (Object.keys(keys).length) await writeLeadPhones(em, companyId, Number(lead.id), keys);
        await em.getRepository(Lead).update({ id: lead.id, company_id: companyId }, updates);
      });
    } catch (e) {
      if (isPhoneTaken(e) || isDuplicateKey(e)) throw new ConflictException('الرقم مسجّل لليد آخر');
      throw e;
    }
    if (keys.phone !== undefined || keys.whatsapp !== undefined || keys.alt !== undefined) {
      await this.callLog.attachCallsToLead(companyId, Number(lead.id)); // a number the lead has just learned may already have been called
    }
    return { ok: true, lead: await this.leadView(companyId, userId, leadId) };
  }

  // ───────────────────────────── delete ─────────────────────────────
  async remove(companyId: string, userId: string, leadId: number) {
    const lead = await this.reads.ownLead(companyId, userId, leadId);
    if (lead.source !== 'manual_rep') throw new BadRequestException('يمكن حذف الليدز التي أضفتها بنفسك فقط');
    if (await this.dataSource.getRepository(Booking).count({ where: { company_id: companyId, lead_id: Number(lead.id) } })) {
      throw new BadRequestException('لدى الليد حجز فلا يمكن حذفه');
    }
    // Never removed from the database: it moves to the archived leads with its calls and results, out of the rep's list.
    await this.dataSource.transaction((em) => archiveLeads(em, companyId, [Number(lead.id)], userId));
    return { ok: true, id: leadId };
  }

  // ───────────────────────────── reopen ─────────────────────────────
  async reopen(companyId: string, userId: string, leadId: number) {
    const lead = await this.dataSource
      .getRepository(Lead)
      .createQueryBuilder('l')
      .leftJoinAndSelect('l.owner', 'm')
      .leftJoinAndSelect('m.user', 'owner')
      .where('l.company_id = :companyId AND l.id = :leadId', { companyId, leadId })
      .getOne();
    if (!lead) throw new NotFoundException('الليد غير موجود');

    const mine = lead.owner_user_id === userId;
    const touched = await this.dataSource.getRepository(CallResult).count({ where: { company_id: companyId, lead_id: leadId, user_id: userId } });
    if (!mine && !touched) throw new ForbiddenException('هذا الليد ليس في سجلك');
    const owner = lead.owner?.user;
    const ownerActive = !!owner && [UserStatus.ACTIVE, UserStatus.PENDING].includes(owner.status);
    if (!mine && owner && ownerActive) {
      throw new ConflictException({ message: `الليد مع ${owner.name} حاليًا؛ اطلب من المسؤول نقله إليك`, ownerName: owner.name });
    }

    const now = new Date();
    const reopened = TERMINAL_LEAD_STATUSES.includes(lead.status);
    await this.dataSource.transaction(async (em) => {
      await em.getRepository(Lead).update(
        { id: lead.id, company_id: companyId },
        {
          owner_user_id: userId,
          // A lead the rep already holds keeps its claim: the client calling back is not a new pull, so the results the
          // rep already recorded on it still count and it never turns into «لم تتصل بهم». Taken from the pool or a
          // colleague, it is a new hand-over and starts a new claim.
          claimed_at: mine && lead.claimed_at ? lead.claimed_at : now,
          first_claimed_at: lead.first_claimed_at ?? lead.claimed_at ?? now,
          client_contact_at: now,
          client_contact_via: 'callback',
          client_contact_note: null,
          whatsapp_sent_at: null,
          // The status is never touched (the person's rule): bringing a lead back, or opening it from the history, is not
          // a «متابعة لاحقة». Only the rep's own choice, or a visit that passed and was marked no-show, makes it one.
        },
      );
      await unlockLead(em, companyId, leadId);
      // On the timeline as its own event ('reopened'), not as a call the rep made and not as a follow-up result.
      await em.getRepository(CallResult).insert({ company_id: companyId, lead_id: leadId, user_id: userId, outcome: 'reopened', kind: 'manual' });
    });
    return { ok: true, reopened, previousStatus: lead.status, lead: await this.leadView(companyId, userId, leadId) };
  }

  // ───────────────────────────── written contact / WhatsApp ─────────────────────────────
  async writtenContact(companyId: string, userId: string, leadId: number, dto: WrittenContactDto) {
    const lead = await this.reads.ownLead(companyId, userId, leadId);
    const raw = dto.contactedVia;
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      throw new BadRequestException({ message: 'اختار وسيلة التواصل', contactedViaOptions: WRITTEN_CONTACT_CHANNELS });
    }
    const via = String(raw).trim().toLowerCase();
    if (!WRITTEN_CONTACT_CHANNELS.includes(via)) {
      throw new BadRequestException(`وسيلة تواصل غير مدعومة؛ المتاح: ${WRITTEN_CONTACT_CHANNELS.join('، ')}`);
    }
    const note = str(dto.contactNote, MAX_CONTACT_NOTE);
    if (!note) throw new BadRequestException('اكتب ملخصًا قصيرًا لما قاله العميل');

    await this.dataSource.getRepository(Lead).update({ id: lead.id, company_id: companyId }, { client_contact_at: new Date(), client_contact_via: via, client_contact_note: note });
    return { ok: true, lead: await this.leadView(companyId, userId, leadId) };
  }

  /**
   * «اتصل» tapped on one of the rep's leads. The call is written at once (call_attempts), so «محاولة n من m» moves before
   * the phone even rings, for this rep and, through the live channel, everybody else. It is never refused for the number
   * of calls already made (the person's rule, 2026-12-12): the attempts the policy asks for are a target, not a cap.
   */
  async startCall(companyId: string, userId: string, leadId: number, dto: StartCallDto = {}) {
    await this.dataSource.transaction(async (em) => {
      const held: any[] = await em.query('SELECT id FROM leads WHERE company_id = ? AND id = ? AND owner_user_id = ? FOR UPDATE', [companyId, leadId, userId]);
      if (!held.length) throw new NotFoundException(LEAD_GONE_MESSAGE);
      // A call is never refused for its count (the person's rule, 2026-12-12): once the attempts the policy asks for are
      // made, the rep may still ring the lead as often as they like; the call is written all the same, so it is counted.
      const phone = String(dto.phone ?? '').replace(/[^\d+]/g, '').slice(0, 30) || null;
      try {
        await em.query('INSERT INTO call_attempts (company_id, lead_id, user_id, phone_number, started_at) VALUES (?,?,?,?,?)', [companyId, leadId, userId, phone, new Date()]);
      } catch (e: any) {
        // before the migration has run the call still goes ahead; the phone's log counts it later
        if (!(e?.code === 'ER_NO_SUCH_TABLE' || e?.errno === 1146)) throw e;
      }
    });
    return { ok: true, lead: await this.leadView(companyId, userId, leadId) };
  }

  /**
   * «إرجاع للنظام» is gone (the person's rule, 2026-12-12): the rep no longer hands a silent lead back. Every lead still
   * being chased goes back to the pool on its own when the working hours end (PoolReturnService.workEnd). Kept so an
   * older app that still shows the button is told why nothing happened.
   */
  async returnToPool(_companyId: string, _userId: string, _leadId: number): Promise<never> {
    throw new ConflictException({ message: 'الليد بيرجع للنظام لوحده بعد انتهاء موعد العمل؛ حدّث التطبيق', code: 'CANNOT_RETURN' });
  }

  // ───────────────────────────── transfer («نقل») ─────────────────────────────
  /** The call center colleagues (active, same company, not the rep) a lead can be handed to, by name. */
  private async colleagues(em: Pick<EntityManager, 'query'>, companyId: string, userId: string): Promise<{ id: string; name: string }[]> {
    const rows: any[] = await em.query(
      `SELECT u.id, u.name FROM company_memberships cm JOIN users u ON u.id = cm.user_id
        WHERE cm.company_id = ? AND cm.role = 'sales' AND cm.status = 'active' AND ${liveUser('u')} AND u.id <> ?
        ORDER BY u.name`,
      [companyId, userId],
    );
    return rows.map((r) => ({ id: String(r.id), name: r.name }));
  }

  async transferTargets(companyId: string, userId: string, leadId: number) {
    await this.reads.ownLead(companyId, userId, leadId);
    return { reps: await this.colleagues(this.dataSource, companyId, userId) };
  }

  /**
   * «نقل» (the person's rule 2026-12-28): the rep holding a lead hands it to a call center colleague of the same
   * company. As when the admin moves a rep's work (DistributionService.redistribute): the receiver's clock starts now
   * while first_claimed_at keeps the first pull, and a scheduled booking's reminder call and the promised calls go with it.
   */
  async transfer(companyId: string, userId: string, leadId: number, dto: TransferLeadDto) {
    const toId = String(dto.toUserId ?? '').trim();
    if (!toId) throw new BadRequestException('اختر الزميل الذي تنقل إليه الليد');
    if (toId === userId) throw new BadRequestException('الليد معك بالفعل');
    return this.dataSource.transaction(async (em) => {
      const held: any[] = await em.query('SELECT id FROM leads WHERE company_id = ? AND id = ? AND owner_user_id = ? FOR UPDATE', [companyId, leadId, userId]);
      if (!held.length) throw new NotFoundException(LEAD_GONE_MESSAGE);
      const to = (await this.colleagues(em, companyId, userId)).find((c) => c.id === toId);
      if (!to) throw new BadRequestException('هذا الزميل ليس من الكول سنتر في شركتك أو أُوقف حسابه');
      const now = new Date();
      await em.query('UPDATE leads SET first_claimed_at = COALESCE(first_claimed_at, claimed_at, ?), claimed_at = ?, owner_user_id = ? WHERE company_id = ? AND id = ?', [now, now, to.id, companyId, leadId]);
      await em.query('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts) VALUES (?,?,?,?,?,0)', [companyId, leadId, userId, to.id, 'rep_transfer']);
      await em.query("UPDATE bookings SET reminder_owner_user_id = ? WHERE company_id = ? AND lead_id = ? AND status = 'scheduled' AND reminder_call_at IS NULL", [to.id, companyId, leadId]);
      // the promised call goes with it; one the receiver already had on this lead is kept as theirs
      await em.query('UPDATE IGNORE reminders SET user_id = ? WHERE company_id = ? AND lead_id = ? AND user_id = ?', [to.id, companyId, leadId, userId]);
      await em.query('DELETE FROM reminders WHERE company_id = ? AND lead_id = ? AND user_id = ?', [companyId, leadId, userId]);
      return { ok: true, toUserId: to.id, toName: to.name };
    });
  }

  // ───────────────────────────── another doctor («تغيير الطبيب») ─────────────────────────────
  async doctorTargets(companyId: string, userId: string, leadId: number) {
    const lead = await this.reads.ownLead(companyId, userId, leadId);
    const current = leadDoctor(lead);
    const rows: any[] = await this.dataSource.query('SELECT id, name, city FROM doctors WHERE company_id = ? AND active = 1 ORDER BY name', [companyId]);
    const bookings = await this.dataSource.getRepository(Booking).find({ where: { company_id: companyId, lead_id: leadId } });
    const live = bookings.find((b) => b.status === 'scheduled');
    return {
      currentDoctorId: current ? Number(current.id) : null,
      currentDoctorName: current?.name ?? null,
      // told before the rep confirms: the appointment that will be cancelled, and that the earlier visit stays where it is
      activeBookingAt: live ? wallTime(live.scheduled_for) : null,
      visited: bookings.some((b) => VISITED.includes(b.status)),
      doctors: rows.filter((d) => Number(d.id) !== Number(current?.id)).map((d) => ({ id: Number(d.id), name: d.name, city: d.city ?? null })),
    };
  }

  /**
   * «تغيير الطبيب» (the person's ask 2026-12-29): the client registered for one doctor and wants another (nearer, say).
   * The lead becomes the new doctor's everywhere (COALESCE(l.doctor_id, c.doctor_id)) and stays the rep's, in the campaign
   * its ad came from. An appointment with the earlier doctor is cancelled: its time was that doctor's.
   *
   * A booking's doctor is its lead's, so a client who already had a visit (examined or no-show) is not moved, which would
   * take that visit to the new doctor's numbers: they become the next version, under the new doctor, and the earlier lead
   * stays with its visit.
   */
  async changeDoctor(companyId: string, userId: string, leadId: number, dto: ChangeDoctorDto) {
    const done = await this.dataSource.transaction(async (em) => {
      const [lead]: any[] = await em.query(
        `SELECT l.id, l.status, l.status_id AS statusId, l.campaign_id AS campaignId, l.service_id AS serviceId, l.notes, c.doctor_id AS campaignDoctor, d.id AS doctorId, d.name AS doctorName
           FROM leads l JOIN campaigns c ON c.company_id = l.company_id AND c.id = l.campaign_id
           LEFT JOIN doctors d ON d.company_id = l.company_id AND d.id = COALESCE(l.doctor_id, c.doctor_id)
          WHERE l.company_id = ? AND l.id = ? AND l.owner_user_id = ? AND l.status <> 'archived' FOR UPDATE OF l`,
        [companyId, leadId, userId],
      );
      if (!lead) throw new NotFoundException(LEAD_GONE_MESSAGE);
      const [to]: any[] = await em.query('SELECT id, name FROM doctors WHERE company_id = ? AND id = ? AND active = 1', [companyId, dto.doctorId]);
      if (!to) throw new BadRequestException('الطبيب غير موجود أو متوقف');
      const toId = Number(to.id);
      const fromId = lead.doctorId == null ? null : Number(lead.doctorId);
      if (toId === fromId) throw new BadRequestException(`العميل مسجّل مع ${to.name} بالفعل`);

      const bookings = await em.getRepository(Booking).find({ where: { company_id: companyId, lead_id: leadId }, order: { scheduled_for: 'DESC' } });
      const live = bookings.find((b) => b.status === 'scheduled');
      const lastVisit = bookings.find((b) => VISITED.includes(b.status));
      if (lastVisit) {
        const [moved]: any[] = await em.query('SELECT to_name AS name FROM lead_doctor_changes WHERE company_id = ? AND lead_id = ? AND new_lead_id IS NOT NULL LIMIT 1', [companyId, leadId]);
        if (moved) throw new ConflictException(`سبق تحويل العميل من هذا التسجيل إلى ${moved.name}؛ افتح تسجيله الجديد`);
      }
      if (live) {
        await em.getRepository(Booking).update({ id: live.id, company_id: companyId }, { status: 'cancelled' });
        await logBookingEvent(em, companyId, Number(live.id), 'cancelled', { reason: 'doctor_changed', from: lead.doctorName, to: to.name }, userId);
        await dropAutoReminders(em, companyId, leadId, ['unconfirmed']);
      }

      let newLeadId: number | null = null;
      if (lastVisit) {
        newLeadId = await this.versionForDoctor(em, companyId, userId, lead, { id: toId, name: to.name });
        if (!TERMINAL_LEAD_STATUSES.includes(lead.status)) {
          await em.getRepository(Lead).update({ id: leadId, company_id: companyId }, { status: lastVisit.status as Lead['status'], status_id: null });
        }
      } else {
        await em.getRepository(Lead).update(
          { id: leadId, company_id: companyId },
          // back with the campaign's own doctor: nothing to keep on the lead
          { doctor_id: Number(lead.campaignDoctor) === toId ? null : toId, ...(live ? { status: 'follow_up' as Lead['status'], status_id: null } : {}) },
        );
      }
      await em.query(
        'INSERT INTO lead_doctor_changes (company_id, lead_id, new_lead_id, from_doctor_id, from_name, to_doctor_id, to_name, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
        [companyId, leadId, newLeadId, fromId, lead.doctorName ?? null, toId, to.name, userId, new Date()],
      );
      return { leadId: newLeadId ?? leadId, version: newLeadId !== null, bookingCancelled: !!live, doctorName: to.name as string };
    });
    return { ok: true, ...done, lead: await this.leadView(companyId, userId, done.leadId) };
  }

  /** The client's next version under another doctor, the rep's, still being followed up, with the notes, contact and promised calls of the earlier one. */
  private async versionForDoctor(em: EntityManager, companyId: string, userId: string, lead: any, to: { id: number; name: string }): Promise<number> {
    const now = new Date();
    const leadId = Number(lead.id);
    const campaignId = Number(lead.campaignId);
    const newLeadId = await makeVersion(em, {
      companyId, fromLeadId: leadId, campaignId, doctorId: to.id, serviceId: lead.serviceId == null ? null : Number(lead.serviceId), source: 'manual_rep',
      registeredAt: now, note: [`حُوّل العميل${lead.doctorName ? ` من ${lead.doctorName}` : ''} إلى ${to.name}`, lead.notes].filter(Boolean).join('\n'), ownerUserId: userId,
    });
    const open = ['interested', 'very_interested', 'follow_up'].includes(lead.status);
    await em.query(
      `UPDATE leads n JOIN leads o ON o.company_id = n.company_id AND o.id = ?
          SET n.status = ?, n.status_id = ?, n.alt_name = o.alt_name, n.client_contact_at = o.client_contact_at, n.client_contact_via = o.client_contact_via, n.client_contact_note = o.client_contact_note
        WHERE n.company_id = ? AND n.id = ?`,
      [leadId, open ? lead.status : 'follow_up', open ? lead.statusId : null, companyId, newLeadId],
    );
    await em.query(
      `INSERT INTO lead_returns (company_id, lead_id, campaign_id, doctor_id, source, action, prev_campaign_id, prev_doctor_id, prev_status, registered_at, new_lead_id)
       VALUES (?,?,?,?,'rep','version',?,?,?,?,?)`,
      [companyId, leadId, campaignId, to.id, campaignId, lead.doctorId ?? null, lead.status, now, newLeadId],
    );
    await dropAutoReminders(em, companyId, leadId);
    await em.query('UPDATE reminders SET lead_id = ? WHERE company_id = ? AND lead_id = ?', [newLeadId, companyId, leadId]);
    return newLeadId;
  }

  async whatsappSent(companyId: string, userId: string, leadId: number) {
    const lead = await this.reads.ownLead(companyId, userId, leadId);
    const now = new Date();
    await this.dataSource.transaction(async (em) => {
      // One atomic statement, so simultaneous taps are all counted.
      await em
        .getRepository(Lead)
        .createQueryBuilder()
        .update()
        .set({ whatsapp_sent_at: now, whatsapp_count: () => 'whatsapp_count + 1' } as any)
        .where('id = :id AND company_id = :companyId', { id: lead.id, companyId })
        .execute();
      // A message to a client whose visit is today or tomorrow is the reminder message: the booking says so, so the
      // dashboard's 📨 and the clinic's story agree with the gate.
      const today = cairoDay(now);
      const due = await em
        .getRepository(Booking)
        .createQueryBuilder('b')
        .where("b.company_id = :companyId AND b.lead_id = :id AND b.status = 'scheduled' AND b.reminder_message_at IS NULL", { companyId, id: lead.id })
        .andWhere('b.scheduled_for >= :from AND b.scheduled_for < :to', { from: cairoDayRange(today).start, to: cairoDayRange(addDays(today, 1)).end })
        .getMany();
      for (const b of due) {
        await em.getRepository(Booking).update({ id: b.id, company_id: companyId }, { reminder_message_at: now });
        await em.getRepository(BookingEvent).insert({ company_id: companyId, booking_id: b.id, kind: 'reminder_message', detail: JSON.stringify({ via: 'lead_whatsapp' }), by_user_id: userId });
      }
    });
    const fresh = await this.dataSource.getRepository(Lead).findOneByOrFail({ id: lead.id, company_id: companyId });
    return { ok: true, whatsappCount: fresh.whatsapp_count, whatsappSentAt: stamp(fresh.whatsapp_sent_at) };
  }

  // ───────────────────────────── messages ─────────────────────────────
  /** The lead's booking for a message: the live one first (or only that), else the newest. */
  private async bookingFor(em: EntityManager, companyId: string, leadId: number, liveFirst: boolean): Promise<ContextBooking | null> {
    const qb = em
      .getRepository(Booking)
      .createQueryBuilder('b')
      .leftJoinAndSelect('b.service', 's')
      .leftJoinAndSelect('b.booked_by', 'bm')
      .leftJoinAndSelect('bm.user', 'bu')
      .where('b.company_id = :companyId AND b.lead_id = :leadId', { companyId, leadId });
    if (liveFirst) qb.orderBy("(b.status = 'scheduled')", 'DESC').addOrderBy('b.id', 'DESC');
    else qb.orderBy('b.id', 'DESC');
    const b = await qb.getOne();
    if (!b) return null;
    return {
      scheduled_for: wallTime(b.scheduled_for),
      contacted_at: wallTime(b.contacted_at),
      notes: b.notes,
      case_name: b.case_name,
      service_name: b.service?.name ?? null,
      booked_by: b.booked_by?.user?.name ?? null,
    };
  }

  private contextFor(lead: Lead, booking: ContextBooking | null) {
    return buildContext({
      lead: { name: lead.name, phone: lead.phone, whatsapp_phone: lead.whatsapp_phone, rep_name: lead.owner?.user?.name ?? null, doctor_name: leadDoctor(lead)?.name ?? null, campaign_name: lead.campaign?.name ?? null },
      booking,
    });
  }

  async doctorMessagesFor(companyId: string, userId: string, leadId: number) {
    const lead = await this.reads.ownLead(companyId, userId, leadId, true);
    const doctor = leadDoctor(lead);
    // a campaign's messages (written in the campaign wizard) come before its doctor's: the doctor's own wording for the
    // campaign when it has one, else the campaign's general messages
    const campaignRows = lead.campaign_id == null ? [] : await this.dataSource.getRepository(CampaignMessage).find({ where: { company_id: companyId, campaign_id: Number(lead.campaign_id) }, order: { sort_order: 'ASC', id: 'ASC' } });
    const doctorsOwn = doctor ? campaignRows.filter((m) => m.doctor_id != null && Number(m.doctor_id) === Number(doctor.id)) : [];
    // a client moved to a doctor outside the campaign gets that doctor's messages: the campaign's name the earlier one
    const campaigns = !doctor || (await isCampaignDoctor(this.dataSource, companyId, Number(lead.campaign_id), Number(doctor.id)));
    const own = doctorsOwn.length ? doctorsOwn : campaigns ? campaignRows.filter((m) => m.doctor_id == null) : [];
    if (!doctor && !own.length) return { doctorId: null, doctorName: null, messages: [] as unknown[] };

    // The live booking is the one meant; a lead whose booking is over falls back to its most recent. With no booking at all,
    // a message that quotes the appointment keeps each blank as a visible bracketed word the rep overwrites before sending.
    const booking = await this.bookingFor(this.dataSource.manager, companyId, Number(lead.id), true);
    const context = { ...this.contextFor(lead, booking), ...(booking ? {} : NO_BOOKING_BLANKS) };
    const rows: { id: number; title: string; body: string }[] = own.length
      ? own
      : await this.dataSource.getRepository(DoctorMessage).find({ where: { company_id: companyId, doctor_id: doctor!.id }, order: { sort_order: 'ASC', id: 'ASC' } });
    const messages = rows.map((m) => {
      const text = fill(m.body, context);
      return { id: Number(m.id), title: m.title, text, whatsappUrl: `https://wa.me/${toInternational(lead.whatsapp_phone || lead.phone)}?text=${encodeURIComponent(text)}` };
    });
    return { doctorId: doctor ? Number(doctor.id) : null, doctorName: doctor?.name ?? null, messages };
  }

  async messageFor(companyId: string, userId: string, leadId: number, key: string) {
    const lead = await this.reads.ownLead(companyId, userId, leadId, true);
    const template = await companyTemplate(this.dataSource, companyId, key);
    if (!template) throw new NotFoundException('القالب غير موجود');
    // Newest booking, so a rescheduled appointment is the one the message quotes.
    const booking = await this.bookingFor(this.dataSource.manager, companyId, Number(lead.id), false);
    return renderTemplate(template, this.contextFor(lead, booking));
  }
}

export { LEAD_GONE_MESSAGE };
