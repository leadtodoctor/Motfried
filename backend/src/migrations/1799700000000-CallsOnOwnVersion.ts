import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A rep's synced calls and recordings filed under a colleague's version of the person (the number pointed at the newest
 * version only) go back to the version that rep holds, so «افتح الليد» from the call log opens the rep's own lead and its
 * attempts count there (lead-for-call.ts; the person's rule 2026-12-21). A call on a version the rep worked themself stays.
 */
export class CallsOnOwnVersion1799700000000 implements MigrationInterface {
  name = 'CallsOnOwnVersion1799700000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const table of ['call_log_entries', 'call_recordings']) {
      await q.query(
        `UPDATE ${table} e
           JOIN leads l ON l.company_id = e.company_id AND l.id = e.lead_id
           JOIN (SELECT m.company_id, COALESCE(m.root_lead_id, m.id) AS root, m.owner_user_id AS rep, MAX(m.id) AS id
                   FROM leads m WHERE m.owner_user_id IS NOT NULL AND m.status <> 'archived'
                  GROUP BY m.company_id, COALESCE(m.root_lead_id, m.id), m.owner_user_id) own
             ON own.company_id = e.company_id AND own.root = COALESCE(l.root_lead_id, l.id) AND own.rep = e.user_id AND own.id <> l.id
            SET e.lead_id = own.id
          WHERE NOT (l.owner_user_id <=> e.user_id)
            AND NOT EXISTS (SELECT 1 FROM call_results cr WHERE cr.company_id = l.company_id AND cr.lead_id = l.id AND cr.user_id = e.user_id)
            AND NOT EXISTS (SELECT 1 FROM lead_handovers h WHERE h.company_id = l.company_id AND h.lead_id = l.id AND (h.from_user_id = e.user_id OR h.to_user_id = e.user_id))`,
      );
    }
  }

  public async down(): Promise<void> {
    // the calls were filed under the wrong version; nothing to put back
  }
}
