import { LIVE_NOT_LEADS } from './live-changes.interceptor';
import { LEADS_CHANGED, LiveService } from './live.service';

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
});

describe('which writes are announced', () => {
  it.each(['/api/mobile/my/claim', '/api/mobile/call-results', '/api/mobile/leads/5', '/api/leads/5', '/api/bookings', '/api/campaigns/3/sheets/1/poll'])('%s is', (p) =>
    expect(LIVE_NOT_LEADS.test(p)).toBe(false));
  it.each(['/api/chat/threads/1/messages', '/api/mobile/chat', '/api/mobile/call-log/sync', '/api/auth/login', '/api/mobile/login', '/api/recordings/presign', '/api/webhooks/stripe'])('%s is not', (p) =>
    expect(LIVE_NOT_LEADS.test(p)).toBe(true));
});
