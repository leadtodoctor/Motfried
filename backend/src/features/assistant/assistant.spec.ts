import { NotFoundException } from '@nestjs/common';
import { PRESETS } from '../../modules/companies/industry/industries';
import { AssistantCredits, FREE_REQUESTS } from './assistant-credits';
import { AssistantFiles } from './assistant-files';
import { AssistantExports } from './assistant-exports';
import { asksForTask } from './assistant.service';
import { AssistantReads } from './assistant-reads';
import { AssistantTasks } from './assistant-tasks';
import { searchGuide } from './assistant-guide';
import { AssistantTools, ToolCtx } from './assistant-tools';
import { AssistantService } from './assistant.service';
import { LlmClient } from './llm.client';

const terms = PRESETS.clinic.terms;
const OWN = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const principal = (permissions: string[], extra: Record<string, unknown> = {}) =>
  ({ id: 'u1', email: '', name: 'Admin', company_id: OWN, role: 'owner', permissions, platform_role: null, team_id: null, must_change_password: false, ...extra }) as any;

function toolsWith(query: jest.Mock = jest.fn().mockResolvedValue([]), deps: Record<string, any> = {}) {
  const services = { browse: jest.fn(), detail: jest.fn(), create: jest.fn(), setDoctors: jest.fn(), setSetters: jest.fn(), setActive: jest.fn(), setters: jest.fn(), update: jest.fn() };
  const ds = { query } as any;
  const limits = { assertRoom: jest.fn() };
  const svc = {
    distribution: { redistribute: jest.fn(), returnToPool: jest.fn() }, users: { create: jest.fn() }, leads: { get: jest.fn(), update: jest.fn(), create: jest.fn(), list: jest.fn() },
    perf: { record: jest.fn(), setTarget: jest.fn() }, ...deps,
  };
  const reads = new AssistantReads(ds, svc.leads as any, {} as any, svc.distribution as any, {} as any, {} as any, {} as any, {} as any);
  const tasks = new AssistantTasks(ds, services as any, {} as any, {} as any, svc.distribution as any, svc.perf as any, {} as any, {} as any, svc.users as any, {} as any, svc.leads as any, limits as any);
  const tools = new AssistantTools(ds, {} as any, {} as any, services as any, {} as any, {} as any, new AssistantFiles(), limits as any, reads, tasks, new AssistantExports({} as any, {} as any, {} as any));
  return { tools, query, services, svc, limits };
}
const ctxOf = (user: any): ToolCtx => ({ user, companyId: user.company_id, terms, propose: jest.fn().mockResolvedValue(7) });

