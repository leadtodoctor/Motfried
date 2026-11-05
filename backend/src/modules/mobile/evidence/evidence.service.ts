import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { phoneMatchSets } from '../../../common/phone/call-phone';
import { Lead } from '../../../domain/core/lead.entity';
import { CallLogEntry } from '../../../domain/history/call-log-entry.entity';
import { ClaimService } from '../claim/claim.service';
import { MAX_CONTACT_NOTE, WRITTEN_CONTACT_CHANNELS, str } from '../leads/mobile-lead-writes.service';

/** A connected call (or a client's own contact) must be this recent to back up an outcome that claims the client answered. */
export const REAL_CALL_EVIDENCE_WINDOW_MS = 24 * 60 * 60 * 1000;

export const NEEDS_REAL_CALL_ERROR =
  'لازم تتصل بالعميل فعليًا الأول - مفيش مكالمة متصلة حديثة مسجلة لليد ده. ' +
  'لو العميل رد عليك على واتساب، اختار إنك اتواصلت معاه مكتوب واكتب سبب مختصر.';
/** The marker the app keys on beside the sentence above, and what tells it the refusal has a second door. */
export const NEEDS_REAL_CALL_CODE = 'NEEDS_REAL_CALL';

export interface WrittenContact {
  present: boolean;
  via?: string;
  note?: string;
  error?: string;
}

/**
 * The proof behind every outcome that says "the client answered": the rep's own synced call log, or - when the
 * conversation happened in writing - a named channel with a written reason. Shared by call results, bookings and
 * reminder calls so the three routes read the evidence one way and refuse in the same words.
 */
@Injectable()
export class EvidenceService {
  constructor(private readonly dataSource: DataSource, private readonly claim: ClaimService) {}

  isUnrestricted(companyId: string, userId: string) {
    return this.claim.isUnrestricted(companyId, userId);
  }

  /** Reads the written-contact evidence offered in place of a call. Absent means the ordinary path. */
  written(body: { contactedVia?: unknown; contactNote?: unknown } | undefined): WrittenContact {
    const raw = body?.contactedVia;
    if (raw === undefined || raw === null || String(raw).trim() === '') return { present: false };
    const via = String(raw).trim().toLowerCase();
    if (!WRITTEN_CONTACT_CHANNELS.includes(via)) {
      return { present: true, error: `وسيلة تواصل مش مدعومة - المتاح: ${WRITTEN_CONTACT_CHANNELS.join('، ')}` };
    }
    const note = str(body?.contactNote, MAX_CONTACT_NOTE);
    if (!note) return { present: true, error: 'اكتب سبب مختصر - العميل قال إيه في المحادثة' };
    return { present: true, via, note };
  }

  /** The refusal with the way out attached. */
  refuse(): never {
    throw new BadRequestException({
      message: NEEDS_REAL_CALL_ERROR,
      code: NEEDS_REAL_CALL_CODE,
      contactedViaOptions: WRITTEN_CONTACT_CHANNELS,
      contactNoteRequired: true,
      contactNoteMaxLength: MAX_CONTACT_NOTE,
    });
  }

  /** Whether the client reached out themselves within the evidence window. */
  contactedRecently(lead: Pick<Lead, 'client_contact_at'> | null | undefined, now = Date.now()) {
    const at = lead?.client_contact_at ? lead.client_contact_at.getTime() : NaN;
    return Number.isFinite(at) && now - at < REAL_CALL_EVIDENCE_WINDOW_MS;
  }

  /** Every line a lead can be reached on. */
  static phonesOf(lead: Pick<Lead, 'phone' | 'whatsapp_phone' | 'alt_phone'>) {
    return [lead.phone, lead.whatsapp_phone, lead.alt_phone];
  }

  /** Whether this rep has a genuinely connected call (answered, not just dialled) to one of these numbers, recently enough. */
  async hasRecentConnectedCall(companyId: string, userId: string, phones: unknown, now = Date.now()) {
    const { keys, tails } = phoneMatchSets(phones);
    if (!keys.length && !tails.length) return false;
    const qb = this.dataSource
      .getRepository(CallLogEntry)
      .createQueryBuilder('e')
      .where('e.company_id = :companyId AND e.user_id = :userId AND e.duration_seconds > 0 AND e.occurred_at >= :since', {
        companyId, userId, since: now - REAL_CALL_EVIDENCE_WINDOW_MS,
      });
    const clauses: string[] = [];
    if (keys.length) clauses.push('e.phone_number IN (:...keys)');
    if (tails.length) clauses.push('RIGHT(e.phone_number, 10) IN (:...tails)');
    qb.andWhere(`(${clauses.join(' OR ')})`, { keys, tails });
    return (await qb.getCount()) > 0;
  }

  /** Writes down that the client responded in writing: the same stamp the client ringing back sets. */
  async recordWrittenContact(em: EntityManager, companyId: string, leadId: number, written: WrittenContact) {
    await em.getRepository(Lead).update(
      { id: leadId, company_id: companyId },
      { client_contact_at: new Date(), client_contact_via: written.via ?? null, client_contact_note: written.note ?? null },
    );
  }
}
