/** Moving a company from the old SQLite app: the import must land everything linked correctly, or nothing. */
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { bootstrap } from './harness';
import { importLegacy, stamp } from '../../src/cli/legacy-import';

const hash = bcrypt.hashSync('test1234', 4);
const dump = () => ({
  tables: {
    users: [
      { id: 1, phone: '01000000001', password_hash: hash, name: 'Boss', role: 'super_admin', group_id: null, active: 1 },
      { id: 2, phone: '01000000002', password_hash: hash, name: 'Lead', role: 'team_lead', group_id: 1, active: 1 },
      { id: 3, phone: '01000000003', password_hash: hash, name: 'Rep', role: 'sales', group_id: 1, primary_doctor_id: 1, secondary_doctor_id: 2, active: 1 },
      { id: 4, phone: '01000000004', password_hash: hash, name: 'Gone', role: 'sales', group_id: 1, active: 0 },
    ],
    doctors: [
      { id: 1, name: 'Dr A', group_id: 1, slug: 'dr-a', active: 1, city: 'Cairo' },
      { id: 2, name: 'Dr B', group_id: 1, slug: 'dr-a', active: 1 },
    ],
    services: [{ id: 1, name: 'Braces', active: 1 }],
    campaigns: [{ id: 1, doctor_id: 1, name: 'C1' }, { id: 2, doctor_id: 99, name: 'orphan' }],
    uploads: [{ id: 1, campaign_id: 1, uploaded_by: 1, filename: 'a.xlsx', total_rows: 3, valid_count: 3, duplicate_count: 0, invalid_count: 0 }],
    leads: [
      { id: 1, name: 'L1', phone: '01011111111', whatsapp_phone: '01022222222', assigned_user_id: 3, campaign_id: 1, upload_id: 1, status: 'booked', source: 'upload', created_at: '2026-09-01 10:00:00' },
      { id: 2, name: 'L2', phone: '01033333333', assigned_user_id: null, campaign_id: 1, status: 'new', created_at: '2026-09-02T10:00:00.000Z' },
      { id: 3, name: 'L3', phone: '01044444444', campaign_id: null, status: 'new' },
    ],
    bookings: [
      { id: 1, lead_id: 1, booked_by_user_id: 3, service_id: 1, contacted_at: '2026-09-03 09:00:00', scheduled_for: '2026-09-10 12:00:00', reminder_owner_user_id: 3, status: 'scheduled', case_name: 'Case' },
      { id: 2, lead_id: 1, booked_by_user_id: 3, contacted_at: '2026-09-04 09:00:00', scheduled_for: '2026-09-11 12:00:00', reminder_owner_user_id: 3, status: 'scheduled' },
    ],
    booking_events: [{ id: 1, booking_id: 1, kind: 'created', by_user_id: 3, at: '2026-09-03 09:00:00' }],
    call_results: [{ id: 1, lead_id: 1, user_id: 3, outcome: 'answered', kind: 'lead', booking_id: 1, created_at: '2026-09-03 09:00:00' }],
    reminders: [{ id: 1, lead_id: 2, user_id: 3, remind_at: '2026-09-20 10:00:00', reason: 'ring back' }],
    lead_handovers: [{ id: 1, lead_id: 1, from_user_id: null, to_user_id: 3, reason: 'claimed', attempts: 0 }],
    call_log_entries: [{ id: 1, user_id: 3, phone_number: '01011111111', lead_id: 1, direction: 'out', duration_seconds: 30, occurred_at: 1788000000000, device_call_id: 7 }],
    doctor_messages: [{ id: 1, doctor_id: 1, title: 'Hi', body: 'Hello', sort_order: 0 }],
    fin_cases: [{ id: 1 }],
  } as Record<string, any[]>,
});

