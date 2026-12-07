import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { cairoDateTime, cairoWallStamp } from '../../common/clock/cairo-clock';

/** "2026-11-05 16:30" from a stored wall time ("2026-11-05 16:30:00", "2026-11-05T16:30"), or null. */
export function wallKey(v: unknown): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(String(v ?? '').trim());
  return m ? `${m[1]} ${m[2]}` : null;
}

/**
 * Which visit time a booking should hold, given the instant it holds now and the wall time its own story last wrote
 * (the «booked» event, or the latest move). Null when it is right already.
 *
 * The original app kept visit times as the Cairo wall time typed, and the import stored that text as UTC: such a booking
 * reads, in UTC, exactly the wall time its story says, and in Cairo two (or three) hours later. A booking made or moved
 * in this system reads its story's wall time in Cairo. So only the first kind is corrected, and a corrected one is never
 * touched again: running this twice changes nothing.
 */
export function correctedVisit(at: Date, storyWall: string | null): Date | null {
  if (!storyWall || Number.isNaN(at.getTime())) return null;
  const asUtc = at.toISOString().slice(0, 16).replace('T', ' ');
  const asCairo = cairoWallStamp(at).slice(0, 16);
  if (asUtc !== storyWall || asCairo === storyWall) return null;
  const fixed = cairoDateTime(storyWall.slice(0, 10), storyWall.slice(11, 16));
  return Number.isNaN(fixed.getTime()) ? null : fixed;
}

/**
 * Puts right, once the server is up, the visit times of bookings brought over from the original app (see correctedVisit).
 * Decided booking by booking from its own story, whatever company or date it belongs to; LEGACY_VISIT_FIX=off skips it.
 */
@Injectable()
export class LegacyVisitTimesJob implements OnApplicationBootstrap {
  private readonly log = new Logger('LegacyVisitTimes');
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test' || process.env.LEGACY_VISIT_FIX === 'off') return;
    setTimeout(() => void this.run().catch((e) => this.log.error(e?.message ?? e)), 15_000).unref?.();
  }

  async run() {
    const rows: { id: number; companyId: string; at: Date | string; detail: string | null }[] = await this.ds.query(
      `SELECT b.id, b.company_id AS companyId, b.scheduled_for AS at,
              (SELECT e.detail FROM booking_events e
                WHERE e.company_id = b.company_id AND e.booking_id = b.id AND e.detail IS NOT NULL
                  AND e.kind IN ('booked', 'rescheduled', 'reminder_rescheduled')
                ORDER BY e.id DESC LIMIT 1) AS detail
         FROM bookings b`,
    );
    let fixed = 0;
    let unknown = 0;
    for (const r of rows) {
      let wall: string | null = null;
      try {
        const d = r.detail ? JSON.parse(r.detail) : null;
        wall = wallKey(d?.to ?? d?.scheduledFor);
      } catch {
        wall = null;
      }
      if (!wall) { unknown++; continue; }
      const at = r.at instanceof Date ? r.at : new Date(`${String(r.at).replace(' ', 'T')}Z`);
      const next = correctedVisit(at, wall);
      if (!next) continue;
      await this.ds.query('UPDATE bookings SET scheduled_for = ? WHERE company_id = ? AND id = ?', [next, r.companyId, r.id]);
      fixed++;
    }
    this.log.log(`visit times checked: ${rows.length}, corrected: ${fixed}, without a recorded time: ${unknown}`);
    return { checked: rows.length, fixed, unknown };
  }
}
