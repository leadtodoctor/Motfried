import { MigrationInterface, QueryRunner } from 'typeorm';
import { toCanonicalPhone } from '../common/phone/phone';
import { linkToArchived } from '../domain/core/lead-archived-link';

/**
 * `lead_archived_phones`: the numbers a deleted (archived) lead released, so the same person coming in again becomes
 * their next version instead of a fresh v1 (lead-archived-link.ts). Filled from every archived lead's numbers, then the
 * live leads that already came in on one of them are linked (the person's rule 2026-12-19).
 */
export class LeadArchivedPhones1799600000000 implements MigrationInterface {
  name = 'LeadArchivedPhones1799600000000';

  public async up(q: QueryRunner): Promise<void> {
    const has: any[] = await q.query("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'lead_archived_phones'");
    if (!has.length) {
      await q.query(
        'CREATE TABLE `lead_archived_phones` (`company_id` varchar(36) NOT NULL, `phone_key` varchar(20) NOT NULL, `lead_id` bigint UNSIGNED NOT NULL, INDEX `IDX_lead_archived_phones_lead` (`company_id`, `lead_id`), PRIMARY KEY (`company_id`, `phone_key`, `lead_id`)) ENGINE=InnoDB',
      );
    }
    const archived: any[] = await q.query("SELECT company_id AS c, id, phone, whatsapp_phone AS w, alt_phone AS a FROM leads WHERE status = 'archived'");
    const rows: unknown[][] = [];
    for (const l of archived) {
      const keys = new Set([l.phone, l.w, l.a].map((v) => toCanonicalPhone(v)).filter((k): k is string => !!k));
      for (const k of keys) rows.push([l.c, k, Number(l.id)]);
    }
    for (let i = 0; i < rows.length; i += 500) {
      const part = rows.slice(i, i + 500);
      await q.query(`INSERT IGNORE INTO lead_archived_phones (company_id, phone_key, lead_id) VALUES ${part.map(() => '(?,?,?)').join(',')}`, part.flat());
    }

    const em = { query: (sql: string, p?: unknown[]) => q.query(sql, p) };
    const live: any[] = await q.query(
      `SELECT DISTINCT p.company_id AS c, p.lead_id AS id FROM lead_phones p
         JOIN lead_archived_phones a ON a.company_id = p.company_id AND a.phone_key = p.phone_key AND a.lead_id < p.lead_id
        ORDER BY p.company_id, p.lead_id`,
    );
    const byCompany = new Map<string, number[]>();
    for (const r of live) byCompany.set(r.c, [...(byCompany.get(r.c) ?? []), Number(r.id)]);
    for (const [c, ids] of byCompany) for (let i = 0; i < ids.length; i += 500) await linkToArchived(em, c, ids.slice(i, i + 500));
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP TABLE `lead_archived_phones`');
  }
}
