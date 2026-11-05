#!/usr/bin/env node
/**
 * Step 1 of moving a company from the old app: dumps the old SQLite file to one JSON file.
 * Read-only: the database is opened read-only and never changed. Needs Node 22.5+ (node:sqlite), like the old app.
 *
 *   node tools/export-legacy.js <path-to-data.sqlite> [out.json]
 */
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const [src, out = 'legacy-export.json'] = process.argv.slice(2);
if (!src || !fs.existsSync(src)) {
  console.error('usage: node tools/export-legacy.js <path-to-data.sqlite> [out.json]');
  process.exit(1);
}
const db = new DatabaseSync(src, { readOnly: true });
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
const dump = { exported_at: new Date().toISOString(), tables: {} };
for (const t of tables) {
  dump.tables[t] = db.prepare(`SELECT * FROM "${t}"`).all();
  console.log(`${t.padEnd(28)} ${dump.tables[t].length}`);
}
fs.writeFileSync(out, JSON.stringify(dump));
console.log(`\nWritten ${out}. Keep it private: it holds phone numbers and password hashes.`);
