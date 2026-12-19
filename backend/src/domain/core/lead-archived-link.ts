import { EntityManager } from 'typeorm';

/**
 * A deleted lead is archived and its numbers are released (lead-archive.ts), so the same person registering again used to
 * come in as a fresh v1 with no tie to the calls and bookings they had. The released numbers are kept in
 * `lead_archived_phones`; a new lead on one of them becomes that person's next version (v2, v3…) under the archived
 * one's root, so the app shows the v and the earlier calls and bookings (the person's rule 2026-12-19).
 *
 * Only an archived person the call center worked (a call or a booking on any of their versions) is linked: a lead
 * archived untouched, by «تراجع عن الرفع» say, has no story to show.
 */
type Query = Pick<EntityManager, 'query'>;

/** Remembers the numbers of leads being archived, before their lead_phones rows go. */
export async function keepArchivedPhones(em: Query, companyId: string, leadIds: number[]) {
  if (!leadIds.length) return;
  await em.query(
    `INSERT IGNORE INTO lead_archived_phones (company_id, phone_key, lead_id)
     SELECT company_id, phone_key, lead_id FROM lead_phones WHERE company_id = ? AND lead_id IN (${leadIds.map(() => '?').join(',')})`,
    [companyId, ...leadIds],
  );
}

/** A restored lead holds its numbers again. */
export async function dropArchivedPhones(em: Query, companyId: string, leadId: number) {
  await em.query('DELETE FROM lead_archived_phones WHERE company_id = ? AND lead_id = ?', [companyId, leadId]);
}

/**
 * Makes each new lead whose number an archived, worked lead had the next version of that person. A lead that already is
 * a version, or is the first of later ones, is left as it is. Returns how many were linked.
 */
export async function linkToArchived(em: Query, companyId: string, leadIds: number[]): Promise<number> {
  if (!leadIds.length) return 0;
  const found: { id: string; archived: string }[] = await em.query(
    `SELECT p.lead_id AS id, MAX(a.lead_id) AS archived
       FROM lead_phones p
       JOIN lead_archived_phones a ON a.company_id = p.company_id AND a.phone_key = p.phone_key AND a.lead_id < p.lead_id
       JOIN leads l ON l.company_id = p.company_id AND l.id = p.lead_id AND l.root_lead_id IS NULL AND l.version = 1
      WHERE p.company_id = ? AND p.lead_id IN (${leadIds.map(() => '?').join(',')})
        AND NOT EXISTS (SELECT 1 FROM leads k WHERE k.company_id = p.company_id AND k.root_lead_id = p.lead_id)
      GROUP BY p.lead_id ORDER BY p.lead_id`,
    [companyId, ...leadIds],
  );
  let linked = 0;
  for (const f of found) {
    const [a] = await em.query(
      `SELECT COALESCE(a.root_lead_id, a.id) AS root, a.version, c.name AS campaign
         FROM leads a JOIN campaigns c ON c.company_id = a.company_id AND c.id = a.campaign_id WHERE a.company_id = ? AND a.id = ?`,
      [companyId, Number(f.archived)],
    );
    if (!a) continue;
    const root = Number(a.root);
    const [g] = await em.query(
      `SELECT MAX(l.version) AS n,
              EXISTS (SELECT 1 FROM call_results cr JOIN leads p ON p.company_id = cr.company_id AND p.id = cr.lead_id
                       WHERE cr.company_id = ? AND (p.id = ? OR p.root_lead_id = ?)) AS called,
              EXISTS (SELECT 1 FROM bookings b JOIN leads p ON p.company_id = b.company_id AND p.id = b.lead_id
                       WHERE b.company_id = ? AND (p.id = ? OR p.root_lead_id = ?)) AS booked
         FROM leads l WHERE l.company_id = ? AND (l.id = ? OR l.root_lead_id = ?)`,
      [companyId, root, root, companyId, root, root, companyId, root, root],
    );
    if (!Number(g?.called) && !Number(g?.booked)) continue;
    const version = Number(g?.n ?? 1) + 1;
    const line = `v${version}: سجّل من جديد بعد حذف نسخته السابقة v${Number(a.version ?? 1)} في «${a.campaign}»`;
    await em.query(
      `UPDATE leads SET version = ?, root_lead_id = ?, contacted_before = GREATEST(contacted_before, ?), notes = CONCAT_WS('\n', ?, NULLIF(notes, ''))
        WHERE company_id = ? AND id = ? AND root_lead_id IS NULL AND version = 1`,
      [version, root, Number(g?.called) ? 1 : 0, line, companyId, Number(f.id)],
    );
    linked++;
  }
  return linked;
}
