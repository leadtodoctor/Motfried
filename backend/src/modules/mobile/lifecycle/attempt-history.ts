import { DataSource, EntityManager } from 'typeorm';
import { AttemptHistory } from './lifecycle';

const marks = (a: unknown[]) => a.map(() => '?').join(',');
const chunks = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** A server whose call_attempts migration has not run yet reads no app starts instead of failing every lead read. */
const noTable = (e: any) => e?.code === 'ER_NO_SUCH_TABLE' || e?.errno === 1146;

/**
 * Every lead's call history, with who made each call, in a few batched queries: its recorded outcomes (call_results),
 * the phones' outbound dials (call_log_entries) and the calls started from the app (call_attempts). The one loader every
 * surface uses, so the app, the sweep and the web count a lead's attempts the same way (see summarizeAttempts).
 * `firstClaimedAt` per lead is the floor of its chase.
 */
export async function loadAttemptHistory(
  db: DataSource | EntityManager,
  companyId: string,
  leadIds: number[],
  firstClaimedAt: Map<number, AttemptHistory['firstClaimedAt']> = new Map(),
): Promise<Map<number, AttemptHistory & { outcomes: number }>> {
  const history = new Map<number, AttemptHistory & { outcomes: number }>();
  const ids = [...new Set(leadIds.map(Number))];
  for (const id of ids) history.set(id, { results: [], dials: [], starts: [], firstClaimedAt: firstClaimedAt.get(id) ?? undefined, outcomes: 0 });
  for (const part of chunks(ids, 500)) {
    const [results, dials, starts]: any[][] = await Promise.all([
      db.query(`SELECT lead_id, created_at, kind, user_id FROM call_results WHERE company_id = ? AND lead_id IN (${marks(part)})`, [companyId, ...part]),
      db.query(`SELECT lead_id, occurred_at, user_id FROM call_log_entries WHERE company_id = ? AND direction = 'outbound' AND lead_id IN (${marks(part)})`, [companyId, ...part]),
      db.query(`SELECT lead_id, started_at, user_id FROM call_attempts WHERE company_id = ? AND lead_id IN (${marks(part)})`, [companyId, ...part]).catch((e) => {
        if (noTable(e)) return [];
        throw e;
      }),
    ]);
    for (const r of results) {
      const h = history.get(Number(r.lead_id))!;
      h.results.push({ at: new Date(r.created_at), kind: r.kind, user_id: r.user_id });
      if ((r.kind ?? 'lead') === 'lead') h.outcomes += 1;
    }
    for (const d of dials) history.get(Number(d.lead_id))!.dials.push({ at: new Date(Number(d.occurred_at)), user_id: d.user_id });
    for (const s of starts) history.get(Number(s.lead_id))!.starts!.push({ at: new Date(s.started_at), user_id: s.user_id });
  }
  return history;
}
