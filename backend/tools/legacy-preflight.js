#!/usr/bin/env node
/**
 * Fast check before a long legacy import: every table and column the importer writes must exist in the target database.
 * Takes a few seconds, reads only information_schema, changes nothing.
 *
 *   $env:DATABASE_URL = "mysql://user:pass@host:port/db"; node tools/legacy-preflight.js
 */
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

(async () => {
  const url = new URL(process.env.DATABASE_URL || '');
  const db = decodeURIComponent(url.pathname.slice(1));
  const c = await mysql.createConnection({ host: url.hostname, port: Number(url.port) || 3306, user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), database: db });
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'cli', 'legacy-import.ts'), 'utf8');
  const wants = new Map();
  for (const m of src.matchAll(/INSERT\s+(?:IGNORE\s+)?INTO\s+`?([a-z_]+)`?\s*\(([^)]*)\)/gi)) {
    const cols = m[2].split(',').map((x) => x.replace(/[`\s]/g, '')).filter(Boolean);
    wants.set(m[1], new Set([...(wants.get(m[1]) ?? []), ...cols]));
  }
  const [rows] = await c.query('SELECT table_name t, column_name c FROM information_schema.columns WHERE table_schema = ?', [db]);
  const have = new Map();
  for (const r of rows) have.set(r.t, new Set([...(have.get(r.t) ?? []), r.c]));
  let bad = 0;
  for (const [t, cols] of [...wants].sort()) {
    if (!have.has(t)) { console.log(`MISSING TABLE  ${t}`); bad++; continue; }
    const miss = [...cols].filter((x) => !have.get(t).has(x));
    if (miss.length) { console.log(`MISSING COLUMNS ${t}: ${miss.join(', ')}`); bad++; } else console.log(`ok             ${t}`);
  }
  await c.end();
  console.log(bad ? `\n${bad} problem(s): do NOT start the import.` : '\nAll tables and columns exist: safe to import.');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('Preflight failed:', e.message); process.exit(2); });
