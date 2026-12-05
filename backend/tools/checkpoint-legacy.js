#!/usr/bin/env node
/**
 * Folds a downloaded copy's write-ahead log (data.sqlite-wal) into data.sqlite, so the export sees the latest rows.
 * Works on the LOCAL copy only (never on the old server). Needs Node 22.5+ (node:sqlite).
 *
 *   node tools/checkpoint-legacy.js <folder-with-data.sqlite>
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dir = process.argv[2];
const file = dir && path.join(dir, 'data.sqlite');
if (!file || !fs.existsSync(file)) {
  console.error('usage: node tools/checkpoint-legacy.js <folder-with-data.sqlite>');
  process.exit(1);
}
const db = new DatabaseSync(file);
const [r] = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').all();
const [ok] = db.prepare('PRAGMA integrity_check').all();
db.close();
console.log('checkpoint:', JSON.stringify(r), 'integrity:', Object.values(ok)[0]);
if (Object.values(ok)[0] !== 'ok') process.exit(1);
