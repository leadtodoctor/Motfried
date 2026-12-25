import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { REDIS_BASE, redisUrl } from '../cache/redis';

const QUEUE = 'jobs';
/** Jobs mostly wait on somebody else's server (a model, the mail provider), so several run at once. */
const CONCURRENCY = 10;
const KEEP_FAILED_SECONDS = 60 * 60;

interface Handler {
  run: (data: any) => Promise<unknown>;
  /** The job is given up: its last try failed, or the server stopped in the middle of it twice. */
  gaveUp?: (data: any) => Promise<unknown>;
}

/**
 * Work a request starts and does not wait for. It is kept in Redis until it is done, so a deploy or a crash in the middle
 * does not lose it: the next process runs it again. With no Redis it runs here at once, as it did before there was a queue.
 * Data goes to Redis as it is: ids, never a password, a code or a link that signs someone in.
 */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Jobs');
  private readonly handlers = new Map<string, Handler>();
  private readonly redis: Redis | null = null;
  private readonly queue: Queue | null = null;
  private worker: Worker | null = null;
  private down = false;

  constructor() {
    const url = redisUrl();
    if (!url) return;
    this.redis = new Redis(url, { ...REDIS_BASE, maxRetriesPerRequest: 1 });
    this.queue = new Queue(QUEUE, { connection: this.redis });
    this.redis.on('error', (e) => this.lost(e));
    this.queue.on('error', (e) => this.lost(e));
  }

  /** Called by each service as it is built, so every handler is known before the first job is taken. */
  handle(name: string, run: Handler['run'], gaveUp?: Handler['gaveUp']) {
    this.handlers.set(name, { run, gaveUp });
  }

  onApplicationBootstrap() {
    const url = redisUrl();
    if (!url) return;
    this.worker = new Worker(
      QUEUE,
      (job) => {
        const h = this.handlers.get(job.name);
        if (!h) throw new Error(`no handler for ${job.name}`);
        return h.run(job.data);
      },
      { connection: { url, ...REDIS_BASE, maxRetriesPerRequest: null }, concurrency: CONCURRENCY },
    );
    this.worker.on('ready', () => { this.down = false; this.log.log('Queue ready'); });
    this.worker.on('error', (e) => this.lost(e));
    this.worker.on('failed', (job, e) => {
      this.log.warn(`${job?.name ?? 'job'} ${job?.id ?? ''} failed: ${e?.message ?? e}`);
      if (job?.finishedOn) void this.handlers.get(job.name)?.gaveUp?.(job.data).catch((x) => this.log.error(x?.message ?? x));
    });
  }

  /** Starts a job in the background. `attempts`: how many times it may be tried when it fails, each wait twice the last. */
  async add(name: string, data: unknown, opts: { attempts?: number; delayMs?: number } = {}): Promise<void> {
    // the queue itself would wait for a lost Redis to come back, and the request with it: the job runs here instead
    if (this.queue && this.redis?.status === 'ready') {
      try {
        await this.queue.add(name, data, {
          attempts: opts.attempts ?? 1, backoff: { type: 'exponential', delay: opts.delayMs ?? 15_000 },
          removeOnComplete: true, removeOnFail: { age: KEEP_FAILED_SECONDS },
        });
        return;
      } catch (e) {
        this.lost(e);
      }
    }
    void this.runHere(name, data);
  }

  private async runHere(name: string, data: unknown) {
    const h = this.handlers.get(name);
    try {
      await h?.run(data);
    } catch (e: any) {
      this.log.warn(`${name} failed: ${e?.message ?? e}`);
      await h?.gaveUp?.(data).catch((x) => this.log.error(x?.message ?? x));
    }
  }

  private lost(e: any) {
    if (!this.down) this.log.warn(`Redis unavailable, new jobs run without the queue: ${e?.message ?? e}`);
    this.down = true;
  }

  async onModuleDestroy() {
    await this.worker?.close().catch(() => undefined);
    if (this.redis?.status === 'ready') await this.queue?.close().catch(() => undefined);
    this.redis?.disconnect();
  }
}
