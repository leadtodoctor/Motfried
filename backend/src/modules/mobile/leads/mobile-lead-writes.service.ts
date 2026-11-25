import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { cairoDay, addDays, cairoDayRange } from '../../../common/clock/cairo-clock';
import { extractPhone, toCanonicalPhone } from '../../../common/phone/phone';
import { Campaign } from '../../../domain/core/campaign.entity';
import { DoctorMessage } from '../../../domain/core/doctor-message.entity';
import { Lead } from '../../../domain/core/lead.entity';
import { findLeadByPhoneKey, writeLeadPhones } from '../../../domain/core/lead-phones';
import { Booking } from '../../../domain/history/booking.entity';
import { BookingEvent } from '../../../domain/history/booking-event.entity';
import { CallLogEntry } from '../../../domain/history/call-log-entry.entity';
import { CallResult } from '../../../domain/history/call-result.entity';
import { LeadHandover } from '../../../domain/history/lead-handover.entity';
import { Reminder } from '../../../domain/history/reminder.entity';
import { MessageTemplate } from '../../message-templates/entities/message-template.entity';
import { UserStatus } from '../../users/entities/user.entity';
import { MobileCallLogService } from '../call-log/mobile-call-log.service';
import { ContextBooking, DEFAULT_TEMPLATES, NO_BOOKING_BLANKS, buildContext, fill, renderTemplate, toInternational } from '../messages/templates';
import { CreateMobileLeadDto, UpdateMobileLeadDto, WrittenContactDto } from './dto/mobile-lead-write.dto';
import { MobileLeadsService } from './mobile-leads.service';
import { LEAD_GONE_MESSAGE, TERMINAL_LEAD_STATUSES, stamp, wallTime } from './mobile-lead.wire';
import { leadDoctor } from '../../../domain/core/lead-doctor';
import { CampaignMessage } from '../../../domain/core/campaign-extras.entity';

const MAX_LEAD_NOTES = 2000;
export const MAX_CONTACT_NOTE = 300;
export const WRITTEN_CONTACT_CHANNELS = ['whatsapp'];

