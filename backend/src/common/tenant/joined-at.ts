import type { DataSource, EntityManager } from 'typeorm';

/**
 * A phone's call log holds everything the phone ever dialled, including calls made for another company before this
 * rep joined this one (an earlier account on the same phone, a reinstall, another employer). Those calls are not this
 * company's: nothing older than the moment the rep joined is stored, shown or matched here.
 * A few minutes of slack absorb a phone clock that runs slightly behind the server's.
 */
export const JOINED_SLACK_MS = 10 * 60 * 1000;

/** When the user joined the company (ms since epoch), or null when there is no membership. */
export async function joinedAt(db: DataSource | EntityManager, companyId: string, userId: string): Promise<number | null> {
  const rows: { created_at: Date | string }[] = await db.query(
    'SELECT created_at FROM company_memberships WHERE company_id = ? AND user_id = ? LIMIT 1',
    [companyId, userId],
  );
  if (!rows.length || rows[0].created_at == null) return null;
  const t = new Date(rows[0].created_at).getTime();
  return Number.isFinite(t) ? t : null;
}

/** The earliest call time this company keeps for the user: their joining time minus the clock slack. 0 when unknown. */
export async function callsFloor(db: DataSource | EntityManager, companyId: string, userId: string): Promise<number> {
  const t = await joinedAt(db, companyId, userId);
  return t == null ? 0 : t - JOINED_SLACK_MS;
}
