import { MigrationInterface, QueryRunner } from 'typeorm';
import { loadAttemptHistory } from '../modules/mobile/lifecycle/attempt-history';
import { loadCallPolicy, maxAttempts } from '../modules/mobile/lifecycle/call-policy';
import { summarizeAttempts } from '../modules/mobile/lifecycle/lifecycle';
import { LOCKED_WAITING_SQL } from '../modules/mobile/lifecycle/lead-lock';

/**
 * The chase used to end after its days were rung (one call on each of two days was "every call made"), so a lead could
 * be locked by «لم يرد» after two calls of four. The chase now ends on its calls (1.0.82). A lead locked that way and
 * still waiting for its rep's close goes back to «لم يرد», unlocked, so its rep can make the calls it still has.
 */
export class UnlockShortChases1798300000000 implements MigrationInterface {
  name = 'UnlockShortChases1798300000000';

  public async up(q: QueryRunner): Promise<void> {
    const has: any[] = await q.query("SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'leads' AND COLUMN_NAME = 'locked_at'");
    if (!has.length) return;
    const rows: { id: number; company_id: string; first_claimed_at: Date | null }[] = await q.query(`SELECT l.id, l.company_id, l.first_claimed_at FROM leads l WHERE ${LOCKED_WAITING_SQL}`);
    const byCompany = new Map<string, typeof rows>();
    for (const r of rows) byCompany.set(r.company_id, [...(byCompany.get(r.company_id) ?? []), r]);
    for (const [companyId, leads] of byCompany) {
      const policy = await loadCallPolicy(q.manager, companyId);
      const history = await loadAttemptHistory(q.manager, companyId, leads.map((l) => Number(l.id)), new Map(leads.map((l) => [Number(l.id), l.first_claimed_at])));
      const noAnswer: any[] = await q.query("SELECT id FROM lead_statuses WHERE company_id = ? AND kind = 'no_answer' AND active = 1 ORDER BY sort_order ASC, id ASC LIMIT 1", [companyId]);
      for (const l of leads) {
        if (summarizeAttempts(history.get(Number(l.id))!).total >= maxAttempts(policy)) continue;
        await q.query("UPDATE leads SET status = 'no_answer', status_id = ?, locked_at = NULL WHERE company_id = ? AND id = ? AND status = 'unreachable'", [noAnswer[0]?.id ?? null, companyId, l.id]);
      }
    }
  }

  public async down(): Promise<void> {
    // the unlocked leads are ordinary chased leads again; nothing to put back
  }
}
