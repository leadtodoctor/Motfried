/**
 * Step 2: loads the JSON made by tools/export-legacy.js into ONE existing, empty company.
 *
 *   npx ts-node src/cli/import-legacy.ts --file legacy-export.json --company <company-id> [--owner-email you@x.com] [--dry-run] [--batch-size 500]
 * (on a deployed build:  node dist/cli/import-legacy.js ...)  Database from the same env vars as the app.
 *
 * Rows go in several hundred per statement (--batch-size, or LEGACY_BATCH_SIZE; default 500), with progress per table.
 * Everything runs in one transaction and ends with integrity checks: either all of it lands and checks out, or none of it does.
 * That makes a retry always safe: a failed or interrupted run leaves nothing behind, and a company that already holds leads is refused.
 * --dry-run does the whole thing, checks included, then rolls back - the safe way to time it against the real database.
 */
import * as fs from 'fs';
import * as mysql from 'mysql2/promise';
import { databaseConnection } from '../common/config/database';
import { importLegacy } from './legacy-import';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const file = arg('file'); const companyId = arg('company');
  if (!file || !companyId) { console.error('usage: import-legacy --file <json> --company <company-id> [--owner-email <email>] [--dry-run] [--batch-size <rows>]'); process.exit(1); }
  const batchSize = Number(arg('batch-size') ?? process.env.LEGACY_BATCH_SIZE ?? 500);
  if (!Number.isFinite(batchSize) || batchSize < 1) { console.error('--batch-size must be a positive number'); process.exit(1); }
  const started = Date.now();
  const dump = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`Read ${file}: ${Object.values<any[]>(dump.tables).reduce((n, t) => n + t.length, 0)} rows in ${((Date.now() - started) / 1000).toFixed(1)}s. Batch size ${batchSize}.`);
  const cfg = databaseConnection();
  const conn = await mysql.createConnection({ host: cfg.host, port: cfg.port, user: cfg.username, password: cfg.password, database: cfg.database, timezone: 'Z', charset: 'utf8mb4' });
  try {
    const rep = await importLegacy(conn as any, dump, { companyId, ownerEmail: arg('owner-email'), dryRun: process.argv.includes('--dry-run'), batchSize, log: console.log });
    if (!process.argv.includes('--dry-run')) {
      await conn.query(
        "UPDATE companies SET owner_user_id = (SELECT user_id FROM company_memberships WHERE company_id = ? AND role = 'owner' ORDER BY created_at LIMIT 1) WHERE id = ? AND owner_user_id IS NULL",
        [companyId, companyId],
      );
    }
    console.log('\nImported:', rep.counts);
    if (Object.keys(rep.skipped).length) console.log('Skipped:', rep.skipped);
    rep.warnings.forEach((w) => console.log('Note:', w));
    console.log('\nChecks passed:');
    rep.validation.forEach((v) => console.log('  ✓', v));
    const rows = Object.values(rep.perTable).reduce((n, t) => n + t.rows, 0);
    console.log(`\nMigration report: ${rows} rows written in ${rep.statements} statements, ${(rep.elapsedMs / 1000).toFixed(1)}s (${Math.round(rows / Math.max(rep.elapsedMs / 1000, 0.001))} rows/s).`);
    console.log(process.argv.includes('--dry-run') ? '\n(dry run - nothing was saved)' : '\nDone.');
  } finally {
    await conn.end();
  }
}
main().catch((e) => {
  // a connection that never opened (wrong or missing DATABASE_URL) comes back as an AggregateError with an empty message
  const why = e.message || (e.errors ?? []).map((x: any) => x.message || x.code).filter(Boolean).join('; ') || e.code || String(e);
  console.error('\nImport failed, nothing was saved:', why);
  if (!e.message && /ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(JSON.stringify([e.code, ...(e.errors ?? []).map((x: any) => x.code)]))) console.error('The database could not be reached. Check that DATABASE_URL is set in this terminal (use the public proxy address from your machine).');
  process.exit(1);
});
