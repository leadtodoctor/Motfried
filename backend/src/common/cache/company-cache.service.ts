import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { REDIS_BASE, redisUrl } from './redis';

/** The longest any answer is kept, so also the longest a failed note of a write is worried about. */
export const MAX_TTL_SECONDS = 60;
/** An answer larger than this is not kept: reading it back would cost more than it saves. */
const MAX_BYTES = 2 * 1024 * 1024;
/** A slow Redis must never be what a request waits for: past this the database answers. */
const COMMAND_TIMEOUT_MS = 250;
const VERSION_SECONDS = 24 * 60 * 60;
const STATS_EVERY_MS = 10 * 60 * 1000;
/** Stands for every company: a write nobody signed in made (a public form), or one by the platform's admin. */
const EVERYONE = '*';

/**
 * Answers of the company's reads, kept in Redis for a few seconds. Each company has a version, changed by every write in
 * it, and an answer counts only while the versions it was read under still stand: a list is never shown as it was before a
 * status, a pull or a booking was saved. The time limit is only for what the clock itself changes (a call that falls due).
 * The version is read before the database is, so an answer that was being built while a write landed is already outdated.
 * With no Redis, or one that does not answer, every read goes to the database.
 */
@Injectable()
export class CompanyCache implements OnModuleDestroy {
  private readonly log = new Logger('Cache');
  private readonly redis: Redis | null;
  /** The same answer asked for twice at once is built once. */
  private readonly building = new Map<string, Promise<unknown>>();
  /** Companies whose last write could not be noted: nothing is read from the cache for them until older answers are gone. */
  private readonly distrusted = new Map<string, number>();
  private readonly stats = new Map<string, { hit: number; miss: number }>();
  private readonly timer?: NodeJS.Timeout;
  private down = false;

  constructor() {
    const url = redisUrl();
    this.redis = url ? new Redis(url, { ...REDIS_BASE, commandTimeout: COMMAND_TIMEOUT_MS, maxRetriesPerRequest: 0, enableOfflineQueue: false }) : null;
    if (!this.redis) return;
    this.redis.on('ready', () => { this.down = false; this.log.log('Redis connected'); });
    // one line when it goes, not one for every attempt to come back
    this.redis.on('error', (e) => { if (!this.down) this.log.warn(`Redis unavailable, reading from the database: ${e?.message ?? e}`); this.down = true; });
    this.timer = setInterval(() => this.report(), STATS_EVERY_MS);
    this.timer.unref();
  }

  get enabled() { return !!this.redis; }

  private versionKey(companyId: string) { return `cache:v:${companyId}`; }

  /** The answer under `key` for this company, from the cache or from `load`. `name` groups the hit counts in the log. */
  async read<T>(companyId: string, name: string, key: string, seconds: number, load: () => Promise<T>): Promise<T> {
    if (!this.redis || this.isDistrusted(companyId)) return load();
    const at = `cache:d:${companyId}:${name}:${key}`;
    let found: (string | null)[];
    try {
      found = await this.redis.mget(this.versionKey(EVERYONE), this.versionKey(companyId), at);
    } catch {
      return load();
    }
    const version = `${found[0] ?? ''}|${found[1] ?? ''}`;
    if (found[2]) {
      const cut = found[2].indexOf('\n');
      if (found[2].slice(0, cut) === version) {
        this.count(name, 'hit');
        return JSON.parse(found[2].slice(cut + 1));
      }
    }
    const flight = `${at}|${version}`;
    const running = this.building.get(flight) as Promise<T> | undefined;
    if (running) {
      this.count(name, 'hit');
      return running;
    }
    this.count(name, 'miss');
    const job = load();
    this.building.set(flight, job);
    try {
      const value = await job;
      const body = value === undefined ? undefined : JSON.stringify(value);
      if (body !== undefined && body.length <= MAX_BYTES) {
        // not awaited: the answer is ready, and keeping it is for the next one who asks
        this.redis.set(at, `${version}\n${body}`, 'EX', Math.min(seconds, MAX_TTL_SECONDS)).catch(() => undefined);
      }
      return value;
    } finally {
      this.building.delete(flight);
    }
  }

  /** Something of the company changed: every answer kept for it is outdated from now on. No company: everyone's is. */
  async changed(companyId?: string | null): Promise<void> {
    if (!this.redis) return;
    const who = companyId || EVERYONE;
    try {
      await this.redis.set(this.versionKey(who), randomUUID(), 'EX', VERSION_SECONDS);
    } catch {
      // longer than an answer lives: one still being built when this write landed is kept a little later than it
      this.distrusted.set(who, Date.now() + 2 * MAX_TTL_SECONDS * 1000);
    }
  }

  private isDistrusted(companyId: string) {
    for (const who of [companyId, EVERYONE]) {
      const until = this.distrusted.get(who);
      if (until === undefined) continue;
      if (until > Date.now()) return true;
      this.distrusted.delete(who);
    }
    return false;
  }

  private count(name: string, what: 'hit' | 'miss') {
    const s = this.stats.get(name) ?? { hit: 0, miss: 0 };
    s[what]++;
    this.stats.set(name, s);
  }

  /** How much each read was served from the cache, every ten minutes: the log says whether caching it is worth it. */
  private report() {
    if (!this.stats.size) return;
    this.log.log([...this.stats].map(([n, s]) => `${n} ${s.hit}/${s.hit + s.miss}`).join(', '));
    this.stats.clear();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    this.redis?.disconnect();
  }
}
