import { loadLastContact } from './last-contact';

describe('loadLastContact («آخر متابعة»)', () => {
  const lead = (id: number, extra: Record<string, unknown> = {}) => ({ id, notes_at: null, whatsapp_sent_at: null, client_contact_at: null, ...extra }) as any;

  it('takes the latest of results, dials, app starts, the note, phone calls and bookings', async () => {
    const db = {
      query: jest.fn(async (sql: string) =>
        sql.includes('call_log_entries')
          ? [{ lead_id: 1, at: String(Date.parse('2026-12-10T10:00:00Z')), note_at: new Date('2026-12-11T09:00:00Z') }]
          : [{ lead_id: 2, at: new Date('2026-12-12T08:00:00Z') }],
      ),
    } as any;
    const history = new Map<number, any>([
      [1, { results: [{ at: new Date('2026-12-09T10:00:00Z') }], dials: [new Date('2026-12-08T10:00:00Z')], starts: [] }],
      [2, { results: [], dials: [{ at: new Date('2026-12-13T07:00:00Z') }], starts: [] }],
      [3, { results: [], dials: [], starts: [] }],
    ]);
    const out = await loadLastContact(db, 'c1', [lead(1, { notes_at: new Date('2026-12-10T12:00:00Z') }), lead(2), lead(3)], history);
    expect(out.get(1)?.toISOString()).toBe('2026-12-11T09:00:00.000Z'); // the note written on a phone call
    expect(out.get(2)?.toISOString()).toBe('2026-12-13T07:00:00.000Z'); // a dial after the booking
    expect(out.get(3)).toBeNull(); // never followed up
  });
});