/** Trimmed text clipped to `max`, or null when there is nothing left (the legacy `str`). */
export function str(value: unknown, max: number): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max) : s;
}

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

  private duplicateError(existing: Lead, userId: string) {
    const owner = existing.owner?.user;
    const mine = existing.owner_user_id === userId;
    const ownerActive = !!owner && [UserStatus.ACTIVE, UserStatus.PENDING].includes(owner.status);
    const message = mine
      ? `الرقم ده موجود عندك أصلاً باسم "${existing.name}"`
      : owner && ownerActive
        ? `الرقم ده موجود كليد باسم "${existing.name}" مع ${owner.name}`
        : `الرقم ده موجود كليد باسم "${existing.name}" ومش مع حد دلوقتي - تقدر ترجّعه من سجل الليدز`;
    return new ConflictException({ message, leadId: Number(existing.id), leadName: existing.name, mine, ownerName: owner ? owner.name : null });
  }

  // ───────────────────────────── create ─────────────────────────────
  async create(companyId: string, userId: string, dto: CreateMobileLeadDto) {
    const name = str(dto.name, 120);
    if (!name) throw new BadRequestException('اكتب اسم العميل');
    const phone = extractPhone(String(dto.phone || ''));
    if (!phone) throw new BadRequestException('رقم التليفون مش صحيح - مصري زي 01xxxxxxxxx، أو أي دولة عربية بكود الدولة زي +966…');
    const waRaw = String(dto.whatsappPhone || '').trim();
    const whatsapp = waRaw ? extractPhone(waRaw) : null;
    if (waRaw && !whatsapp) throw new BadRequestException('رقم الواتساب مش صحيح');

    const existing = await this.findByNumber(companyId, phone);
    if (existing) throw this.duplicateError(existing, userId);

    const linked = await this.reads.linkedDoctors(companyId, userId);
    const chosen = dto.doctorId ? linked.find((d) => Number(d.id) === dto.doctorId) : linked[0];
    if (!chosen) throw new BadRequestException('لازم تكون مربوط بدكتور الأول عشان تضيف ليد - اطلب من الأدمن يربطك');

    let leadId: number;
    try {
      leadId = await this.dataSource.transaction(async (em) => {
        const campaigns = em.getRepository(Campaign);
        const campaign =
          (await campaigns.findOne({ where: { company_id: companyId, doctor_id: chosen.id }, order: { id: 'DESC' } })) ??
          (await campaigns.save(campaigns.create({ company_id: companyId, doctor_id: chosen.id, name: 'إدخال يدوي' })));
        const now = new Date();
        const saved = await em.getRepository(Lead).save(
          em.getRepository(Lead).create({
            company_id: companyId,
            name,
            phone,
            whatsapp_phone: whatsapp,
            notes: str(dto.notes, MAX_LEAD_NOTES),
            campaign_id: campaign.id,
            owner_user_id: userId,
            claimed_at: now,
            first_claimed_at: now,
            status: 'new',
            source: 'manual_rep',
          }),
        );
        await writeLeadPhones(em, companyId, Number(saved.id), { phone, whatsapp });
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

  // ───────────────────────────── update ─────────────────────────────
  async update(companyId: string, userId: string, leadId: number, dto: UpdateMobileLeadDto) {
    const lead = await this.reads.ownLead(companyId, userId, leadId);
    const updates: Partial<Lead> = {};
    const keys: { phone?: string | null; whatsapp?: string | null; alt?: string | null } = {};

    if (dto.phone !== undefined || dto.whatsappPhone !== undefined) {
      if (lead.source !== 'manual_rep') throw new BadRequestException('الرقم بيتعدل بس في الليد اللي إنت ضفته بنفسك');
      const nextPhone = dto.phone !== undefined ? toCanonicalPhone(String(dto.phone || '')) : toCanonicalPhone(lead.phone);
      if (!nextPhone) throw new BadRequestException('الرقم مش صحيح - مصري 11 رقم، أو دولة عربية بكود الدولة');
      const waRaw = dto.whatsappPhone !== undefined ? String(dto.whatsappPhone || '').trim() : null;
      const nextWhatsapp = waRaw === null ? lead.whatsapp_phone : waRaw ? toCanonicalPhone(waRaw) : null;
      if (waRaw && !nextWhatsapp) throw new BadRequestException('رقم الواتساب مش صحيح');
      for (const candidate of [nextPhone, nextWhatsapp]) {
        if (candidate && (await findLeadByPhoneKey(this.dataSource.manager, companyId, candidate, Number(lead.id))) !== null) {
          throw new ConflictException('الرقم ده متسجل على ليد تاني');
        }
      }
      updates.phone = nextPhone;
      updates.whatsapp_phone = nextWhatsapp;
      keys.phone = nextPhone;
      keys.whatsapp = nextWhatsapp;
    }
    if (dto.name !== undefined) {
      const clean = str(dto.name, 200);
      if (!clean) throw new BadRequestException('اسم العميل مينفعش يكون فاضي');
      updates.name = clean;
    }
    if (dto.altName !== undefined) updates.alt_name = str(dto.altName, 200);
    if (dto.altPhone !== undefined) {
      const raw = String(dto.altPhone || '').trim();
      const cleanAlt = raw ? extractPhone(raw) : null;
      if (raw && !cleanAlt) throw new BadRequestException('الرقم التاني مش صحيح - مصري 11 رقم، أو دولة عربية بكود الدولة زي +966…');
      if (cleanAlt && [toCanonicalPhone(lead.phone), lead.whatsapp_phone].includes(cleanAlt)) {
        throw new BadRequestException('ده نفس رقم العميل - الرقم التاني لازم يكون رقم مختلف');
      }
      updates.alt_phone = cleanAlt;
      keys.alt = cleanAlt;
      if (cleanAlt && cleanAlt !== lead.alt_phone) {
        // A second number the client gave is the client reaching out: it counts as contact evidence.
        updates.client_contact_at = new Date();
        updates.client_contact_via = 'second_number';
        updates.client_contact_note = null;
      }
    }
    if (dto.notes !== undefined) updates.notes = str(dto.notes, MAX_LEAD_NOTES);
    if (Object.keys(updates).length === 0) throw new BadRequestException('مفيش حاجة تتحدث');

    try {
      await this.dataSource.transaction(async (em) => {
        if (Object.keys(keys).length) await writeLeadPhones(em, companyId, Number(lead.id), keys);
        await em.getRepository(Lead).update({ id: lead.id, company_id: companyId }, updates);
      });
    } catch (e) {
      if (isPhoneTaken(e) || isDuplicateKey(e)) throw new ConflictException('الرقم ده متسجل على ليد تاني');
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
    if (lead.source !== 'manual_rep') throw new BadRequestException('بيتمسح بس الليد اللي إنت ضفته بنفسك');
    if (await this.dataSource.getRepository(Booking).count({ where: { company_id: companyId, lead_id: Number(lead.id) } })) {
      throw new BadRequestException('الليد ده عليه حجز - مينفعش يتمسح');
    }
    // Its own call history goes with it, as the legacy backend deleted it; the phone's call-log lines are only unlinked.
    const where = { company_id: companyId, lead_id: Number(lead.id) };
    await this.dataSource.transaction(async (em) => {
      await em.getRepository(CallLogEntry).update(where, { lead_id: null });
      await em.getRepository(CallResult).delete(where);
      await em.getRepository(Reminder).delete(where);
      await em.getRepository(LeadHandover).delete(where);
      await em.getRepository(Lead).delete({ id: lead.id, company_id: companyId });
    });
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
    if (!lead) throw new NotFoundException('الليد ده مش موجود');

    const mine = lead.owner_user_id === userId;
    const touched = await this.dataSource.getRepository(CallResult).count({ where: { company_id: companyId, lead_id: leadId, user_id: userId } });
    if (!mine && !touched) throw new ForbiddenException('الليد ده مش من سجلك');
    const owner = lead.owner?.user;
    const ownerActive = !!owner && [UserStatus.ACTIVE, UserStatus.PENDING].includes(owner.status);
    if (!mine && owner && ownerActive) {
      throw new ConflictException({ message: `الليد ده مع ${owner.name} دلوقتي - اطلب من الأدمن ينقله ليك`, ownerName: owner.name });
    }

    const now = new Date();
    const reopened = TERMINAL_LEAD_STATUSES.includes(lead.status);
    await this.dataSource.transaction(async (em) => {
      await em.getRepository(Lead).update(
        { id: lead.id, company_id: companyId },
        {
          owner_user_id: userId,
          claimed_at: now,
          first_claimed_at: lead.first_claimed_at ?? lead.claimed_at ?? now,
          client_contact_at: now,
          client_contact_via: 'callback',
          client_contact_note: null,
          whatsapp_sent_at: null,
          status: reopened ? 'follow_up' : lead.status,
        },
      );
      // On the timeline as its own event, not as a call the rep made.
      await em.getRepository(CallResult).insert({ company_id: companyId, lead_id: leadId, user_id: userId, outcome: 'follow_up', kind: 'manual' });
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
      throw new BadRequestException(`وسيلة تواصل مش مدعومة - المتاح: ${WRITTEN_CONTACT_CHANNELS.join('، ')}`);
    }
    const note = str(dto.contactNote, MAX_CONTACT_NOTE);
    if (!note) throw new BadRequestException('اكتب سبب مختصر - العميل قال إيه في المحادثة');

    await this.dataSource.getRepository(Lead).update({ id: lead.id, company_id: companyId }, { client_contact_at: new Date(), client_contact_via: via, client_contact_note: note });
    return { ok: true, lead: await this.leadView(companyId, userId, leadId) };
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
      lead: { name: lead.name, phone: lead.phone, whatsapp_phone: lead.whatsapp_phone, rep_name: lead.owner?.user?.name ?? null, doctor_name: leadDoctor(lead)?.name ?? null },
      booking,
    });
  }

  async doctorMessagesFor(companyId: string, userId: string, leadId: number) {
    const lead = await this.reads.ownLead(companyId, userId, leadId, true);
    const doctor = leadDoctor(lead);
    // a campaign's own messages (written in the campaign wizard) come before its doctor's
    const own = lead.campaign_id == null ? [] : await this.dataSource.getRepository(CampaignMessage).find({ where: { company_id: companyId, campaign_id: Number(lead.campaign_id) }, order: { sort_order: 'ASC', id: 'ASC' } });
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
    const own = await this.dataSource.getRepository(MessageTemplate).findOne({ where: { company_id: companyId, key } });
    const template = own ? { key: own.key, label: own.label, body: own.body } : DEFAULT_TEMPLATES.find((t) => t.key === key);
    if (!template) throw new NotFoundException('القالب ده مش موجود');
    // Newest booking, so a rescheduled appointment is the one the message quotes.
    const booking = await this.bookingFor(this.dataSource.manager, companyId, Number(lead.id), false);
    return renderTemplate(template, this.contextFor(lead, booking));
  }
}

export { LEAD_GONE_MESSAGE };
