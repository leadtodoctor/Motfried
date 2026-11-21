/**
 * Empties every table of the database except the permission catalogue and TypeORM's own bookkeeping.
 *
 *   $env:WIPE_URL = "mysql://user:pass@host:port/db"   # the MySQL service's MYSQL_PUBLIC_URL on Railway
 *   node tools/wipe-db.js          # lists the tables and their row counts, deletes nothing
 *   node tools/wipe-db.js --yes    # empties them
 *
 * Kept: permissions, migrations, typeorm_metadata. Take a backup first: this cannot be undone.
 */
const mysql = require('mysql2/promise');

const KEEP = new Set(['permissions', 'migrations', 'typeorm_metadata']);

async function main() {
  const url = process.env.WIPE_URL;
  if (!url) {
    console.error('Set WIPE_URL to the database URL first (MYSQL_PUBLIC_URL of the MySQL service).');
    process.exit(1);
  }
  const yes = process.argv.includes('--yes');
  const db = await mysql.createConnection({ uri: url, connectTimeout: 20000 });
  try {
    const [tables] = await db.query(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name",
    );
    const counts = [];
    for (const { name } of tables) {
      const [[row]] = await db.query(`SELECT COUNT(*) AS c FROM \`${name}\``);
      counts.push({ name, rows: Number(row.c), keep: KEEP.has(name) });
    }
    console.table(counts.map((t) => ({ table: t.name, rows: t.rows, action: t.keep ? 'KEEP' : 'EMPTY' })));
    if (!yes) {
      console.log('\nNothing deleted. Run again with --yes to empty every table marked EMPTY.');
      return;
    }
    await db.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const t of counts) {
      if (t.keep) continue;
      await db.query(`TRUNCATE TABLE \`${t.name}\``);
      console.log(`emptied ${t.name} (${t.rows} rows)`);
    }
    await db.query('SET FOREIGN_KEY_CHECKS = 1');
    const left = [];
    for (const t of counts) {
      if (t.keep) continue;
      const [[row]] = await db.query(`SELECT COUNT(*) AS c FROM \`${t.name}\``);
      if (Number(row.c)) left.push(`${t.name}: ${row.c}`);
    }
    console.log(left.length ? `\nStill holding rows: ${left.join(', ')}` : '\nDone: every table except permissions, migrations and typeorm_metadata is empty.');
  } finally {
    await db.end();
  }
}

main().catch((e) => {
  console.error(`Failed: ${e.message}`);
  process.exit(1);
});