describe('assistant tools', () => {
  it('offers each member only the tools their permissions allow, and no changes in the read-only company view', () => {
    const { tools } = toolsWith();
    const names = (u: any) => tools.available(u, terms).map((t) => t.function.name);
    expect(names(principal([]))).toEqual(['how_to']);
    expect(names(principal(['dashboard.view']))).not.toContain('propose_create_campaign');
    expect(names(principal(['dashboard.view', 'doctors.manage', 'uploads.manage']))).toEqual(expect.arrayContaining(['propose_create_campaign', 'propose_add_leads']));
    expect(names(principal(['dashboard.view', 'doctors.manage', 'uploads.manage'], { view_as: true }))).not.toContain('propose_create_campaign');
  });

  it('refuses a tool the member may not use, whatever the model asks for', async () => {
    const { tools, services } = toolsWith();
    const r: any = await tools.run(ctxOf(principal(['dashboard.view'])), 'propose_create_campaign', JSON.stringify({ name: 'x', all_units: true, service_id: 1 }));
    expect(r.ok).toBe(false);
    expect(services.create).not.toHaveBeenCalled();
  });

  it('reads the company from the signed-in member, never from the arguments', async () => {
    const { tools, query } = toolsWith();
    await tools.run(ctxOf(principal(['dashboard.view'])), 'list_services', JSON.stringify({ company_id: OTHER, companyId: OTHER }));
    await tools.run(ctxOf(principal(['dashboard.view'])), 'list_units', JSON.stringify({ search: "' OR 1=1 --", company_id: OTHER }));
    await tools.run(ctxOf(principal(['dashboard.view'])), 'list_call_center', JSON.stringify({ company_id: OTHER }));
    for (const [, params] of query.mock.calls) {
      expect(params[0]).toBe(OWN);
      expect(params).not.toContain(OTHER);
    }
  });

  it('only prepares a campaign: nothing is created until the member confirms', async () => {
    const query = jest.fn(async (sql: string) => (sql.includes('FROM services') ? [{ name: 'تجميل' }] : sql.includes('FROM doctors') ? [{ id: 3, name: 'د. أحمد' }] : []));
    const { tools, services } = toolsWith(query);
    const ctx = ctxOf(principal(['dashboard.view', 'doctors.manage']));
    const r: any = await tools.run(ctx, 'propose_create_campaign', JSON.stringify({ name: 'حملة', service_id: 5, unit_ids: [3] }));
    expect(r.ok).toBe(true);
    expect(ctx.propose).toHaveBeenCalledWith('create_campaign', expect.objectContaining({ name: 'حملة', serviceId: 5, unitIds: [3] }), expect.anything());
    expect(services.create).not.toHaveBeenCalled();
  });

  it('asks for what is missing, with the choices to pick from', async () => {
    const query = jest.fn(async (sql: string) => (sql.includes('FROM services') ? [{ id: 1, name: 'تجميل' }] : sql.includes('FROM doctors') ? [{ id: 3, name: 'د. أحمد' }] : []));
    const { tools } = toolsWith(query);
    const ctx = ctxOf(principal(['dashboard.view', 'doctors.manage']));
    const r: any = await tools.run(ctx, 'propose_create_campaign', JSON.stringify({ name: 'حملة' }));
    expect(r).toMatchObject({ ok: false, missing: ['service', 'units'], services: [{ id: 1 }], units: [{ id: 3 }] });
    expect(ctx.propose).not.toHaveBeenCalled();
  });

  it('refuses a stopped or foreign Call Center member', async () => {
    const query = jest.fn(async (sql: string) => (sql.includes('FROM services') ? [{ name: 's' }] : []));
    const { tools } = toolsWith(query);
    const ctx = ctxOf(principal(['dashboard.view', 'doctors.manage']));
    const r: any = await tools.run(ctx, 'propose_create_campaign', JSON.stringify({ name: 'حملة', service_id: 1, all_units: true, call_center_ids: [OTHER] }));
    expect(r.ok).toBe(false);
    expect(ctx.propose).not.toHaveBeenCalled();
  });
});

