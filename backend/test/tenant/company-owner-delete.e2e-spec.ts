/**
 * The CRM Admin (company owner) is never removed on their own: only deleting the whole company removes them, and with
 * it every employee account, its services and its data. Other employees can still be deleted one by one.
 */
import { bootstrap } from './harness';
import { Company } from '../../src/modules/companies/entities/company.entity';

describe('Deleting a CRM Admin and a company', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    const A = await h.mkCompany('Owner Co');
    const B = await h.mkCompany('Other Co');
    ids.A = A.id;
    ids.B = B.id;
    ids.owner = (await h.mkUser('Owner A', 'owner-a@d.test', A.id, 'owner')).id;
    await h.db.getRepository(Company).update(A.id, { owner_user_id: ids.owner } as any);
    ids.rep = (await h.mkUser('Rep A', 'rep-a@d.test', A.id, 'sales')).id;
    ids.rep2 = (await h.mkUser('Rep A2', 'rep-a2@d.test', A.id, 'sales')).id;
    ids.other = (await h.mkUser('Owner B', 'owner-b@d.test', B.id, 'owner')).id;
    ids.pa = (await h.mkUser('Platform', 'pa@d.test', null, undefined, 'platform_admin')).id;
    h.tokenFor('pa', ids.pa, 'pa@d.test');
    h.tokenFor('owner', ids.owner, 'owner-a@d.test');
    await h.db.query('INSERT INTO services (company_id, name, active, created_at) VALUES (?, ?, 1, NOW())', [A.id, 'خدمة الشركة']);
  });
  afterAll(async () => { await h.app?.close(); });

  const exists = async (table: string, id: string) => (await h.db.query(`SELECT 1 FROM ${table} WHERE id = ?`, [id])).length > 0;

  it('the platform admin cannot delete a CRM Admin on their own', async () => {
    const res = await h.del('pa', `/platform-admin/users/${ids.owner}`);
    expect(res.status).toBe(403);
    expect(JSON.stringify(res.body)).toContain('بحذف الشركة كلها');
    expect(await exists('users', ids.owner)).toBe(true);
    expect((await h.del('pa', `/users/${ids.owner}`)).status).toBe(403);
  });

  it('the CRM Admin\'s membership cannot be removed either', async () => {
    const [m] = await h.db.query('SELECT id FROM company_memberships WHERE user_id = ?', [ids.owner]);
    expect((await h.del('pa', `/company-memberships/${m.id}`)).status).toBe(403);
  });

  it('an active employee is refused until stopped', async () => {
    const res = await h.del('pa', `/platform-admin/users/${ids.rep2}`);
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toContain('أوقف حساب الموظف أولًا');
    expect(await exists('users', ids.rep2)).toBe(true);
  });

  it('a stopped employee is deleted and their work goes to the oldest account of the same role', async () => {
    await h.db.query("UPDATE users SET status = 'inactive' WHERE id = ?", [ids.rep2]);
    const res = await h.del('pa', `/platform-admin/users/${ids.rep2}`);
    expect(res.status).toBe(200);
    expect(res.body.successor).toBe('Rep A');
    expect(await exists('users', ids.rep2)).toBe(false);
    expect((await h.db.query('SELECT 1 FROM company_memberships WHERE user_id = ?', [ids.rep2])).length).toBe(0);
  });

  it('deleting the company deletes the CRM Admin, every employee and the services, and nothing of another company', async () => {
    expect((await h.del('pa', `/platform-admin/companies/${ids.A}`)).status).toBe(200);
    expect(await exists('companies', ids.A)).toBe(false);
    expect(await exists('users', ids.owner)).toBe(false);
    expect(await exists('users', ids.rep)).toBe(false);
    expect((await h.db.query('SELECT 1 FROM services WHERE company_id = ?', [ids.A])).length).toBe(0);
    expect((await h.db.query('SELECT 1 FROM company_memberships WHERE company_id = ?', [ids.A])).length).toBe(0);
    expect(await exists('companies', ids.B)).toBe(true);
    expect(await exists('users', ids.other)).toBe(true);
    expect(await exists('users', ids.pa)).toBe(true);
  });
});
