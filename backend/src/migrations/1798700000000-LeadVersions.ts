import { MigrationInterface, QueryRunner } from 'typeorm';
import { makeVersion } from '../features/leads/lead-returns';

/**
 * A person who registers again becomes a lead of its own, the person's next version (v2, v3…) in the campaign registered
 * for, while the earlier versions stay where they are (lead-returns.ts; the person's rule 2026-12-13).
 *
 * The registrations kept in the few hours before this (lead_returns `moved` / `reopened` / `held`) are rewritten that
 * way: a moved or reopened lead goes back to its campaign, status, rep and outcome as they were (its rep from the
 * hand-over written then, its outcome from its last call), the note those wrote is taken off, and each of them, held ones
 * too, gets its next version in the campaign registered for.
 */
export class LeadVersions1798700000000 implements MigrationInterface {
  name = 'LeadVersions1798700000000';

  public async up(q: QueryRunner): Promise<void> {
    const has = async (table: string, col: string) =>
      ((await q.query('SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?', [table, col])) as any[]).length > 0;
    if (!(await has('leads', 'version'))) {
      await q.query('ALTER TABLE `leads` ADD `version` int unsigned NOT NULL DEFAULT 1, ADD `root_lead_id` bigint unsigned NULL, ADD `contacted_before` tinyint(1) NOT NULL DEFAULT 0, ADD INDEX `IDX_leads_root` (`company_id`, `root_lead_id`)');
    }
    if (!(await has('lead_returns', 'new_lead_id'))) await q.query('ALTER TABLE `lead_returns` ADD `new_lead_id` bigint unsigned NULL');

    const kept: any[] = await q.query("SELECT * FROM lead_returns WHERE action IN ('moved','reopened','held') ORDER BY id");
    const em = { query: (sql: string, p?: unknown[]) => q.query(sql, p) };
    for (const r of kept) {
      const c = r.company_id;
      const lead = Number(r.lead_id);
      if (r.action !== 'held') {
        const [h] = await q.query(
          "SELECT from_user_id AS u, created_at AS at FROM lead_handovers WHERE company_id = ? AND lead_id = ? AND reason = 'reregistered' ORDER BY id DESC LIMIT 1",
          [c, lead],
        );
        const [pc] = await q.query('SELECT doctor_id AS d, service_id AS s FROM campaigns WHERE company_id = ? AND id = ?', [c, r.prev_campaign_id]);
        const doctor = r.prev_doctor_id != null && !(pc?.d != null && Number(pc.d) === Number(r.prev_doctor_id)) ? r.prev_doctor_id : null;
        await q.query(
          `UPDATE leads l SET l.campaign_id = ?, l.doctor_id = ?, l.service_id = COALESCE(?, l.service_id), l.status = ?,
                  l.status_id = (SELECT cr.status_id FROM call_results cr WHERE cr.company_id = l.company_id AND cr.lead_id = l.id AND cr.status_id IS NOT NULL ORDER BY cr.id DESC LIMIT 1),
                  l.owner_user_id = ?,
                  l.claimed_at = IF(? IS NULL, NULL, COALESCE((SELECT MAX(cr.created_at) FROM call_results cr WHERE cr.company_id = l.company_id AND cr.lead_id = l.id), ?)),
                  l.first_claimed_at = (SELECT MIN(cr.created_at) FROM call_results cr WHERE cr.company_id = l.company_id AND cr.lead_id = l.id)
            WHERE l.company_id = ? AND l.id = ?`,
          [r.prev_campaign_id, doctor, pc?.s ?? null, r.prev_status ?? 'new', h?.u ?? null, h?.u ?? null, h?.at ?? null, c, lead],
        );
        await q.query("DELETE FROM lead_handovers WHERE company_id = ? AND lead_id = ? AND reason = 'reregistered'", [c, lead]);
      }
      // the note line the earlier version wrote («رجع سجّل …» / «سجّل مجددًا …»)
      await q.query(
        "UPDATE leads SET notes = NULLIF(TRIM(BOTH '\\n' FROM REGEXP_REPLACE(notes, '(^|\\n)(رجع سجّل|سجّل مجددًا)[^\\n]*', '')), '') WHERE company_id = ? AND id = ?",
        [c, lead],
      );
      const newLead = await makeVersion(em, {
        companyId: c, fromLeadId: lead, campaignId: Number(r.campaign_id), doctorId: r.doctor_id == null ? null : Number(r.doctor_id), serviceId: null,
        source: r.source === 'public_form' ? 'public_form' : 'sheet', sheetId: r.sheet_id == null ? null : Number(r.sheet_id),
        registeredAt: new Date(String(r.registered_at instanceof Date ? r.registered_at.toISOString() : String(r.registered_at).replace(' ', 'T') + 'Z')),
      });
      await q.query("UPDATE lead_returns SET action = 'version', new_lead_id = ? WHERE id = ?", [newLead, r.id]);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `lead_returns` DROP COLUMN `new_lead_id`');
    await q.query('ALTER TABLE `leads` DROP INDEX `IDX_leads_root`, DROP COLUMN `contacted_before`, DROP COLUMN `root_lead_id`, DROP COLUMN `version`');
  }
}
