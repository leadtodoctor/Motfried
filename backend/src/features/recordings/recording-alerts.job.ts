import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

/** The dialer may still be writing the file, and the app uploads when the rep is back in it. */
export const ALERT_GRACE_MS = 20 * 60_000;
/** Only recent calls: older ones were never expected to have a recording on the server. */
export const ALERT_LOOKBACK_MS = 2 * 86400_000;
/** How close a recording's start must be to the call's start to count as that call's. */
const SAME_CALL_MS = 2 * 60_000;

/**
 * Every few minutes: an answered call (outgoing or incoming, with talk time) between a Setter and one of the company's
 * leads that ended more than 20 minutes ago, made by a Setter who accepted the recording notice, and with no recording
 * on the server, becomes an alert for the CRM Admin («لم تُسجَّل المكالمة أو لم تُرفع»). When the recording arrives later
 * the alert closes by itself. The call log the app syncs is the proof a call happened, so nothing the app claims about
 * a recording is trusted. A company that switched «تسجيل المكالمات» off in its settings records no calls, so its calls
 * raise no alert.
 */
@Injectable()
export class RecordingAlertsJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RecordingAlertsJob.name);
  private timer?: NodeJS.Timeout;

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return; // tests call scan() themselves
    const tick = async () => {
      try {
        await this.scan();
      } catch (e: any) {
        this.logger.error(`recording alerts scan failed: ${e?.message}`);
      }
    };
    setTimeout(tick, 90_000).unref();
    this.timer = setInterval(tick, 5 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Opens the alerts that are due and closes the ones whose recording has arrived; returns how many opened. */
  async scan(now = Date.now()): Promise<{ opened: number; closed: number }> {
    const opened: any = await this.ds.query(
      `INSERT IGNORE INTO recording_alerts (company_id, user_id, lead_id, call_log_id, device_call_id, phone_number, occurred_at, duration_seconds)
       SELECT e.company_id, e.user_id, e.lead_id, e.id, e.device_call_id, e.phone_number, e.occurred_at, e.duration_seconds
         FROM call_log_entries e
         JOIN users u ON u.id = e.user_id AND u.recording_consent_at IS NOT NULL
         JOIN company_memberships m ON m.user_id = e.user_id AND m.company_id = e.company_id AND m.role = 'sales'
         JOIN companies c ON c.id = e.company_id
        WHERE COALESCE(JSON_UNQUOTE(JSON_EXTRACT(c.features, '$.call_recording')), 'true') <> 'false'
          AND e.lead_id IS NOT NULL AND e.duration_seconds > 0 AND e.direction IN ('outbound', 'inbound')
          AND e.occurred_at >= ? AND e.occurred_at + e.duration_seconds * 1000 <= ?
          AND e.occurred_at >= UNIX_TIMESTAMP(u.recording_consent_at) * 1000
          AND NOT EXISTS (SELECT 1 FROM call_recordings r
                           WHERE r.company_id = e.company_id AND r.user_id = e.user_id
                             AND (r.device_call_id = e.device_call_id OR (r.lead_id = e.lead_id AND ABS(r.occurred_at - e.occurred_at) <= ?)))
          AND NOT EXISTS (SELECT 1 FROM recording_alerts a WHERE a.call_log_id = e.id)`,
      [now - ALERT_LOOKBACK_MS, now - ALERT_GRACE_MS, SAME_CALL_MS],
    );
    const closed: any = await this.ds.query(
      `UPDATE recording_alerts a SET a.resolved_at = NOW(3)
        WHERE a.resolved_at IS NULL
          AND EXISTS (SELECT 1 FROM call_recordings r
                       WHERE r.company_id = a.company_id AND r.user_id = a.user_id
                         AND (r.device_call_id = a.device_call_id OR (r.lead_id = a.lead_id AND ABS(r.occurred_at - a.occurred_at) <= ?)))`,
      [SAME_CALL_MS],
    );
    const o = Number(opened?.affectedRows ?? 0);
    const c = Number(closed?.affectedRows ?? 0);
    if (o || c) this.logger.log(`recording alerts: ${o} opened, ${c} closed`);
    return { opened: o, closed: c };
  }
}
