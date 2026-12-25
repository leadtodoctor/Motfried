import { applyDecorators, CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata, UseInterceptors } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'crypto';
import { catchError, from, lastValueFrom, Observable, switchMap, throwError } from 'rxjs';
import { CompanyCache } from './company-cache.service';

const CACHED_READ_KEY = 'cachedRead';

/**
 * Keeps a GET's answer for `seconds` (CompanyCache), for the member who asked and nobody else: the key is their company,
 * their id, the path and the query. The guards run before it on every request, so signing out, a suspended account, a
 * permission taken away or a lapsed subscription is refused as always.
 */
export const CachedRead = (seconds: number) => applyDecorators(SetMetadata(CACHED_READ_KEY, seconds), UseInterceptors(CachedReadInterceptor));

/** The same question written in another order is the same question. */
export function readKey(userId: string, url: string): string {
  const [path, query = ''] = url.split('?');
  const params = [...new URLSearchParams(query)].map(([k, v]) => `${k}=${v}`).sort();
  return `${userId}:${createHash('sha1').update(JSON.stringify([path, params])).digest('hex')}`;
}

@Injectable()
export class CachedReadInterceptor implements NestInterceptor {
  constructor(private readonly cache: CompanyCache, private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const seconds = this.reflector.get<number>(CACHED_READ_KEY, context.getHandler());
    const req = context.switchToHttp().getRequest();
    const u = req.user;
    if (!seconds || !this.cache.enabled || req.method !== 'GET' || !u?.company_id || !u?.id) return next.handle();
    const name = `${context.getClass().name.replace('Controller', '')}.${context.getHandler().name}`;
    return from(this.cache.read(u.company_id, name, readKey(u.id, String(req.originalUrl ?? req.url)), seconds, () => lastValueFrom(next.handle())));
  }
}

/** Writes no kept answer shows: chat, signing in, the phone's own counters, and a question sent as a POST. */
const NOT_SHOWN = /^\/api\/(auth|chat|mobile\/(chat|login|logout|daily-stats|device-status|crash-report|call-log\/lead-numbers))(\/|$)/;

/**
 * After every write, and before its answer leaves, what was kept for the company is outdated, so whoever made the change
 * reads it back at once. A write that failed counts too: part of it may have been saved.
 */
@Injectable()
export class CacheChangesInterceptor implements NestInterceptor {
  constructor(private readonly cache: CompanyCache) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http' || !this.cache.enabled) return next.handle();
    const req = context.switchToHttp().getRequest();
    if (['GET', 'HEAD', 'OPTIONS'].includes(String(req.method).toUpperCase())) return next.handle();
    if (NOT_SHOWN.test(String(req.originalUrl ?? req.url ?? '').split('?')[0])) return next.handle();
    const changed = () => from(this.cache.changed(req.user?.company_id));
    return next.handle().pipe(
      switchMap((data) => changed().pipe(switchMap(() => [data]))),
      catchError((e) => changed().pipe(switchMap(() => throwError(() => e)))),
    );
  }
}
