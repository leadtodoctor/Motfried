-- Leads that became «متابعة لاحقة» only because they were opened / brought back from «سجل الليدز» (reopen),
-- before the fix in 1.0.82. READ-ONLY: a SELECT, nothing is changed.
--
-- How a wrong switch is recognised:
--   * POST /leads/:id/reopen wrote one call_results row: kind = 'manual', outcome = 'follow_up', status_id NULL,
--     client_request_id NULL, and stamped leads.client_contact_via = 'callback', client_contact_at = that moment.
--     (A follow-up the rep really chose carries a status_id / client_request_id, or is kind 'lead'.)
--   * The lead is still follow_up and nothing was recorded on it after the reopen (no call result, no booking):
--     the rep never made a choice of their own.
-- The status it had before: the last result recorded on it before the reopen (an examined / no-show visit is a
-- 'manual' result 'examined' / 'no_show' written by the attendance step), shown as previous_outcome.
SELECT
  l.company_id,
  l.id                AS lead_id,
  l.name,
  l.phone,
  l.status            AS status_now,
  l.owner_user_id,
  cr.created_at       AS reopened_at,
  cr.user_id          AS reopened_by,
  (SELECT p.outcome FROM call_results p
     WHERE p.company_id = l.company_id AND p.lead_id = l.id AND p.id <> cr.id AND p.created_at <= cr.created_at
       AND p.outcome NOT LIKE 'reminder\_%'
     ORDER BY p.created_at DESC, p.id DESC LIMIT 1)              AS previous_outcome,
  (SELECT b.status FROM bookings b
     WHERE b.company_id = l.company_id AND b.lead_id = l.id AND b.created_at <= cr.created_at
     ORDER BY b.created_at DESC, b.id DESC LIMIT 1)              AS last_booking_status
FROM leads l
JOIN call_results cr
  ON cr.company_id = l.company_id AND cr.lead_id = l.id
 AND cr.kind = 'manual' AND cr.outcome = 'follow_up'
 AND cr.status_id IS NULL AND cr.client_request_id IS NULL
 AND l.client_contact_via = 'callback'
 AND ABS(TIMESTAMPDIFF(SECOND, cr.created_at, l.client_contact_at)) <= 5   -- the latest reopen of that lead
WHERE l.status = 'follow_up'
  AND NOT EXISTS (SELECT 1 FROM call_results x WHERE x.company_id = l.company_id AND x.lead_id = l.id
                    AND x.created_at > DATE_ADD(cr.created_at, INTERVAL 5 SECOND))
  AND NOT EXISTS (SELECT 1 FROM bookings y WHERE y.company_id = l.company_id AND y.lead_id = l.id
                    AND y.created_at > DATE_ADD(cr.created_at, INTERVAL 5 SECOND))
ORDER BY l.company_id, cr.created_at DESC;

-- Restoring (NOT run, for review only): set leads.status back to previous_outcome where it is a lead status
-- ('examined', 'no_show', 'not_interested', 'unreachable', 'won', …), or to 'examined' / 'no_show' when
-- last_booking_status says the visit was examined / missed; rows where both are empty need a look by hand.
-- The old reopen rows can be relabelled so the timeline stops saying «متابعة لاحقة»:
--   UPDATE call_results SET outcome = 'reopened' WHERE id IN (<cr ids from above>);
