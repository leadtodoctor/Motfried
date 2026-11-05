import { ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { LeadPhone } from './lead-phone.entity';

export type PhoneKind = 'phone' | 'whatsapp' | 'alt';

const isDuplicate = (e: any) => (e?.code ?? e?.driverError?.code) === 'ER_DUP_ENTRY';

/**
 * Rewrites some of a lead's canonical phone keys. "A number belongs to one lead per company" is the database's unique key
 * on (company_id, phone_key); this checks it first to name the lead that already owns a number, and still maps the race
 * (two requests for one number) to the same 409. The same number typed twice on one lead is stored once, under its first kind.
 */
export async function writeLeadPhones(em: EntityManager, companyId: string, leadId: number, keys: Partial<Record<PhoneKind, string | null>>) {
  const repo = em.getRepository(LeadPhone);
  const wanted = Object.entries(keys).filter(([, v]) => v !== undefined) as [PhoneKind, string | null][];
  const distinct = new Map<string, PhoneKind>();
  for (const [kind, key] of wanted) if (key) distinct.set(key, distinct.get(key) ?? kind);
  for (const [key] of distinct) {
    const other = await repo.findOne({ where: { company_id: companyId, phone_key: key } });
    if (other && Number(other.lead_id) !== leadId) {
      throw new ConflictException({ message: 'الرقم ده متسجل لعميل تاني', code: 'PHONE_TAKEN', existing_lead_id: Number(other.lead_id) });
    }
  }
  for (const [kind, key] of wanted) {
    await repo.delete({ company_id: companyId, lead_id: leadId, kind });
    if (key && distinct.get(key) === kind) {
      await repo.save(repo.create({ company_id: companyId, lead_id: leadId, kind, phone_key: key })).catch((e) => {
        if (isDuplicate(e)) throw new ConflictException({ message: 'الرقم ده متسجل لعميل تاني', code: 'PHONE_TAKEN' });
        throw e;
      });
    }
  }
}

/** The lead of this company that already uses a canonical number, with its holder, or null. */
export async function findLeadByPhoneKey(em: EntityManager, companyId: string, key: string, exceptLeadId?: number) {
  const qb = em
    .getRepository(LeadPhone)
    .createQueryBuilder('p')
    .where('p.company_id = :companyId AND p.phone_key = :key', { companyId, key });
  if (exceptLeadId !== undefined) qb.andWhere('p.lead_id <> :exceptLeadId', { exceptLeadId });
  const row = await qb.getOne();
  return row ? Number(row.lead_id) : null;
}
