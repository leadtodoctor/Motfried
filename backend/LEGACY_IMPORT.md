# Importing the old app's data

1. **Export** (on the old app's server): `npm run legacy:export` → `legacy-export.json`.
2. **Check the target** (seconds, reads only `information_schema`):
   `$env:DATABASE_URL = "mysql://user:pass@host:port/db"; node tools/legacy-preflight.js`
3. **Dry run** (does everything, integrity checks included, then rolls back; also the honest way to time it):
   `npm run legacy:import -- --file legacy-export.json --company <company-id> --owner-email <email> --dry-run`
4. **Real run**: the same command without `--dry-run`.

Options: `--batch-size <rows>` (or `LEGACY_BATCH_SIZE`), default 500. Larger means fewer round trips; every batch is also capped at ~1 MB, so it stays far below `max_allowed_packet`.

## What changed in the importer (and what did not)

The old importer sent one `INSERT` per row: **170,612 statements** for the real export (154,475 rows). Each statement waits for the database's reply, and over Railway's public proxy a round trip costs tens of milliseconds (≈1,300 rows/minute was observed), so the run took hours no matter how fast the code was.

Now rows are sent in multi-row `INSERT`s: **670 statements** for the same file (batch 500), and about half the bytes, because the SQL text is no longer repeated per row. The rules did not change: same transformations, same skips, same ids, same links.

- Rows nobody reads back (calls, events, reminders, handovers, phone keys…) are queued and written in batches.
- Rows whose new id later rows need (uploads, leads, bookings, accounts cases) are written in batches too. One multi-row `INSERT` hands out consecutive ids, and that is **checked after every batch** (count, lowest and highest id); if the server numbers differently (`auto_increment_increment` ≠ 1, or any mismatch) the import stops and nothing is saved, or falls back to one row at a time.
- The "one live booking per lead" and "one case per booking" rules are applied in code first; if the database still refuses a batch, that batch is redone row by row exactly as before.
- Foreign-key checks, unique checks and schema are untouched. No table is truncated, dropped or deleted from.

## Safety, retry and resume

The whole import is **one transaction** and ends with integrity checks inside it:

- every source row was imported or skipped with a reason;
- row counts in the database match what was imported;
- no row points at a missing row or at another company's row (leads → campaigns/owners/uploads/services, bookings, calls, events, handovers, phone keys, accounts);
- no lead has two live bookings, no phone number is registered twice.

If any check fails, or anything fails at all, **everything is rolled back** and the run reports failure. A failed or interrupted run therefore leaves nothing behind, so the retry is simply to run the same command again; a company that already holds leads is refused, so a finished import can never be applied twice. There is deliberately no partial "resume": it would need progress markers in the database (schema change) and could leave half-imported data. With a few hundred statements the full run is short enough that starting over is the safer recovery.

Progress is printed per table (rows, percentage of source rows, batch number, elapsed, estimated time left), and the run ends with a report (rows, statements, seconds, rows/second, the checks that passed).

## Where to run it

From your machine it is a few hundred round trips plus ~26 MB of data. A temporary worker inside the Railway project (private network, no proxy) would remove most of the per-statement latency, but it needs the 35 MB file inside the container and a second process next to the production API. **Run the dry run from your machine first; only if its time is still too long, use the worker:**

1. Put `legacy-export.json` in the backend service container (for example through `railway ssh`).
2. In that same shell (it already has the Railway database variables, so `DATABASE_URL` is not typed anywhere): `node dist/cli/import-legacy.js --file legacy-export.json --company <id> --owner-email <email> --dry-run`.
3. Delete the file afterwards. The importer never prints connection strings or passwords.

## Measured vs expected

| | Old | New |
|---|---|---|
| Statements (real export) | 170,612 | 670 (batch 500) · 476 (batch 1000) |
| Data sent | 51.4 MB | 26.1 MB |
| In-process time (local stand-in) | 1.1 s | 0.4 s |
| Database state after import | reference | identical in all 32 tables, at batch sizes 1, 7, 100, 500, 1000 |
| Time against Railway | hours (observed) | **not measured yet**: expect minutes; the dry run prints the real number |

The comparison was run on a SQLite stand-in that keeps MySQL's relevant rules (ids from a multi-row insert, `INSERT IGNORE`, one live booking per lead, unique slug/email/phone key). MySQL itself was not available where this was built: the existing `legacy-import` e2e test (now also covering batch sizes and the checks) runs against MySQL in CI, and the `--dry-run` above runs the real thing against Railway's MySQL without saving.