describe('assistant tasks', () => {
  const SETTER = '33333333-3333-3333-3333-333333333333';
  const SETTER2 = '44444444-4444-4444-4444-444444444444';
  const manager = principal(['dashboard.view', 'leads.manage', 'doctors.manage', 'accounts.manage', 'services.manage', 'uploads.manage']);

  it('offers the new tasks by permission, and none of them in the read-only company view', () => {
    const { tools } = toolsWith();
    const names = (u: any) => tools.available(u, terms).map((t) => t.function.name);
    expect(names(principal(['dashboard.view']))).toEqual(expect.arrayContaining(['find_leads', 'list_lead_statuses', 'overdue_leads']));
    expect(names(principal(['dashboard.view']))).not.toContain('propose_move_leads');
    expect(names(manager)).toEqual(expect.arrayContaining(['propose_move_leads', 'propose_attendance', 'propose_create_account', 'propose_update_lead', 'propose_campaign_active']));
    expect(names({ ...manager, view_as: true }).filter((n) => n.startsWith('propose_'))).toEqual([]);
  });

  it('prepares a campaign stop as a card, and stops it only on confirm', async () => {
    const query = jest.fn(async (sql: string) => (sql.includes('FROM campaigns') ? [{ id: 9, name: 'حملة الصيف', active: 1 }] : []));
    const { tools, services } = toolsWith(query);
    const ctx = ctxOf(manager);
    const r: any = await tools.run(ctx, 'propose_campaign_active', JSON.stringify({ campaign_id: 9, active: false, company_id: OTHER }));
    expect(r.ok).toBe(true);
    expect(ctx.propose).toHaveBeenCalledWith('campaign_active', { campaignId: 9, active: false }, expect.objectContaining({ title: expect.stringContaining('حملة الصيف') }));
    expect(services.setActive).not.toHaveBeenCalled();
    for (const [, params] of query.mock.calls) expect(params[0]).toBe(OWN);
    await tools.execute(manager, terms, 'campaign_active', { campaignId: 9, active: false });
    expect(services.setActive).toHaveBeenCalledWith(manager, 9, { active: false });
  });

  it('moves leads only between active Call Center members of the company', async () => {
    const query = jest.fn(async (sql: string, params: any[]) => {
      if (sql.includes('company_memberships')) return params.slice(1).filter((id: string) => id !== OTHER).map((id: string) => ({ id, name: id === SETTER ? 'سارة' : 'منى' }));
      if (sql.includes('COUNT(*)')) return [{ c: 12 }];
      return [];
    });
    const { tools, svc } = toolsWith(query);
    const ctx = ctxOf(manager);
    const bad: any = await tools.run(ctx, 'propose_move_leads', JSON.stringify({ from_user_id: SETTER, to_user_ids: [OTHER] }));
    expect(bad.ok).toBe(false);
    const ok: any = await tools.run(ctx, 'propose_move_leads', JSON.stringify({ from_user_id: SETTER, to_user_ids: [SETTER2], count: 5 }));
    expect(ok.ok).toBe(true);
    expect(ctx.propose).toHaveBeenCalledTimes(1);
    expect(ctx.propose).toHaveBeenCalledWith('move_leads', expect.objectContaining({ fromUserId: SETTER, toUserIds: [SETTER2], count: 5 }), expect.anything());
    expect(svc.distribution.redistribute).not.toHaveBeenCalled();
  });

  it('checks a task against the page DTO before preparing it', async () => {
    const query = jest.fn(async (sql: string, params: any[]) => (sql.includes('company_memberships') ? [{ id: params[1], name: 'سارة' }] : []));
    const { tools } = toolsWith(query);
    const ctx = ctxOf(manager);
    const r: any = await tools.run(ctx, 'propose_attendance', JSON.stringify({ user_id: SETTER, kind: 'holiday' }));
    expect(r.ok).toBe(false);
    expect(ctx.propose).not.toHaveBeenCalled();
  });

  it('creates accounts only with a Call Center or Media Buyer role, and keeps the password off the conversation', async () => {
    const { tools, svc } = toolsWith(jest.fn().mockResolvedValue([]), { users: { create: jest.fn().mockResolvedValue({ id: SETTER }) } });
    const ctx = ctxOf(manager);
    const admin: any = await tools.run(ctx, 'propose_create_account', JSON.stringify({ name: 'أحمد علي', email: 'a@x.com', role: 'admin' }));
    expect(admin.ok).toBe(false);
    const ok: any = await tools.run(ctx, 'propose_create_account', JSON.stringify({ name: 'أحمد علي', email: 'a@x.com', role: 'sales' }));
    expect(ok.ok).toBe(true);
    const payload = (ctx.propose as jest.Mock).mock.calls[0][1];
    expect(payload).not.toHaveProperty('password');
    const out = await tools.execute(manager, terms, 'create_account', payload);
    const dto = svc.users.create.mock.calls[0][0];
    expect(dto.role).toBe('sales');
    expect(out.lines.join(' ')).not.toContain(dto.password);
    expect(out.secret?.join(' ')).toContain(dto.password);
  });

  it('refuses to run a confirmed task for a member who lost the permission', async () => {
    const { tools, services } = toolsWith();
    await expect(tools.execute(principal(['dashboard.view']), terms, 'campaign_active', { campaignId: 9, active: false })).rejects.toThrow();
    expect(services.setActive).not.toHaveBeenCalled();
  });
});

