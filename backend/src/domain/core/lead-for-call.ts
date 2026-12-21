import { EntityManager } from 'typeorm';
import { callPhoneTail } from '../../common/phone/call-phone';

/**
 * The lead a rep's call with this number was about, or null. Each version of a person (v1, v2…) is a lead of its own,
 * possibly with another rep, while lead_phones carries the numbers on the newest version only (lead-returns.ts). So
 * every live version of the person the number belongs to is a candidate, in the order of whose the call most likely
 * was: a version this rep holds; one this rep worked before; one someone holds; the one carrying the number; the
 * newest. A rep calling their own v1 never lands on a colleague's v2 (the person's rule 2026-12-21). The same call must
 * always land on the same lead, hence the full ordering.
 */
export async function leadForCall(em: Pick<EntityManager, 'query'>, companyId: string, userId: string, phoneKey: string): Promise<number | null> {
  const tail = callPhoneTail(phoneKey);
  // the person (the root of the versions) whose numbers include this one
  const roots: { root: number; direct: number }[] = await em.query(
    `SELECT COALESCE(l.root_lead_id, l.id) AS root, l.id AS direct
       FROM lead_phones p JOIN leads l ON l.company_id = p.company_id AND l.id = p.lead_id
      WHERE p.company_id = ? AND (p.phone_key IN (?, ?) OR (? IS NOT NULL AND RIGHT(p.phone_key, 10) = ?))`,
    [companyId, phoneKey, `+${phoneKey}`, tail, tail],
  );
  if (!roots.length) return null;
  const rootIds = [...new Set(roots.map((r) => Number(r.root)))];
  const direct = [...new Set(roots.map((r) => Number(r.direct)))];
  const marks = (xs: unknown[]) => xs.map(() => '?').join(',');
  const [row] = await em.query(
    `SELECT l.id,
            (l.owner_user_id = ?) AS rank_held,
            (EXISTS (SELECT 1 FROM call_results cr WHERE cr.company_id = l.company_id AND cr.lead_id = l.id AND cr.user_id = ?)
             OR EXISTS (SELECT 1 FROM lead_handovers h WHERE h.company_id = l.company_id AND h.lead_id = l.id AND (h.from_user_id = ? OR h.to_user_id = ?))) AS rank_worked,
            (l.owner_user_id IS NOT NULL) AS rank_owned,
            (l.id IN (${marks(direct)})) AS rank_direct
       FROM leads l
      WHERE l.company_id = ? AND (l.id IN (${marks(rootIds)}) OR l.root_lead_id IN (${marks(rootIds)}))
        AND (l.status <> 'archived' OR l.id IN (${marks(direct)}))
      ORDER BY rank_held DESC, rank_worked DESC, rank_owned DESC, rank_direct DESC, l.id DESC
      LIMIT 1`,
    [userId, userId, userId, userId, ...direct, companyId, ...rootIds, ...rootIds, ...direct],
  );
  return row ? Number(row.id) : null;
}
