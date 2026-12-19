import { ConflictException } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { toCanonicalPhone } from '../../common/phone/phone';
import { Lead } from './lead.entity';
import { LeadPhone } from './lead-phone.entity';
import { dropArchivedPhones, keepArchivedPhones } from './lead-archived-link';

/**
 * Leads are never deleted. Every «حذف» in the dashboard, the app and «تراجع عن الرفع» goes through here: the lead
 * moves to `archived`, its calls, results, bookings, reminders and hand-overs all stay, and it can be restored.
 *
 * Its numbers are released (lead_phones), so the same client can be added or uploaded again as a new lead; the
 * numbers stay written on the archived lead itself, and a restore takes them back when nobody else has them.
 */
export const ARCHIVED = 'archived';

export async function archiveLeads(em: EntityManager, companyId: string, ids: number[], byUserId: string | null): Promise<number> {
  const live = ids.length
    ? (await em.getRepository(Lead).find({ where: { company_id: companyId, id: In(ids) }, select: { id: true, status: true } })).filter((l) => l.status !== ARCHIVED)
    : [];
  if (!live.length) return 0;
  const liveIds = live.map((l) => Number(l.id));
  const q = liveIds.map(() => '?').join(',');
  await em.query(
    `UPDATE leads SET status_before_archive = status, status = 'archived', archived_at = CURRENT_TIMESTAMP(3), archived_by = ?
       WHERE company_id = ? AND id IN (${q}) AND status <> 'archived'`,
    [byUserId, companyId, ...liveIds],
  );
  await keepArchivedPhones(em, companyId, liveIds);
  await em.getRepository(LeadPhone).delete({ company_id: companyId, lead_id: In(liveIds) });
  return liveIds.length;
}

/** Brings an archived lead back with the status it had; refused when one of its numbers now belongs to another lead. */
export async function restoreLead(em: EntityManager, companyId: string, leadId: number): Promise<void> {
  const lead = await em.getRepository(Lead).findOne({ where: { company_id: companyId, id: leadId } });
  if (!lead || lead.status !== ARCHIVED) return;
  const keys = new Map<string, 'phone' | 'whatsapp' | 'alt'>();
  for (const [kind, raw] of [['phone', lead.phone], ['whatsapp', lead.whatsapp_phone], ['alt', lead.alt_phone]] as const) {
    const key = toCanonicalPhone(raw);
    if (key && !keys.has(key)) keys.set(key, kind);
  }
  const phones = em.getRepository(LeadPhone);
  for (const key of keys.keys()) {
    const other = await phones.findOne({ where: { company_id: companyId, phone_key: key } });
    if (other && Number(other.lead_id) !== leadId) {
      throw new ConflictException({
        message: 'لا يمكن استرجاع العميل: رقمه مسجّل الآن لعميل آخر. افتح العميل الآخر أو غيّر رقمه أولًا.',
        code: 'PHONE_TAKEN',
        existing_lead_id: Number(other.lead_id),
      });
    }
  }
  for (const [key, kind] of keys) await phones.save(phones.create({ company_id: companyId, lead_id: leadId, kind, phone_key: key }));
  await dropArchivedPhones(em, companyId, leadId);
  const back = lead.status_before_archive && lead.status_before_archive !== ARCHIVED ? lead.status_before_archive : 'new';
  await em.query('UPDATE leads SET status = ?, status_before_archive = NULL, archived_at = NULL, archived_by = NULL WHERE company_id = ? AND id = ?', [back, companyId, leadId]);
}