describe('Legacy import', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let companyId: string;
  let qr: any;
  const conn = () => ({
    query: async (s: string, p?: any[]) => [await qr.query(s, p), null] as [any, any],
    beginTransaction: () => qr.startTransaction(),
    commit: () => qr.commitTransaction(),
    rollback: () => qr.rollbackTransaction(),
  });

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    const c = await h.mkCompany('Imported Co');
    companyId = c.id;
    for (const key of ['owner', 'admin', 'team_lead', 'sales']) {
      await h.db.query('INSERT IGNORE INTO roles (id, company_id, `key`, name, is_system) VALUES (?,?,?,?,1)', [randomUUID(), companyId, key, key]);
    }
    qr = h.db.createQueryRunner();
    await qr.connect();
  });
  afterAll(async () => { await qr.release(); await h.app.close(); });

  it('reads old stamps in both shapes', () => {
    expect(stamp('2026-09-01 10:00:00')).toBe('2026-09-01 10:00:00');
    expect(stamp('2026-09-02T10:00:00.000Z')).toBe('2026-09-02 10:00:00.000');
    expect(stamp('')).toBeNull();
    expect(stamp('garbage')).toBeNull();
  });

  it('a dry run saves nothing', async () => {
    const r = await importLegacy(conn(), dump(), { companyId, dryRun: true });
    expect(r.counts.leads).toBe(2);
    expect((await h.db.query('SELECT COUNT(*) n FROM leads WHERE company_id=?', [companyId]))[0].n).toBe('0');
  });

  it('lands the same rows whatever the batch size, in far fewer statements when batches are big (dry runs, nothing saved)', async () => {
    const one = await importLegacy(conn(), dump(), { companyId, dryRun: true, batchSize: 1 });
    const many = await importLegacy(conn(), dump(), { companyId, dryRun: true, batchSize: 500 });
    expect(many.counts).toEqual(one.counts);
    expect(many.skipped).toEqual(one.skipped);
    expect(many.statements).toBeLessThan(one.statements);
    expect(many.validation.length).toBeGreaterThan(10);
    expect((await h.db.query('SELECT COUNT(*) n FROM leads WHERE company_id=?', [companyId]))[0].n).toBe('0');
  });

  it('imports everything linked correctly', async () => {
    const r = await importLegacy(conn(), dump(), { companyId, ownerEmail: 'Boss@Example.com' });
    expect(r.counts).toMatchObject({ users: 4, teams: 1, doctors: 2, user_doctors: 2, services: 1, campaigns: 1, uploads: 1, leads: 2, bookings: 2, booking_events: 1, call_results: 1, reminders: 1, lead_handovers: 1, call_log_entries: 1, doctor_messages: 1, fin_cases: 1 });
    expect(r.skipped).toMatchObject({ campaigns: 1, leads_without_campaign: 1, duplicate_live_bookings_cancelled: 1 });
    expect(r.validation.join(' ')).toContain('row counts in the database match');
    // Phase 2 imports fin_cases now, so it is no longer reported as left behind.
    expect(r.warnings.join(' ')).not.toContain('fin_cases');

    const [boss] = await h.db.query("SELECT u.email, m.role FROM users u JOIN company_memberships m ON m.user_id=u.id WHERE u.name='Boss'");
    expect(boss).toEqual({ email: 'boss@example.com', role: 'owner' });
    const [gone] = await h.db.query("SELECT u.status, m.status ms FROM users u JOIN company_memberships m ON m.user_id=u.id WHERE u.name='Gone'");
    expect(gone).toEqual({ status: 'inactive', ms: 'inactive' });
    const slugs = (await h.db.query('SELECT slug FROM doctors WHERE company_id=? ORDER BY id', [companyId])).map((d: any) => d.slug);
    expect(slugs).toEqual(['dr-a', 'dr-a-2']);
    const [lead] = await h.db.query("SELECT l.status, l.owner_user_id, u.name owner FROM leads l LEFT JOIN users u ON u.id=l.owner_user_id WHERE l.name='L1'");
    expect(lead).toMatchObject({ status: 'booked', owner: 'Rep' });
    expect((await h.db.query('SELECT COUNT(*) n FROM lead_phones WHERE company_id=?', [companyId]))[0].n).toBe('3');
    const bookings = await h.db.query('SELECT status FROM bookings WHERE company_id=? ORDER BY id', [companyId]);
    expect(bookings.map((b: any) => b.status)).toEqual(['scheduled', 'cancelled']);
    const [cr] = await h.db.query('SELECT booking_id FROM call_results WHERE company_id=?', [companyId]);
    expect(cr.booking_id).not.toBeNull();
  });

  it('old bcrypt passwords still log in, by phone, on the web and on the mobile app', async () => {
    const web = await h.http().post('/api/auth/login').send({ phone: '01000000003', password: 'test1234' });
    expect(web.status).toBe(200);
    const [{ password_hash }] = await h.db.query("SELECT password_hash FROM users WHERE name='Rep'");
    expect(password_hash.startsWith('$argon2')).toBe(true); // upgraded on first login
    expect((await h.http().post('/api/auth/login').send({ phone: '01000000003', password: 'test1234' })).status).toBe(200);
    expect((await h.http().post('/api/auth/login').send({ phone: '01000000003', password: 'wrong' })).status).toBe(401);
  });

  it('refuses a company that already has data, and an unknown company', async () => {
    await expect(importLegacy(conn(), dump(), { companyId })).rejects.toThrow(/already has leads/);
    await expect(importLegacy(conn(), dump(), { companyId: randomUUID() })).rejects.toThrow(/does not exist/);
  });
});
