import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CALL_RETENTION_KEY, CALL_RETENTION_LIMITS } from '../../modules/mobile/lifecycle/call-policy';

/**
 * Deletes, once an hour, the synced calls a company chose not to keep (سياسة المكالمات ← مدة الاحتفاظ): calls that matched
 * no lead and carry no recording, older than the company's number of days. A call with a lead is CRM evidence and stays.
 * The phone cannot upload a deleted call again (the sync refuses it). Off in tests (CALL_RETENTION_OFF, NODE_ENV=test).
 */
@Injectable()
export class CallLogRetentionJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('CallLogRetention');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  onModuleInit() {
    if (process.env.CALL_RETENTION_OFF || process.env.NODE_ENV === 'test') return;
    const tick = async () => {
      if (this.running) return;
      this.running = true;
      try {
        await this.sweepAll();
      } catch (e: any) {
        this.logger.warn(`sweep failed: ${e?.message ?? e}`);
      } finally {
        this.running = false;
      }
    };
    setTimeout(tick, 60_000).unref();
    this.timer = setInterval(tick, 60 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Every company with a retention set; returns how many calls went. */
  async sweepAll(now = Date.now()): Promise<number> {
    const rows: { company_id: string; value: string }[] = await this.ds.query('SELECT company_id, value FROM spec_company_settings WHERE `key` = ?', [CALL_RETENTION_KEY]);
    let total = 0;
    for (const r of rows) {
      const days = Number(r.value);
      if (!Number.isInteger(days) || days <= CALL_RETENTION_LIMITS.min || days > CALL_RETENTION_LIMITS.max) continue;
      total += await this.sweep(r.company_id, days, now);
    }
    return total;
  }

  async sweep(companyId: string, days: number, now = Date.now()): Promise<number> {
    const before = now - days * 86400000;
    let removed = 0;
    // in slices, so a first run on a big log never holds a long lock
    for (;;) {
      const res: any = await this.ds.query(
        `DELETE FROM call_log_entries
          WHERE company_id = ? AND lead_id IS NULL AND occurred_at < ?
            AND NOT EXISTS (SELECT 1 FROM call_recordings r WHERE r.company_id = call_log_entries.company_id AND r.user_id = call_log_entries.user_id AND r.device_call_id = call_log_entries.device_call_id)
          LIMIT 5000`,
        [companyId, before],
      );
      const n = Number(res?.affectedRows ?? 0);
      removed += n;
      if (n < 5000) break;
    }
    if (removed) this.logger.log(`company ${companyId}: deleted ${removed} calls with no lead older than ${days} days`);
    return removed;
  }
}
