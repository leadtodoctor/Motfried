/**
 * Empties the DATA a legacy import put into ONE company, so the import can be run again. Nothing else is touched:
 * the company row, its owner account and membership, plans, subscriptions, billing and every table definition stay.
 *
 *   npm run legacy:wipe -- --all [--confirm WIPE-ALL]   (every table emptied, structure kept; see KEEP)
 *   npm run legacy:wipe -- --company <company-id>                      (shows what would be deleted, deletes nothing)
 *   npm run legacy:wipe -- --company <company-id> --confirm <company-id>  (deletes, in one transaction)
 *
 * Rows go child-first in foreign-key order (read from information_schema); foreign-key checks stay ON. If anything fails,
 * the transaction rolls back and nothing is deleted. Deleted rows cannot be brought back: take a Railway backup first.
 */
import * as mysql from 'mysql2/promise';
import { databaseConnection } from '../common/config/database';

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : undefined; };
// the tables the importer fills for a company (users/memberships are handled separately)
const DATA = ['clinic_portals', 'doctor_sheets', 'fin_payroll', 'fin_case_followups', 'fin_cases', 'fin_employees', 'spec_message_templates', 'message_templates',
  'badge_overrides', 'attendance_records', 'rep_target_history', 'rep_targets', 'daily_stats', 'claim_attempts', 'doctor_messages', 'call_log_entries',
  'lead_handovers', 'reminders', 'call_results', 'booking_events', 'bookings', 'lead_phones', 'leads', 'uploads', 'user_doctors', 'doctors', 'campaigns'];

// --all: every table EXCEPT these keeps its structure but loses all rows. Kept: the migration history and the plan/permission catalogues.
const KEEP = new Set(['migrations', 'typeorm_metadata', 'plans', 'plan_prices', 'permissions']);

async function wipeAll(confirm?: string) {
  const cfg = databaseConnection();
  const c = await mysql.createConnection({ host: cfg.host, port: cfg.port, user: cfg.username, password: cfg.password, database: cfg.database, timezone: 'Z' });
  try {
    const [rows]: any = await c.query("SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'");
    const tables: string[] = rows.map((r: any) => r.t).filter((t: string) => !KEEP.has(t));
    const [fks]: any = await c.query('SELECT TABLE_NAME child, REFERENCED_TABLE_NAME parent FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL');
    const kids = new Map<string, Set<string>>(tables.map((t) => [t, new Set()]));
    for (const f of fks) if (kids.has(f.parent) && kids.has(f.child) && f.parent !== f.child) kids.get(f.parent)!.add(f.child);
    const order: string[] = []; const left = new Set(tables);
    while (left.size) {
      const next = [...left].filter((t) => [...kids.get(t)!].every((k) => !left.has(k) || (t === 'companies' && k === 'users') || (t === 'users' && k === 'companies')));
      const pick = next.filter((t) => t !== 'companies' && t !== 'users').concat(next.filter((t) => t === 'users'), next.filter((t) => t === 'companies'));
      if (!pick.length) throw new Error(`foreign-key cycle among: ${[...left].join(', ')}`);
      pick.forEach((t) => { order.push(t); left.delete(t); });
    }
    const counts: [string, number][] = [];
    for (const t of order) counts.push([t, Number((await c.query(`SELECT COUNT(*) n FROM \`${t}\``) as any)[0][0].n)]);
    console.log('Would empty (structure stays):'); counts.forEach(([t, n]) => console.log(`  ${t.padEnd(30)} ${n}`));
    console.log(`Kept as is: ${[...KEEP].join(', ')}`);
    if (confirm !== 'WIPE-ALL') { console.log('\nNothing deleted. To delete EVERYTHING listed above, repeat with:  --all --confirm WIPE-ALL'); return; }
    await c.beginTransaction();
    try {
      await c.query('UPDATE companies SET owner_user_id = NULL').catch(() => undefined);
      await c.query('UPDATE users SET company_id = company_id WHERE 1 = 0');
      for (const [t] of counts) await c.query(`DELETE FROM \`${t}\``);
      for (const [t] of counts) if (Number((await c.query(`SELECT COUNT(*) n FROM \`${t}\``) as any)[0][0].n)) throw new Error(`${t} still has rows`);
      await c.commit();
    } catch (e) { await c.rollback(); throw e; }
    console.log('\nDone: the database is empty (tables kept). Register the owner account again, then run the import against the new company id.');
  } finally { await c.end(); }
}

