import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { LiveService } from './live.service';

/**
 * Writes that never touch a lead: chat, sign-in, billing, recordings, the phone's call-log upload and the like. Everything
 * else a company member changes (a lead's status or owner, a pull, a booking, a follow-up, a campaign, a sheet import, a
 * distribution) is announced, so the call center's lists follow without anyone pressing refresh.
 */
const NOT_LEADS =
  /^\/api\/(chat|auth|billing|billing-customers|payments|subscriptions|subscription-provider-refs|webhooks|platform-admin|plans|plan-prices|onboarding|health|app-release|recordings|mobile\/(chat|call-log|login|logout|me|daily-stats|crash-report|recordings|my\/feedback|my\/no-work|alerts))(\/|$)/;

/** After every successful write by a company member, tells that company's live sockets that its leads may have changed. */
@Injectable()
export class LiveChangesInterceptor implements NestInterceptor {
  constructor(private readonly live: LiveService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    const method = String(req.method ?? 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next.handle();
    const path = String(req.originalUrl ?? req.url ?? '').split('?')[0];
    if (NOT_LEADS.test(path)) return next.handle();
    return next.handle().pipe(
      tap(() => {
        // read after the handler: the guards have put the principal on the request by then
        const companyId = req.user?.company_id as string | null | undefined;
        if (companyId) this.live.leadsChanged(companyId, `${method} ${path.replace(/^\/api/, '').replace(/\/\d+(?=\/|$)/g, '/:id')}`);
      }),
    );
  }
}

export const LIVE_NOT_LEADS = NOT_LEADS;
