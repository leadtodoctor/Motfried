import { CallHandler, ExecutionContext, Injectable, NestInterceptor, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { from, Observable, switchMap, tap } from 'rxjs';
import { DataSource } from 'typeorm';
import { LiveService, OwnerChange } from './live.service';

/**
 * Writes that never touch a lead: chat, sign-in, billing, recordings, the phone's call-log upload and the like. Everything
 * else a company member changes (a lead's status or owner, a pull, a booking, a follow-up, a campaign, a sheet import, a
 * distribution) is announced, so the call center's lists follow without anyone pressing refresh.
 */
const NOT_LEADS =
  /^\/api\/(chat|auth|billing|billing-customers|payments|subscriptions|subscription-provider-refs|webhooks|platform-admin|plans|plan-prices|onboarding|health|app-release|recordings|mobile\/(chat|call-log|login|logout|me|daily-stats|crash-report|recordings|my\/feedback|my\/no-work|alerts))(\/|$)/;

/** The call-center app's own writes: a rep acts on the leads they hold (and pulls from the pools), nobody else's. */
const MOBILE = /^\/api\/mobile\//;
/** Writes that name their lead in the path. */
const LEAD_IN_PATH = /^\/api\/(?:mobile\/)?(?:leads|plan-leads)\/(\d+)(?:\/|$)/;
/** The dashboard's bulk edits name their leads in the body (`ids`). */
const BULK = /^\/api\/leads\/bulk-/;
/** More leads than this in one write: everyone refreshes, rather than one lookup of thousands. */
const MAX_IDS = 500;

const asId = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** The leads a write names: in its path, its body's leadId, or a bulk edit's ids. Null: too many to look up. */
export function leadIdsOf(path: string, body: any): number[] | null {
  const ids = new Set<number>();
  const m = LEAD_IN_PATH.exec(path);
  if (m) ids.add(Number(m[1]));
  for (const v of [body?.leadId, body?.lead_id]) {
    const id = asId(v);
    if (id) ids.add(id);
  }
  if (BULK.test(path) && Array.isArray(body?.ids)) {
    if (body.ids.length > MAX_IDS) return null;
    for (const v of body.ids) {
      const id = asId(v);
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

/**
 * After every successful write by a company member, tells the live sockets what may have changed (LiveService):
 * - a write that names its leads: the reps who held them before and hold them now (looked up on both sides of the write);
 * - another write from the app: only the pools' counts (a rep's write touches their own leads, which their app shows);
 * - another write from the dashboard: every phone of the company refreshes, as before.
 */
@Injectable()
export class LiveChangesInterceptor implements NestInterceptor {
  constructor(private readonly live: LiveService, @Optional() @InjectDataSource() private readonly ds?: DataSource) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const method = String(req.method ?? 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next.handle();
    const path = String(req.originalUrl ?? req.url ?? '').split('?')[0];
    if (NOT_LEADS.test(path)) return next.handle();
    const reason = `${method} ${path.replace(/^\/api/, '').replace(/\/\d+(?=\/|$)/g, '/:id')}`;
    const ids = leadIdsOf(path, req.body);
    const mobile = MOBILE.test(path);

    // the guards have put the principal on the request before any interceptor runs
    const companyId = req.user?.company_id as string | null | undefined;
    if (!companyId || !ids?.length || !this.ds) {
      return next.handle().pipe(
        tap(() => {
          const u = req.user;
          if (!u?.company_id) return;
          if (mobile && ids) this.live.poolMayHaveChanged(u.company_id, reason, u.id);
          else this.live.leadsChanged(u.company_id, reason, u.id);
        }),
      );
    }
    return from(this.owners(companyId, ids)).pipe(
      switchMap((before) =>
        next.handle().pipe(
          tap(() => {
            const by = req.user?.id as string | undefined;
            void this.owners(companyId, ids).then((after) => {
              if (!before || !after) return this.live.leadsChanged(companyId, reason, by);
              const changes: OwnerChange[] = ids.map((id) => ({ id, before: before.get(id), after: after.get(id) }));
              this.live.leadsTouched(companyId, reason, by, changes);
            });
          }),
        ),
      ),
    );
  }

  /** Who holds each lead now (null: in the pool); null when the lookup failed. */
  private async owners(companyId: string, ids: number[]): Promise<Map<number, string | null> | null> {
    try {
      const rows: { id: number; owner: string | null }[] = await this.ds!.query(
        `SELECT id, owner_user_id AS owner FROM leads WHERE company_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
        [companyId, ...ids],
      );
      return new Map(rows.map((r) => [Number(r.id), r.owner ?? null]));
    } catch {
      return null;
    }
  }
}

export const LIVE_NOT_LEADS = NOT_LEADS;