async function main() {
  if (process.argv.includes('--all')) return wipeAll(arg('confirm'));
  const companyId = arg('company'); const confirm = arg('confirm');
  if (!companyId) { console.error('usage: legacy:wipe --company <company-id> [--confirm <company-id>]'); process.exit(1); }
  const cfg = databaseConnection();
  const c = await mysql.createConnection({ host: cfg.host, port: cfg.port, user: cfg.username, password: cfg.password, database: cfg.database, timezone: 'Z', ssl: (cfg as any).ssl });
  try {
    const [co]: any = await c.query('SELECT id, name, owner_user_id FROM companies WHERE id = ?', [companyId]);
    if (!co.length) throw new Error(`no company ${companyId}`);
    const [have]: any = await c.query('SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = \'BASE TABLE\'');
    const present = new Set<string>(have.map((r: any) => r.t));
    const tables = DATA.filter((t) => present.has(t));
    // child-first order from the real foreign keys
    const [fks]: any = await c.query('SELECT TABLE_NAME child, REFERENCED_TABLE_NAME parent FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL');
    const parentsOf = new Map<string, Set<string>>(tables.map((t) => [t, new Set()]));
    for (const f of fks) if (parentsOf.has(f.parent) && parentsOf.has(f.child) && f.parent !== f.child) parentsOf.get(f.parent)!.add(f.child); // parent -> its children
    const order: string[] = []; const left = new Set(tables);
    while (left.size) {
      const next = [...left].filter((t) => [...parentsOf.get(t)!].every((ch) => !left.has(ch))); // all children already placed
      if (!next.length) throw new Error(`foreign-key cycle among: ${[...left].join(', ')}`);
      next.forEach((t) => { order.push(t); left.delete(t); });
    }
    const count = async (t: string) => Number((await c.query(`SELECT COUNT(*) n FROM \`${t}\` WHERE company_id = ?`, [companyId]) as any)[0][0].n);
    const staffSql = 'FROM users WHERE company_id = ? AND id NOT IN (SELECT user_id FROM company_memberships WHERE company_id = ? AND role = \'owner\') AND id <> COALESCE(?, \'\')';
    const plan: [string, number][] = [];
    for (const t of order) plan.push([t, await count(t)]);
    const staff = Number((await c.query(`SELECT COUNT(*) n ${staffSql}`, [companyId, companyId, co[0].owner_user_id]) as any)[0][0].n);
    console.log(`Company: ${co[0].name} (${companyId})\nWould delete:`);
    plan.forEach(([t, n]) => console.log(`  ${t.padEnd(26)} ${n}`));
    console.log(`  ${'staff accounts + memberships'.padEnd(26)} ${staff}  (the owner account is kept)`);
    if (confirm !== companyId) { console.log('\nNothing deleted. To delete, repeat the command with:  --confirm ' + companyId); return; }
    await c.beginTransaction();
    try {
      for (const [t] of plan) await c.query(`DELETE FROM \`${t}\` WHERE company_id = ?`, [companyId]);
      await c.query('UPDATE teams SET leader_id = NULL WHERE company_id = ?', [companyId]).catch(() => undefined);
      await c.query(`DELETE FROM company_memberships WHERE company_id = ? AND user_id IN (SELECT id ${staffSql})`, [companyId, companyId, companyId, co[0].owner_user_id]);
      await c.query(`DELETE ${staffSql}`, [companyId, companyId, co[0].owner_user_id]);
      for (const [t] of plan) if (await count(t)) throw new Error(`${t} still has rows after the delete`);
      await c.commit();
    } catch (e) { await c.rollback(); throw e; }
    console.log('\nDone: the company is empty and ready for a fresh import.');
  } finally { await c.end(); }
}
main().catch((e) => { console.error('\nWipe failed, nothing was deleted:', e.message || e.errors?.map((x: any) => x.message || x.code).join('; ') || e); process.exit(1); });
