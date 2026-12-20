import { leadIdsOf, LIVE_NOT_LEADS } from './live-changes.interceptor';
import { LEADS_CHANGED, LEADS_MINE, LiveService, POOL_CHANGED } from './live.service';

describe('LiveService', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('sends one event per company for a burst of changes, naming every reason', () => {
    const live = new LiveService();
    const sent: any[] = [];
    live.emit = (room, event, payload) => sent.push({ room, event, payload });
    live.leadsChanged('c1', 'POST /mobile/my/claim');
    live.leadsChanged('c1', 'PATCH /leads/:id');
    live.leadsChanged('c2', 'sheet');
    expect(sent).toHaveLength(0);
    jest.advanceTimersByTime(1000);
    expect(sent.map((s) => s.room).sort()).toEqual(['company:c1', 'company:c2']);
    const c1 = sent.find((s) => s.room === 'company:c1');
    expect(c1.event).toBe(LEADS_CHANGED);
    expect(c1.payload.reasons).toEqual(['POST /mobile/my/claim', 'PATCH /leads/:id']);
  });

  it('a steady stream still goes out within a few seconds', () => {
    const live = new LiveService();
    const sent: any[] = [];
    live.emit = (room) => sent.push(room);
    for (let i = 0; i < 20; i++) {
      live.leadsChanged('c1', 'x');
      jest.advanceTimersByTime(400);
    }
    expect(sent.length).toBeGreaterThanOrEqual(2);
  });

  it('does nothing without a company or before the gateway is up', () => {
    const live = new LiveService();
    live.leadsChanged(null, 'x');
    live.leadsChanged('c1', 'x');
    expect(() => jest.advanceTimersByTime(1000)).not.toThrow();
  });

  it('a change to known leads goes to their reps before and after only, never to the rep who made it', async () => {
    const live = new LiveService();
    const sent: any[] = [];
    live.emit = (room, event, payload) => sent.push({ room, event, payload });
    live.countPools = async () => ({ doctors: {}, campaigns: {} });
    live.leadsTouched('c1', 'POST /leads/bulk-assign', 'admin', [
      { id: 1, before: 'repA', after: 'repB' },
      { id: 2, before: null, after: 'repB' },
    ]);
    live.leadsTouched('c1', 'POST /mobile/leads/:id/dial', 'repC', [{ id: 3, before: 'repC', after: 'repC' }]);
    await jest.advanceTimersByTimeAsync(1000);
    const mine = sent.filter((s) => s.event === LEADS_MINE);
    expect(mine.map((s) => s.room).sort()).toEqual(['user:repA', 'user:repB']);
    expect(mine.find((s) => s.room === 'user:repA').payload.leads).toEqual([{ id: 1, owner: 'repB' }]);
    expect(mine.find((s) => s.room === 'user:repB').payload.leads).toEqual([{ id: 1, owner: 'repB' }, { id: 2, owner: 'repB' }]);
    expect(sent.some((s) => s.event === LEADS_CHANGED)).toBe(false);
  });

  it('sends the pools whose counts moved, and nothing when none did', async () => {
    const live = new LiveService();
    const sent: any[] = [];
    live.emit = (room, event, payload) => sent.push({ room, event, payload });
    let counts = { doctors: { '1': 5, '2': 3 }, campaigns: { '10': 5, '20': 3 } } as any;
    live.countPools = async () => counts;
    live.poolMayHaveChanged('c1', 'public-form');
    await jest.advanceTimersByTimeAsync(1000);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ room: 'company:c1', event: POOL_CHANGED, payload: { doctors: { '1': 5, '2': 3 } } });

    counts = { doctors: { '1': 4, '2': 3 }, campaigns: { '10': 4, '20': 3 } };
    live.poolMayHaveChanged('c1', 'POST /mobile/my/claim', 'repA');
    await jest.advanceTimersByTimeAsync(1000);
    expect(sent[1].payload).toMatchObject({ doctors: { '1': 4 }, campaigns: { '10': 4 }, by: ['repA'] });

    live.poolMayHaveChanged('c1', 'POST /mobile/leads/:id/dial', 'repA');
    await jest.advanceTimersByTimeAsync(1000);
    expect(sent).toHaveLength(2);

    counts = { doctors: { '2': 3 }, campaigns: { '20': 3 } };
    live.poolMayHaveChanged('c1', 'x');
    await jest.advanceTimersByTimeAsync(1000);
    expect(sent[2].payload).toMatchObject({ doctors: { '1': 0 }, campaigns: { '10': 0 } });
  });

  it('a change nobody can pin down still asks the whole company, naming who made it', async () => {
    const live = new LiveService();
    const sent: any[] = [];
    live.emit = (room, event, payload) => sent.push({ room, event, payload });
    live.countPools = async () => ({ doctors: {}, campaigns: {} });
    live.leadsTouched('c1', 'PATCH /leads/:id', 'admin', [{ id: 1, before: 'repA', after: 'repA' }]);
    live.leadsChanged('c1', 'POST /distribution/redistribute', 'admin');
    await jest.advanceTimersByTimeAsync(1000);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ room: 'company:c1', event: LEADS_CHANGED, payload: { by: ['admin'] } });
  });
});

describe('which leads a write names', () => {
  it('reads the path, the body and a bulk edit', () => {
    expect(leadIdsOf('/api/mobile/leads/5/dial', {})).toEqual([5]);
    expect(leadIdsOf('/api/leads/7', { status: 'x' })).toEqual([7]);
    expect(leadIdsOf('/api/plan-leads/9/started', {})).toEqual([9]);
    expect(leadIdsOf('/api/mobile/call-results', { leadId: 11 })).toEqual([11]);
    expect(leadIdsOf('/api/mobile/bookings', { leadId: '12' })).toEqual([12]);
    expect(leadIdsOf('/api/leads/bulk-assign', { ids: [1, 2, 2], user_id: 'u' })).toEqual([1, 2]);
    expect(leadIdsOf('/api/mobile/my/claim', { count: 5 })).toEqual([]);
    expect(leadIdsOf('/api/leads/bulk-close', { ids: Array.from({ length: 501 }, (_, i) => i + 1) })).toBeNull();
  });
});

describe('which writes are announced', () => {
  it.each(['/api/mobile/my/claim', '/api/mobile/call-results', '/api/mobile/leads/5', '/api/leads/5', '/api/bookings', '/api/campaigns/3/sheets/1/poll'])('%s is', (p) =>
    expect(LIVE_NOT_LEADS.test(p)).toBe(false));
  it.each(['/api/chat/threads/1/messages', '/api/mobile/chat', '/api/mobile/call-log/sync', '/api/auth/login', '/api/mobile/login', '/api/recordings/presign', '/api/webhooks/stripe'])('%s is not', (p) =>
    expect(LIVE_NOT_LEADS.test(p)).toBe(true));
});
