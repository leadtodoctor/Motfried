import { MigrationInterface, QueryRunner } from 'typeorm';
import { cairoDay } from '../common/clock/cairo-clock';
import { REP_RETURN_REASON, WORKED_SINCE_CLAIM_SQL } from '../modules/mobile/claim/claim.constants';

/**
 * «إرجاع للنظام» put a silent lead back in the pool with nothing to keep it there for the day, so the next pull handed it
 * straight back (mid-chase leads go first), to the rep who had just returned it, as a lead "not called yet" that held
 * every later pull back («لديك 1 ليد لم تتصل بهم»). The rep's return is now a 'day_done' hand-over and keeps the lead out
 * of every pull until the next Cairo day (pullablePoolSql); "called" now counts every call since the claim, not only the
 * recorded outcomes (WORKED_SINCE_CLAIM_SQL). This migration:
 *
 *  1. indexes call_log_entries by lead, which the new "called" rule reads per held lead;
 *  2. renames the earlier «إرجاع للنظام» hand-overs ('returned' with the lead's attempts, from a rep to the pool; a
 *     manager's return and an account exit write 0 attempts) to 'day_done', so a lead returned earlier today stays
 *     out of today's pulls;
 *  3. puts back in the pool, for tomorrow, a lead stuck the way the person saw it: held now, pulled again today after
 *     its rep had returned it today, and not called since. Its chase is kept (first_claimed_at, its calls, its
 *     status); only owner and claimed_at go, and a 'day_done' hand-over from that rep records it.
 */
export class ReturnedLeadsWaitTomorrow1798400000000 implements MigrationInterface {
  name = 'ReturnedLeadsWaitTomorrow1798400000000';

  public async up(q: QueryRunner): Promise<void> {
    const idx: any[] = await q.query(
      "SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'call_log_entries' AND INDEX_NAME = 'IDX_call_log_lead'",
    );
    if (!idx.length) await q.query('CREATE INDEX `IDX_call_log_lead` ON `call_log_entries` (`company_id`, `lead_id`, `occurred_at`)');

    await q.query(
      "UPDATE lead_handovers SET reason = ? WHERE reason = 'returned' AND from_user_id IS NOT NULL AND to_user_id IS NULL AND attempts > 0",
      [REP_RETURN_REASON],
    );

    const today = cairoDay(new Date());
    const stuck: { id: number; company_id: string; rep: string; claimed_at: Date; returned_at: Date; attempts: number }[] = await q.query(
      `SELECT l.id, l.company_id, l.owner_user_id AS rep, l.claimed_at,
              (SELECT MAX(h.created_at) FROM lead_handovers h
                WHERE h.company_id = l.company_id AND h.lead_id = l.id AND h.reason = ? AND h.created_at <= l.claimed_at) AS returned_at,
              (SELECT h.attempts FROM lead_handovers h
                WHERE h.company_id = l.company_id AND h.lead_id = l.id AND h.reason = ? AND h.created_at <= l.claimed_at
                ORDER BY h.created_at DESC, h.id DESC LIMIT 1) AS attempts
         FROM leads l
        WHERE l.owner_user_id IS NOT NULL AND l.claimed_at IS NOT NULL AND l.status IN ('new','no_answer')
          AND l.whatsapp_sent_at IS NULL AND NOT ${WORKED_SINCE_CLAIM_SQL}`,
      [REP_RETURN_REASON, REP_RETURN_REASON],
    );
    for (const l of stuck) {
      if (!l.returned_at) continue;
      // returned and pulled again on the same Cairo day, and that day is today: tomorrow it is owed calls again, and
      // a lead pulled back on an earlier day is an ordinary held lead now
      if (cairoDay(new Date(l.claimed_at)) !== today || cairoDay(new Date(l.returned_at)) !== today) continue;
      const res: any = await q.query(
        'UPDATE leads SET first_claimed_at = COALESCE(first_claimed_at, claimed_at), owner_user_id = NULL, claimed_at = NULL WHERE company_id = ? AND id = ? AND owner_user_id = ?',
        [l.company_id, l.id, l.rep],
      );
      if (!(res.affectedRows ?? res.changedRows)) continue;
      await q.query('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts) VALUES (?,?,?,NULL,?,?)', [
        l.company_id, l.id, l.rep, REP_RETURN_REASON, Number(l.attempts) || 0,
      ]);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    // the hand-overs keep their truer reason and the returned leads are ordinary pool leads; only the index goes
    await q.query('DROP INDEX `IDX_call_log_lead` ON `call_log_entries`');
  }
}