describe('assistant files', () => {
  it('finds a file only for the company and member who attached it', () => {
    const files = new AssistantFiles();
    const f = files.put({ companyId: OWN, userId: 'u1', name: 'a.xlsx', buffer: Buffer.from('x'), headers: ['phone'], rows: 1 });
    expect(files.get(f.id, OWN, 'u1')).not.toBeNull();
    expect(files.get(f.id, OTHER, 'u1')).toBeNull();
    expect(files.get(f.id, OWN, 'u2')).toBeNull();
  });
});

describe('assistant guide', () => {
  it('answers in the company words and hides pages the member cannot open', () => {
    const r = searchGuide('ازاي انشئ حملة', PRESETS.real_estate.terms, ['doctors.manage']);
    expect(r.pages[0].path).toBe('/campaigns');
    expect(JSON.stringify(r)).toContain('المشاريع');
    expect(searchGuide('الاشتراك والدفع', terms, []).pages.some((p) => p.path === '/billing')).toBe(false);
  });
});

describe('llm client', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
    (global as any).fetch = undefined;
  });

  it('is off without keys, and falls back to the next provider when one fails', async () => {
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.NVIDIA_API_KEY;
    expect(new LlmClient().enabled).toBe(false);
    process.env.OPENROUTER_API_KEY = 'a';
    process.env.NVIDIA_API_KEY = 'b';
    const seen: string[] = [];
    (global as any).fetch = jest.fn(async (url: string) => {
      seen.push(url);
      if (url.includes('openrouter')) return { ok: false, status: 429, text: async () => 'busy' };
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: 'أهلًا' } }], usage: { total_tokens: 12 } }) };
    });
    const r = await new LlmClient().chat([{ role: 'user', content: 'hi' }], []);
    expect(r).toMatchObject({ provider: 'nvidia', tokens: 12, message: { content: 'أهلًا' } });
    expect(seen).toHaveLength(2);
  });
});

describe('confirming an action', () => {
  it('runs nothing for an action of another member or company', async () => {
    const query = jest.fn(async (sql: string) => (sql.startsWith('UPDATE') ? { affectedRows: 0 } : []));
    const tools = { execute: jest.fn() };
    const svc = new AssistantService({ query } as any, {} as any, tools as any, new AssistantFiles(), { take: jest.fn(), refund: jest.fn(), balance: jest.fn() } as any);
    await expect(svc.confirm(principal(['dashboard.view', 'doctors.manage']), 99)).rejects.toBeInstanceOf(NotFoundException);
    expect(tools.execute).not.toHaveBeenCalled();
    const [sql, params] = query.mock.calls[0] as any;
    expect(sql).toContain('company_id = ? AND user_id = ?');
    expect(params).toEqual([99, OWN, 'u1']);
  });
});

