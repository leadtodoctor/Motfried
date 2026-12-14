import { DataSource, EntityManager } from 'typeorm';
import { Lead } from '../../../domain/core/lead.entity';
import { AttemptHistory } from '../lifecycle/lifecycle';

const marks = (a: unknown[]) => a.map(() => '?').join(',');
const chunks = <T>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const time = (v: unknown): number | null => {
  if (v == null) return null;
  const t = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : new Date(String(v)).getTime();
  return Number.isFinite(t) && t > 0 ? t : null;
};

/**
 * «آخر متابعة»: the last time anyone followed the lead up, whatever the kind: a recorded result, a call from the phone
 * (placed or received, answered or not, and a note written on it), a call started from the app, a booking, the lead's
 * note, the WhatsApp message, the client's written contact. Hand-overs between reps are not contact. Batched: the
 * attempt history the list already loads, plus two grouped queries.
 */
export async function loadLastContact(
  db: DataSource | EntityManager,
  companyId: string,
  rows: Lead[],
  history: Map<number, AttemptHistory>,
): Promise<Map<number, Date | null>> {
  const latest = new Map<number, number>();
  const see = (id: number, v: unknown) => {
    const t = time(v);
    if (t != null && t > (latest.get(id) ?? 0)) latest.set(id, t);
  };
  for (const l of rows) {
    const id = Number(l.id);
    see(id, l.notes_at);
    see(id, l.whatsapp_sent_at);
    see(id, l.client_contact_at);
    const h = history.get(id);
    for (const e of [...(h?.results ?? []), ...(h?.dials ?? []), ...(h?.starts ?? [])]) {
      see(id, e && typeof e === 'object' && !(e instanceof Date) && 'at' in e ? e.at : e);
    }
  }
  const ids = [...new Set(rows.map((l) => Number(l.id)))];
  for (const part of chunks(ids, 500)) {
    const calls: any[] = await db.query(
      `SELECT lead_id, MAX(occurred_at) AS at, MAX(note_at) AS note_at FROM call_log_entries
        WHERE company_id = ? AND lead_id IN (${marks(part)}) GROUP BY lead_id`,
      [companyId, ...part],
    );
    for (const c of calls) {
      see(Number(c.lead_id), c.at == null ? null : Number(c.at)); // epoch milliseconds, as the phone sent it
      see(Number(c.lead_id), c.note_at);
    }
    const bookings: any[] = await db.query(
      `SELECT lead_id, MAX(COALESCE(contacted_at, created_at)) AS at FROM bookings
        WHERE company_id = ? AND lead_id IN (${marks(part)}) GROUP BY lead_id`,
      [companyId, ...part],
    );
    for (const b of bookings) see(Number(b.lead_id), b.at);
  }
  return new Map(ids.map((id) => [id, latest.has(id) ? new Date(latest.get(id)!) : null]));
}
