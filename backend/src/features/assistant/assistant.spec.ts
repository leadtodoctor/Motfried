import { NotFoundException } from '@nestjs/common';
import { PRESETS } from '../../modules/companies/industry/industries';
import { AssistantFiles } from './assistant-files';
import { searchGuide } from './assistant-guide';
import { AssistantTools, ToolCtx } from './assistant-tools';
import { AssistantService } from './assistant.service';
import { LlmClient } from './llm.client';

const terms = PRESETS.clinic.terms;
const OWN = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const principal = (permissions: string[], extra: Record<string, unknown> = {}) =>
  ({ id: 'u1', email: '', name: 'Admin', company_id: OWN, role: 'owner', permissions, platform_role: null, team_id: null, must_change_password: false, ...extra }) as any;

function toolsWith(query = jest.fn().mockResolvedValue([])) {
  const services = { browse: jest.fn(), detail: jest.fn(), create: jest.fn(), setDoctors: jest.fn(), setSetters: jest.fn() };
  const tools = new AssistantTools({ query } as any, {} as any, {} as any, services as any, {} as any, {} as any, new AssistantFiles(), { assertRoom: jest.fn() } as any);
  return { tools, query, services };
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
    const svc = new AssistantService({ query } as any, {} as any, tools as any, new AssistantFiles());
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
    const query = jest.fn(async (sql: string) => {
      if (sql.startsWith('INSERT')) return { insertId: id++ };
      if (sql.includes('INTERVAL 1 MINUTE')) return [{ minute: 0, day: 0 }];
      if (sql.includes('SUM(tokens)')) return [{ t: 0 }];
      return [];
    });
    const tiers: string[] = [];
    const llm = { enabled: true, chat: jest.fn(async (_m: any, _t: any, tier: string) => { tiers.push(tier); return { ...replies.shift(), tokens: 1, tier }; }) };
    const tools = { available: jest.fn(() => []), run: jest.fn(async () => ({ ok: true })) };
    return { svc: new AssistantService({ query } as any, llm as any, tools as any, new AssistantFiles()), tiers, tools };
  }
  const say = (content: string) => ({ message: { role: 'assistant', content } });
  const call = (name: string) => ({ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name, arguments: '{}' } }] } });

  it('answers a question with a quick model', async () => {
    const { svc, tiers } = serviceWith([say('٢٠ ليد')]);
    await svc.send(principal(['dashboard.view']), 'كام ليد دخل النهارده؟', undefined);
    expect(tiers).toEqual(['fast']);
  });

  it('gives a task to a strong model from the start', async () => {
    const { svc, tiers } = serviceWith([say('اسم الحملة إيه؟')]);
    await svc.send(principal(['dashboard.view']), 'أنشئ لي حملة جديدة', undefined);
    expect(tiers).toEqual(['strong']);
  });

  it('never lets a quick model prepare a task: a strong one takes the round again', async () => {
    const { svc, tiers, tools } = serviceWith([call('propose_create_campaign'), say('جاهز')]);
    await svc.send(principal(['dashboard.view']), 'تمام كده', undefined);
    expect(tiers).toEqual(['fast', 'strong']);
    expect(tools.run).not.toHaveBeenCalled();
  });
});