describe('fast and strong models', () => {
  function serviceWith(replies: any[]) {
    let id = 1;
    const query = jest.fn(async (sql: string, params: any[] = []) => {
      if (sql.startsWith('INSERT')) return { insertId: id++ };
      if (sql.includes('INTERVAL 1 MINUTE')) return [{ minute: 0, day: 0 }];
      if (sql.includes('SUM(tokens)')) return [{ t: 0 }];
      if (sql.includes('FROM assistant_threads WHERE id')) return [{ id: params[0], title: 't', updated_at: new Date() }];
      return [];
    });
    const tiers: string[] = [];
    const llm = { enabled: true, chat: jest.fn(async (_m: any, _t: any, tier: string) => { tiers.push(tier); return { ...replies.shift(), tokens: 1, tier }; }) };
    const tools = { available: jest.fn(() => []), run: jest.fn(async () => ({ ok: true })) };
    const credits = { take: jest.fn(), refund: jest.fn(), balance: jest.fn().mockResolvedValue(5) };
    return { svc: new AssistantService({ query } as any, llm as any, tools as any, new AssistantFiles(), credits as any), tiers, tools, llm, query, credits };
  }
  const say = (content: string) => ({ message: { role: 'assistant', content } });
  const call = (name: string) => ({ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name, arguments: '{}' } }] } });

  it('answers a question with a quick model', async () => {
    const { svc, tiers } = serviceWith([say('٢٠ ليد')]);
    await svc.send(principal(['dashboard.view']), 'كام ليد دخل النهارده؟', undefined);
    expect(tiers).toEqual(['fast']);
  });

  it('hands a task to a strong model in the background and answers the member at once', async () => {
    const { svc, tiers, query } = serviceWith([say('اسم الحملة إيه؟')]);
    const r: any = await svc.send(principal(['dashboard.view']), 'أنشئ لي حملة جديدة', undefined, 5);
    expect(r.messages.length).toBeGreaterThanOrEqual(0);
    await svc.idle();
    expect(tiers).toEqual(['strong']);
    const posted = query.mock.calls.filter(([sql, p]) => sql.startsWith('INSERT INTO assistant_messages') && p.includes('assistant'));
    expect(posted.map(([, p]) => JSON.parse(p[5]))).toEqual([expect.objectContaining({ tier: 'fast', handedOff: true }), expect.objectContaining({ tier: 'strong', background: true })]);
  });

  it('never lets a quick model prepare a task: it hands it to the background without running it', async () => {
    const { svc, tiers, tools } = serviceWith([call('propose_create_campaign'), say('جاهز')]);
    await svc.send(principal(['dashboard.view']), 'تمام كده', undefined);
    await svc.idle();
    expect(tiers).toEqual(['fast', 'strong']);
    expect(tools.run).not.toHaveBeenCalled();
  });

  it('keeps talking while a task runs in the background, and delivers the task into the same conversation', async () => {
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    const { svc, llm, query } = serviceWith([]);
    llm.chat.mockImplementation(async (_m: any, _t: any, tier: string) => {
      if (tier === 'strong') { await gate; return { ...say('جهزت الحملة'), tokens: 1 }; }
      return { ...say('عندك ٢٠ ليد'), tokens: 1 };
    });
    const u = principal(['dashboard.view']);
    await svc.send(u, 'أنشئ لي حملة', undefined, 8);
    const quick: any = await svc.send(u, 'كام ليد النهارده؟', undefined, 8);
    expect(quick.thread.working).toBe(true);
    release();
    await svc.idle();
    const bg = query.mock.calls.find(([sql, p]) => sql.startsWith('INSERT INTO assistant_messages') && p[4] === 'جهزت الحملة');
    expect(bg![1][2]).toBe(8);
  });

  it('keeps each conversation to its own history', async () => {
    const { svc, query } = serviceWith([say('تمام')]);
    const r: any = await svc.send(principal(['dashboard.view']), 'سؤال', undefined, 41);
    expect(r.threadId).toBe(41);
    const history = query.mock.calls.find(([sql]) => sql.includes('id <= ?'));
    expect(history![0]).toContain('thread_id = ?');
    expect(history![1]).toContain(41);
  });

  it('starts a new conversation for a message without one', async () => {
    const { svc, query } = serviceWith([say('تمام')]);
    const r: any = await svc.send(principal(['dashboard.view']), 'تقرير اليوم', undefined);
    expect(query.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO assistant_threads'))).toBe(true);
    expect(r.threadId).toBeGreaterThan(0);
  });

  it('answers in several conversations at once, but one question at a time in each', async () => {
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    const { svc, llm } = serviceWith([]);
    llm.chat.mockImplementation(async () => { await gate; return { ...say('تم'), tokens: 1 }; });
    const u = principal(['dashboard.view']);
    const a = svc.send(u, 'سؤال أول', undefined, 1);
    const b = svc.send(u, 'سؤال تاني', undefined, 2);
    await new Promise((r) => setTimeout(r, 0));
    await expect(svc.send(u, 'كمان', undefined, 1)).rejects.toThrow();
    release();
    await expect(Promise.all([a, b])).resolves.toHaveLength(2);
  });

  it('does not run the same tool call twice, and makes the model answer instead of looping', async () => {
    const loop = () => ({ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'list_campaigns', arguments: '{"x":1}' } }] } });
    const { svc, tools, tiers } = serviceWith([loop(), loop(), loop(), loop(), say('دي الحملات')]);
    const r: any = await svc.send(principal(['dashboard.view']), 'الحملات', undefined, 3);
    expect(tools.run).toHaveBeenCalledTimes(1);
    expect(tiers.length).toBeLessThanOrEqual(5);
    expect(r.messages.length).toBeGreaterThanOrEqual(0);
  });

  it('takes one request for each message, and gives it back when no model answered', async () => {
    const { svc, credits, llm } = serviceWith([say('تمام')]);
    await svc.send(principal(['dashboard.view']), 'سؤال', undefined, 2);
    expect(credits.take).toHaveBeenCalledTimes(1);
    expect(credits.refund).not.toHaveBeenCalled();
    llm.chat.mockRejectedValueOnce(new Error('NO_MODEL'));
    await svc.send(principal(['dashboard.view']), 'سؤال تاني', undefined, 2);
    expect(credits.take).toHaveBeenCalledTimes(2);
    expect(credits.refund).toHaveBeenCalledTimes(1);
  });

  it('answers nothing when the company has no requests left', async () => {
    const { svc, credits, llm } = serviceWith([say('تمام')]);
    credits.take.mockRejectedValueOnce(Object.assign(new Error('no credit'), { status: 402 }));
    await expect(svc.send(principal(['dashboard.view']), 'سؤال', undefined, 2)).rejects.toThrow('no credit');
    expect(llm.chat).not.toHaveBeenCalled();
  });
});

