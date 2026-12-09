import { DataSource, EntityManager } from 'typeorm';

/**
 * A lead locked by its last «لم يرد» (the person's rule): when the rep records no answer on the very last call the policy
 * allows, the lead is closed at once as unreachable (no more calls) but stays in that rep's list so they can still send
 * the WhatsApp message; the rep's own «إغلاق الليد» afterwards takes it off the list.
 *
 * The mark is `leads.locked_at`. It is read and written only through raw SQL here, never through the Lead entity, so a
 * server running before the migration keeps working: it just does not lock (the lead stays greyed as before).
 */
const NO_COLUMN = (e: any) => e?.code === 'ER_BAD_FIELD_ERROR' || e?.errno === 1054;

/**
 * Of the rep's leads, the locked ones still waiting for the rep's close: status still unreachable, and nothing recorded on
 * the lead since it was locked (a close or a reopen writes a row, which takes it off).
 */
export const LOCKED_WAITING_SQL = `l.status = 'unreachable' AND l.locked_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM call_results crl WHERE crl.company_id = l.company_id AND crl.lead_id = l.id
                  AND crl.created_at > DATE_ADD(l.locked_at, INTERVAL 2 SECOND))`;

/** The rep's locked leads still on their list. */
export async function lockedHeldIds(db: DataSource | EntityManager, companyId: string, userId: string): Promise<Set<number>> {
  try {
    const rows: { id: number }[] = await db.query(
      `SELECT l.id FROM leads l WHERE l.company_id = ? AND l.owner_user_id = ? AND l.claimed_at IS NOT NULL AND ${LOCKED_WAITING_SQL}`,
      [companyId, userId],
    );
    return new Set(rows.map((r) => Number(r.id)));
  } catch (e) {
    if (NO_COLUMN(e)) return new Set();
    throw e;
  }
}

/** Which of these leads are locked and waiting for the close. */
export async function lockedAmong(db: DataSource | EntityManager, companyId: string, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  try {
    const rows: { id: number }[] = await db.query(
      `SELECT l.id FROM leads l WHERE l.company_id = ? AND l.id IN (${ids.map(() => '?').join(',')}) AND ${LOCKED_WAITING_SQL}`,
      [companyId, ...ids],
    );
    return new Set(rows.map((r) => Number(r.id)));
  } catch (e) {
    if (NO_COLUMN(e)) return new Set();
    throw e;
  }
}

/** Closes the lead as unreachable and marks it locked. False when the column is not there yet (nothing changed). */
export async function lockLead(db: DataSource | EntityManager, companyId: string, leadId: number, statusId: number | null, now: Date): Promise<boolean> {
  try {
    await db.query("UPDATE leads SET status = 'unreachable', status_id = ?, locked_at = ? WHERE company_id = ? AND id = ?", [statusId, now, companyId, leadId]);
    return true;
  } catch (e) {
    if (NO_COLUMN(e)) return false;
    throw e;
  }
}

/** Clears the mark (the rep closed it, or it was reopened). */
export async function unlockLead(db: DataSource | EntityManager, companyId: string, leadId: number): Promise<void> {
  try {
    await db.query('UPDATE leads SET locked_at = NULL WHERE company_id = ? AND id = ? AND locked_at IS NOT NULL', [companyId, leadId]);
  } catch (e) {
    if (!NO_COLUMN(e)) throw e;
  }
}
