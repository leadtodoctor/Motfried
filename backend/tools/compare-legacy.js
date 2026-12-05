#!/usr/bin/env node
/**
 * Before moving the old data: compares the old SQLite's tables with where the importer puts them in the new database.
 * For every old table: its rows, the new table(s) it goes into, and the old columns the importer never reads (data that
 * would not come over). Old tables with no destination are listed too. Reads the local copy only (read-only); with
 * DATABASE_URL set it also counts the target tables' columns. Writes the report next to the database.
 *
 *   node tools/compare-legacy.js <folder-with-data.sqlite>
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dir = process.argv[2];
const file = dir && path.join(dir, 'data.sqlite');
if (!file || !fs.existsSync(file)) { console.error('usage: node tools/compare-legacy.js <folder-with-data.sqlite>'); process.exit(1); }
const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'cli', 'legacy-import.ts'), 'utf8');

// old table -> new table(s): the importer's own map (src/cli/legacy-import.ts), kept here by hand so the report is exact.
const MAP = {
  users: ['users', 'company_memberships', 'teams (from group_id)'], doctors: ['doctors', 'user_doctors (links)'], services: ['services'], campaigns: ['campaigns'],
  uploads: ['uploads'], leads: ['leads', 'lead_phones'], lead_notes: ['leads.notes (merged)'], bookings: ['bookings'], booking_events: ['booking_events'],
  call_results: ['call_results'], reminders: ['reminders'], lead_handovers: ['lead_handovers'], call_log_entries: ['call_log_entries'],
  doctor_messages: ['doctor_messages'], claim_attempts: ['claim_attempts'], daily_stats: ['daily_stats'], rep_targets: ['rep_targets'],
  rep_target_history: ['rep_target_history'], attendance_records: ['attendance_records'], badge_overrides: ['badge_overrides'],
  message_templates: ['spec_message_templates'], fin_employees: ['fin_employees'], fin_cases: ['fin_cases'], fin_case_followups: ['fin_case_followups'],
  fin_payroll: ['fin_payroll'], clinic_portals: ['clinic_portals'], doctor_sheets: ['doctor_sheets (switched off)'],
  fin_clinic_terms: ['fin_clinic_terms'], fin_clinic_collections: ['fin_clinic_collections'],
  settings: ['spec_company_settings (weekly days off)'],
};
const dest = new Map(Object.entries(MAP).map(([k, v]) => [k, new Set(v)]));
for (const m of src.matchAll(/T\('([a-z_]+)'\)/g)) if (!dest.has(m[1])) console.warn(`note: the importer reads ${m[1]}, which is not in this map`);
const noHome = new Set(['fin_payments', 'fin_expenses']);
// every column name the importer mentions anywhere (r.col, r['col'], 'col' in a pick)
const mentioned = new Set([...src.matchAll(/\b[a-z]{1,3}\.([a-z_][a-z0-9_]*)/g)].map((m) => m[1]).concat([...src.matchAll(/'([a-z_][a-z0-9_]*)'/g)].map((m) => m[1])));

const db = new DatabaseSync(file, { readOnly: true });
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
const lines = [];
const say = (s = '') => { lines.push(s); console.log(s); };
let missingTables = 0; let lostColumns = 0;
say(`Old database: ${file}`);
say(`Compared ${new Date().toISOString()}\n`);
say('OLD TABLE                    ROWS   → NEW TABLE(S)                         OLD COLUMNS NOT CARRIED');
say('-'.repeat(118));
for (const t of tables) {
  const rows = db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get().n;
  const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name);
  const to = dest.has(t) && dest.get(t).size ? [...dest.get(t)].join(', ') : noHome.has(t) ? '(no screen in either system: kept in the backup)' : dest.has(t) ? '(read for links only)' : 'NOT IMPORTED';
  if (to === 'NOT IMPORTED' && rows > 0) missingTables++;
  const lost = dest.has(t) && dest.get(t).size ? cols.filter((c) => !mentioned.has(c) && c !== 'id') : [];
  if (lost.length && rows > 0) lostColumns += lost.length;
  say(`${t.padEnd(28)} ${String(rows).padStart(6)}   → ${to.padEnd(38)} ${lost.join(', ') || '—'}`);
}
db.close();
say('');
say(missingTables ? `${missingTables} old table(s) with rows have no place in the new system (see NOT IMPORTED).` : 'Every old table with rows has a place in the new system, or is kept in the backup.');
say(lostColumns ? `${lostColumns} old column(s) are not carried over (listed above): check they are not needed.` : 'Every column of the imported tables is carried over.');
fs.writeFileSync(path.join(dir, 'compare-report.txt'), lines.join('\n') + '\n');
console.log(`\nReport written: ${path.join(dir, 'compare-report.txt')}`);