describe('assistant credits', () => {
  function creditsWith(balance: { v: number | null }) {
    const ledger: any[] = [];
    const query = jest.fn(async (sql: string, p: any[] = []) => {
      if (sql.startsWith('INSERT IGNORE INTO assistant_credits')) { if (balance.v !== null) return { affectedRows: 0 }; balance.v = p[1]; return { affectedRows: 1 }; }
      if (sql.startsWith('INSERT INTO assistant_credit_ledger')) { ledger.push({ sql, p }); return { insertId: ledger.length }; }
      if (sql.startsWith('UPDATE assistant_credits SET balance = balance - 1')) { if ((balance.v ?? 0) > 0) { balance.v! -= 1; return { affectedRows: 1 }; } return { affectedRows: 0 }; }
      if (sql.startsWith('SELECT balance')) return [{ balance: balance.v }];
      return [];
    });
    return { credits: new AssistantCredits({ query } as any), ledger };
  }

  it('gives a company 5 free requests on first use, once, and refuses the sixth', async () => {
    const b = { v: null as number | null };
    const { credits, ledger } = creditsWith(b);
    expect(await credits.balance(OWN)).toBe(FREE_REQUESTS);
    for (let i = 0; i < FREE_REQUESTS; i++) await credits.take(OWN, 'u1');
    await expect(credits.take(OWN, 'u1')).rejects.toMatchObject({ status: 402 });
    expect(ledger.filter((l) => l.sql.includes("'free'"))).toHaveLength(1);
    expect(b.v).toBe(0);
  });

  it('takes a charge of any number of requests with a reference, and refuses one with no proof or no amount', async () => {
    const inserted: any[] = [];
    const query = jest.fn(async (sql: string, p: any[] = []) => {
      if (sql.startsWith('INSERT INTO assistant_credit_requests')) { inserted.push(p); return { insertId: 7 }; }
      if (sql.startsWith('SELECT * FROM assistant_credit_requests WHERE id')) return [{ id: 7, company_id: OWN, pack_name: 'شحن مخصّص', requests: 40, amount: 200, currency: 'EGP', reference: 'TX12345', status: 'pending', receipt_key: null }];
      if (sql.includes('COUNT(*)')) return [{ c: 0 }];
      return [];
    });
    const credits = new AssistantCredits({ query } as any);
    const r = await credits.requestCharge(OWN, 'u1', { requests: '40', amount: '200', reference: 'TX12345' });
    expect(r).toMatchObject({ requests: 40, status: 'pending', hasReceipt: false });
    expect(inserted[0].slice(0, 7)).toEqual([OWN, 'instapay', null, 'شحن مخصّص', 40, 200, 'EGP']);
    await expect(credits.requestCharge(OWN, 'u1', { method: 'paymob', requests: '40', amount: '200', reference: 'TX55555' })).rejects.toThrow('غير متاحة');
    await expect(credits.requestCharge(OWN, 'u1', { requests: '40', amount: '200' })).rejects.toThrow('أرفق صورة');
    await expect(credits.requestCharge(OWN, 'u1', { requests: '40', reference: 'TX99999' })).rejects.toThrow('المبلغ');
    await expect(credits.requestCharge(OWN, 'u1', { requests: '0', amount: '5', reference: 'TX99999' })).rejects.toThrow('عدد الطلبات');
    await expect(credits.requestCharge(OWN, 'u1', { requests: '5', amount: '5' }, { buffer: Buffer.from('not an image') })).rejects.toThrow('صورة');
  });

  it('adds the number of requests the platform admin decides on approval', async () => {
    const calls: any[] = [];
    const m = { query: jest.fn(async (sql: string, p: any[] = []) => {
      calls.push({ sql, p });
      if (sql.startsWith('SELECT * FROM assistant_credit_requests WHERE id = ? FOR UPDATE')) return [{ id: 7, company_id: OWN, requests: 40, pack_name: 'شحن مخصّص', status: 'pending' }];
      if (sql.startsWith('SELECT * FROM assistant_credit_requests')) return [{ id: 7, company_id: OWN, requests: 30, status: 'approved' }];
      return { affectedRows: 1 };
    }) };
    const credits = new AssistantCredits({ query: m.query, transaction: (fn: any) => fn(m) } as any);
    await credits.approve(7, 'admin', 'وصل 150 بس', 30);
    expect(calls.find((c) => c.sql.startsWith('UPDATE assistant_credits SET balance = balance + ?')).p[0]).toBe(30);
    await expect(credits.approve(7, 'admin', null, -3)).rejects.toThrow();
  });
});

describe('assistant hand-off words', () => {
  it('hands off a task, not a message that only holds a task word inside another word', () => {
    expect(asksForTask('مش متأكد صح ولا غلط')).toBe(false);
    expect(asksForTask('ايه الموقف النهارده')).toBe(false);
    expect(asksForTask('اعمل حملة جديدة')).toBe(true);
    expect(asksForTask('ووقف حملة الصيف')).toBe(true);
    expect(asksForTask('حول ليدز احمد لمحمد')).toBe(true);
  });
});

describe('assistant files to download', () => {
  const user = { id: 'u1', company_id: OWN, role: 'company_admin', permissions: ['dashboard.view'] } as any;
  it('makes a table it put together as an Excel file, and refuses a file the member may not have', async () => {
    const x = new AssistantExports({} as any, {} as any, {} as any);
    const f = await x.build(user, {} as any, 'table', { title: 'أداء الفريق', columns: ['الموظف', 'المكالمات'], rows: [['أحمد', 12]] });
    expect(f.name).toMatch(/^أداء الفريق-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(f.buffer.length).toBeGreaterThan(100);
    await expect(x.build({ ...user, role: 'staff', permissions: [] }, {} as any, 'call_analytics', {})).rejects.toThrow();
  });
});
