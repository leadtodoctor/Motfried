/**
 * Step 2: loads the JSON made by tools/export-legacy.js into ONE existing, empty company.
 *
 *   npx ts-node src/cli/import-legacy.ts --file legacy-export.json --company <company-id> [--owner-email you@x.com] [--dry-run]
 * (on a deployed build:  node dist/cli/import-legacy.js ...)  Database from the same env vars as the app.
 * Everything runs in one transaction: either all of it lands or none.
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
  if (!file || !companyId) { console.error('usage: import-legacy --file <json> --company <company-id> [--owner-email <email>] [--dry-run]'); process.exit(1); }
  const dump = JSON.parse(fs.readFileSync(file, 'utf8'));
  const cfg = databaseConnection();
  const conn = await mysql.createConnection({ host: cfg.host, port: cfg.port, user: cfg.username, password: cfg.password, database: cfg.database, timezone: 'Z', charset: 'utf8mb4' });
  try {
    const rep = await importLegacy(conn as any, dump, { companyId, ownerEmail: arg('owner-email'), dryRun: process.argv.includes('--dry-run'), log: console.log });
    if (!process.argv.includes('--dry-run')) {
      await conn.query(
        "UPDATE companies SET owner_user_id = (SELECT user_id FROM company_memberships WHERE company_id = ? AND role = 'owner' ORDER BY created_at LIMIT 1) WHERE id = ? AND owner_user_id IS NULL",
        [companyId, companyId],
      );
    }
    console.log('\nImported:', rep.counts);
    if (Object.keys(rep.skipped).length) console.log('Skipped:', rep.skipped);
    rep.warnings.forEach((w) => console.log('Note:', w));
    console.log(process.argv.includes('--dry-run') ? '\n(dry run - nothing was saved)' : '\nDone.');
  } finally {
    await conn.end();
  }
}
main().catch((e) => { console.error('\nImport failed, nothing was saved:', e.message); process.exit(1); });
