/**
 * Kept answers and background jobs on a real Redis (TEST_REDIS_URL, e.g. redis://127.0.0.1:6380): a repeated read is
 * served from the cache, a write anywhere in the company outdates it before its own answer leaves, nothing crosses a
 * company or a member, and a Redis that is gone changes nothing but the speed.
 */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import Redis from 'ioredis';
import { CompanyCache } from '../../src/common/cache/company-cache.service';
import { JobsService } from '../../src/common/queue/jobs.service';
import { Lead } from '../../src/domain/core/lead.entity';

const URL = process.env.TEST_REDIS_URL;
const until = async (ok: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
};

(URL ? describe : describe.skip)('Kept answers (Redis)', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let f: ReturnType<typeof mobileFixtures>;
  let redis: Redis;
  const ids: Record<string, any> = {};
  /** Changes a lead behind the API's back: a read that still shows the old name came from the cache. */
  const rename = (id: number, name: string) => h.db.getRepository(Lead).update({ id } as any, { name } as any);
  const names = async (who: string, url = '/mobile/leads') => (await h.get(who, url)).body.leads.map((l: any) => l.name).sort();

  beforeAll(async () => {
    redis = new Redis(URL!);
    await redis.flushdb();
    process.env.REDIS_URL = URL;
    h = await bootstrap({ reset: true, noThrottle: true });
    f = mobileFixtures(h);
    for (const co of ['A', 'B']) {
      const c = await h.mkCompany(`Cache ${co}`);
      ids[co] = c.id;
      await h.subscribe(c.id);
      ids[`doc${co}`] = await f.mkDoctor(c.id, 'د. كاش');
      ids[`camp${co}`] = await f.mkCampaign(c.id, ids[`doc${co}`]);
    }
    for (const [k, co, role] of [['rep1', 'A', 'sales'], ['rep2', 'A', 'sales'], ['admin', 'A', 'owner'], ['other', 'B', 'sales']]) {
      ids[k] = (await h.mkUser(k, `cache-${k}@t.test`, ids[co], role)).id;
      h.tokenFor(k, ids[k]);
    }
    const mk = async (co: string, rep: string, name: string) =>
      Number((await f.mkLead(ids[co], ids[`camp${co}`], name, { owner_user_id: ids[rep], claimed_at: new Date(), first_claimed_at: new Date() })).id);
    ids.l1 = await mk('A', 'rep1', 'one');
    ids.l2 = await mk('A', 'rep2', 'two');
    ids.l3 = await mk('B', 'other', 'three');
  });
  afterAll(async () => {
    await h?.app?.close();
    delete process.env.REDIS_URL;
    await redis?.quit();
  });

  it('answers a repeated read from the cache, each member with their own', async () => {
    expect(await names('rep1')).toEqual(['one']);
    expect(await names('rep2')).toEqual(['two']);
    expect(await names('other')).toEqual(['three']);
    await rename(ids.l1, 'one behind');
    expect(await names('rep1')).toEqual(['one']);
    // the same rows through another query are another question
    expect(await names('rep1', '/mobile/leads?order=newest')).toEqual(['one behind']);
    expect(await names('rep2')).toEqual(['two']);
  });

  it('gives the same body, dates included, from the cache as from the database', async () => {
    for (const url of ['/leads?limit=5', '/leads/counts', '/overview/day', '/bookings', '/campaigns', '/doctors', '/worksheet']) {
      const first = await h.get('admin', url);
      const second = await h.get('admin', url);
      expect([url, first.status]).toEqual([url, 200]);
      expect(second.body).toEqual(first.body);
      expect(second.headers['content-type']).toBe(first.headers['content-type']);
    }
  });

  it("outdates the company's answers with a write, for its author and its colleagues, and nobody else's", async () => {
    await names('rep2');
    await names('other');
    await rename(ids.l2, 'two behind');
    await rename(ids.l3, 'three behind');
    const res = await h.patch('rep1', `/mobile/leads/${ids.l1}`, { name: 'one saved' });
    expect(res.status).toBe(200);
    expect(await names('rep1')).toEqual(['one saved']);
    expect(await names('rep2')).toEqual(['two behind']);
    expect(await names('other')).toEqual(['three']);
  });

  it('a refused write outdates them too, and signing in or chatting does not', async () => {
    await names('rep1');
    await rename(ids.l1, 'x');
    await h.post('rep1', '/mobile/daily-stats', {});
    expect(await names('rep1')).toEqual(['one saved']);
    expect((await h.patch('rep1', '/mobile/leads/99999999', { name: 'no' })).status).toBeGreaterThanOrEqual(400);
    expect(await names('rep1')).toEqual(['x']);
  });

  it('refuses a member whose account was stopped, whatever is kept for them', async () => {
    await names('rep2');
    await h.db.query("UPDATE users SET status = 'suspended' WHERE id = ?", [ids.rep2]);
    expect((await h.get('rep2', '/mobile/leads')).status).toBe(401);
    await h.db.query("UPDATE users SET status = 'active' WHERE id = ?", [ids.rep2]);
  });

  it('does not keep an answer that was being built while a write landed', async () => {
    const cache = h.app.get(CompanyCache);
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let started = false;
    const old = cache.read(ids.A, 't', 'race', 30, async () => { started = true; await gate; return 'old'; });
    await until(() => started);
    await cache.changed(ids.A);
    release();
    expect(await old).toBe('old');
    expect(await cache.read(ids.A, 't', 'race', 30, async () => 'new')).toBe('new');
  });

  it('builds an answer asked for twice at once a single time, and keeps no failure', async () => {
    const cache = h.app.get(CompanyCache);
    let n = 0;
    const load = async () => { n++; await new Promise((r) => setTimeout(r, 100)); return n; };
    expect(await Promise.all([1, 2, 3].map(() => cache.read(ids.A, 't', 'once', 30, load)))).toEqual([1, 1, 1]);
    await expect(cache.read(ids.A, 't', 'bad', 30, async () => { throw new Error('db'); })).rejects.toThrow('db');
    expect(await cache.read(ids.A, 't', 'bad', 30, async () => 'fine')).toBe('fine');
  });

  it('puts a time limit on everything it keeps', async () => {
    const keys = await redis.keys('cache:*');
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) expect(await redis.ttl(k)).toBeGreaterThan(0);
  });

  it('runs a job again when it fails, and says when it gives it up', async () => {
    const jobs = h.app.get(JobsService);
    let tries = 0;
    const lost: any[] = [];
    jobs.handle('t.second', async () => { if (++tries < 2) throw new Error('not yet'); });
    jobs.handle('t.never', async () => { throw new Error('no'); }, async (d) => { lost.push(d); });
    await jobs.add('t.second', {}, { attempts: 3, delayMs: 50 });
    await jobs.add('t.never', { id: 7 }, { attempts: 2, delayMs: 50 });
    await until(() => tries === 2 && lost.length === 1);
    expect(lost).toEqual([{ id: 7 }]);
  });

  it('answers from the database, and still runs jobs, when Redis is unreachable', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:1';
    const cache = new CompanyCache();
    const jobs = new JobsService();
    let ran = 0;
    jobs.handle('t.here', async () => { ran++; });
    try {
      let n = 0;
      expect(await cache.read(ids.A, 't', 'down', 30, async () => ++n)).toBe(1);
      await cache.changed(ids.A);
      expect(await cache.read(ids.A, 't', 'down', 30, async () => ++n)).toBe(2);
      await jobs.add('t.here', {});
      await until(() => ran === 1);
    } finally {
      process.env.REDIS_URL = URL;
      cache.onModuleDestroy();
      await jobs.onModuleDestroy();
    }
  });
});
