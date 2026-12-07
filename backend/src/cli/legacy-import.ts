import { randomBytes, randomUUID } from 'crypto';
import { toCanonicalPhone } from '../common/phone/phone';
import { cairoDateTime } from '../common/clock/cairo-clock';
import { SYSTEM_ROLE_KEYS } from '../modules/rbac/permissions.catalogue';

/** Minimal shape of a mysql2/promise connection, so tests and the CLI can both supply one. */
export interface Conn {
  query(sql: string, params?: any[]): Promise<[any, any]>;
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

export interface LegacyDump { tables: Record<string, Record<string, any>[]> }
export interface ImportOptions {
  companyId: string;
  /** Real email for the old super_admin (everyone else gets a placeholder; they log in by phone anyway). */
  ownerEmail?: string;
  dryRun?: boolean;
  log?: (m: string) => void;
  /** Rows per multi-row INSERT (default 500, 1-5000). Larger batches mean fewer round trips; each is also capped by size. */
  batchSize?: number;
}
export interface ImportReport {
  counts: Record<string, number>;
  skipped: Record<string, number>;
  warnings: string[];
  /** SQL statements sent to the database, and wall-clock time of the whole import (including validation). */
  statements: number;
  elapsedMs: number;
  /** Per target table: rows written and how many INSERT statements it took. */
  perTable: Record<string, { rows: number; batches: number }>;
  /** What the post-import checks verified (the import is rolled back if any of them fails). */
  validation: string[];
}

const ROLE_MAP: Record<string, string> = { sales: 'sales', team_lead: 'team_lead', admin: 'admin', super_admin: 'owner' };
const LEAD_STATUS = new Set(['new', 'no_answer', 'interested', 'very_interested', 'follow_up', 'booked', 'examined', 'no_show', 'not_interested', 'unreachable']);
const LEAD_SOURCE = new Set(['upload', 'sheet', 'public_form', 'manual_admin', 'manual_rep', 'unknown']);
const BOOKING_STATUS = new Set(['scheduled', 'examined', 'no_show', 'cancelled']);

/** SQLite text stamps ('YYYY-MM-DD HH:MM:SS', sometimes ISO) → what MySQL datetime(3) accepts. */
export function stamp(v: any): string | null {
  if (v == null || v === '') return null;
  const s = String(v).trim().replace('T', ' ').replace(/Z$/, '');
  const m = /^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?))?/.exec(s);
  if (!m) return null;
  const t = m[2] ?? '00:00:00';
  return `${m[1]} ${t.length === 5 ? t + ':00' : t.slice(0, 12)}`;
}
/** The original kept a visit time as the Cairo wall time the rep typed; MySQL keeps instants (UTC). */
export function wallStampToUtc(v: any): string | null {
  const s = stamp(v);
  if (!s) return null;
  return cairoDateTime(s.slice(0, 10), s.slice(11, 19)).toISOString().slice(0, 23).replace('T', ' ');
}
const nz = (v: any) => (v === undefined || v === '' ? null : v);
const num = (v: any, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

export async function importLegacy(c: Conn, dump: LegacyDump, o: ImportOptions): Promise<ImportReport> {
  const T = (n: string) => dump.tables[n] ?? [];
  const log = o.log ?? (() => undefined);
  const counts: Record<string, number> = {};
  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  const bump = (m: Record<string, number>, k: string, n = 1) => (m[k] = (m[k] ?? 0) + n);
  const t0 = Date.now();
  let statements = 0;
  const q = async (sql: string, p: any[] = []) => { statements++; return (await c.query(sql, p))[0]; };
  const insert = async (sql: string, p: any[]) => Number((await q(sql, p)).insertId);

  // ── batching ──────────────────────────────────────────────────────────────────────────────────
  // The old importer sent one INSERT per row, and each one waits for the database's answer: ~150,000 round trips, which over
  // Railway's public proxy cost tens of milliseconds each. Rows are now sent several hundred at a time. A batch is also cut
  // by size, so it stays far below MySQL's max_allowed_packet whatever the data looks like.
  const batchSize = Math.max(1, Math.min(5000, Math.floor(o.batchSize ?? 500)));
  const MAX_BATCH_BYTES = 1_000_000;
  const approx = (p: any[]) => { let n = 0; for (const v of p) n += v == null ? 4 : typeof v === 'string' ? v.length + 2 : 8; return n; };
  const split = (sql: string) => {
    const m = /^(INSERT\s+(?:IGNORE\s+)?INTO\s+`?(\w+)`?\s*\([^)]*\)\s*VALUES\s*)(\([^)]*\))\s*$/i.exec(sql.trim());
    if (!m) throw new Error(`Cannot batch this INSERT: ${sql.slice(0, 60)}`);
    return { head: m[1], table: m[2], tuple: m[3] };
  };
  const SOURCE_OF: Record<string, string> = { spec_message_templates: 'message_templates' };
  const prog = new Map<string, { rows: number; batches: number; first: number; lastLog: number }>();
  const tick = (table: string, n: number) => {
    const now = Date.now();
    const t = prog.get(table) ?? { rows: 0, batches: 0, first: now, lastLog: 0 };
    t.rows += n; t.batches++; prog.set(table, t);
    const total = table === 'lead_phones' ? 0 : T(SOURCE_OF[table] ?? table).length;
    if (now - t.lastLog < 1500 && t.rows < total) return;
    t.lastLog = now;
    const secs = (now - t.first) / 1000;
    const eta = total && t.rows < total && secs > 0 ? `, about ${Math.ceil((secs / t.rows) * (total - t.rows))}s left` : '';
    log(`  ${table.padEnd(22)} ${String(t.rows).padStart(6)}${total ? ` / ${total} (${Math.min(100, Math.round((t.rows / total) * 100))}%)` : ''}  batch ${t.batches}  ${secs.toFixed(1)}s${eta}`);
  };
  type Buf = { head: string; tuple: string; table: string; rows: number; params: any[]; bytes: number };
  const bufs = new Map<string, Buf>();
  const flushBuf = async (b: Buf) => {
    if (!b.rows) return;
    const n = b.rows; const params = b.params;
    b.rows = 0; b.params = []; b.bytes = 0;
    await q(`${b.head}${Array(n).fill(b.tuple).join(',')}`, params);
    tick(b.table, n);
  };
  /** A row nobody reads back (call results, events, ...): queued, and sent when a batch is full or at the end. */
  const bq = async (sql: string, p: any[]) => {
    let b = bufs.get(sql);
    if (!b) { b = { ...split(sql), rows: 0, params: [], bytes: 0 }; bufs.set(sql, b); }
    b.rows++; b.params.push(...p); b.bytes += approx(p);
    if (b.rows >= batchSize || b.bytes >= MAX_BATCH_BYTES) await flushBuf(b);
  };
  const flushAll = async () => { for (const b of bufs.values()) await flushBuf(b); };

  // Rows whose new id later rows need (leads, uploads, bookings, cases): one multi-row INSERT hands out consecutive ids, so the
  // first id answers for the whole batch. That is verified, never assumed; if the server does not hand out ids one by one
  // (auto_increment_increment other than 1), every row goes in on its own as before.
  let consecutive: boolean | undefined;
  const idInsert = async (sql: string, rows: any[][], retry?: (k: number) => Promise<number>): Promise<number[]> => {
    if (consecutive === undefined) consecutive = Number((await q('SELECT @@auto_increment_increment AS step'))[0]?.step) === 1;
    const { head, table, tuple } = split(sql);
    const ids: number[] = [];
    for (let i = 0; i < rows.length; ) {
      let j = i; let bytes = 0;
      while (j < rows.length && j - i < batchSize && bytes < MAX_BATCH_BYTES) bytes += approx(rows[j++]);
      const chunk = rows.slice(i, j);
      if (!consecutive) {
        for (let k = 0; k < chunk.length; k++) ids.push(retry ? await retry(i + k) : await insert(sql, chunk[k]));
      } else {
        try {
          const res = await q(`${head}${Array(chunk.length).fill(tuple).join(',')}`, chunk.flat());
          const first = Number(res.insertId);
          const last = first + chunk.length - 1;
          const [chk] = await q(`SELECT COUNT(*) AS n, MIN(id) AS lo, MAX(id) AS hi FROM ${table} WHERE company_id = ? AND id BETWEEN ? AND ?`, [o.companyId, first, last]);
          if (Number(res.affectedRows) !== chunk.length || Number(chk.n) !== chunk.length || Number(chk.lo) !== first || Number(chk.hi) !== last) {
            throw new Error(`${table}: the database did not number a batch consecutively. Nothing was saved; run again with --batch-size 1.`);
          }
          for (let k = 0; k < chunk.length; k++) ids.push(first + k);
        } catch (e: any) {
          if (e?.code !== 'ER_DUP_ENTRY' || !retry) throw e;
          for (let k = 0; k < chunk.length; k++) ids.push(await retry(i + k));
        }
      }
      tick(table, chunk.length);
      i = j;
    }
    return ids;
  };

  // ── checks after the import, still inside the transaction: if one fails the whole import is rolled back ──
  const validate = async (): Promise<string[]> => {
    const ok: string[] = []; const bad: string[] = [];
    const verdict = (good: boolean, okText: string, badText: string) => (good ? ok : bad).push(good ? okText : badText);
    // 1. every source row is accounted for: imported, or skipped with a reason
    const accounting: [string, string, string?][] = [
      ['doctors', 'doctors'], ['services', 'services'], ['campaigns', 'campaigns', 'campaigns'], ['uploads', 'uploads', 'uploads'], ['bookings', 'bookings', 'bookings'],
      ['booking_events', 'booking_events', 'booking_events'], ['call_results', 'call_results', 'call_results'], ['reminders', 'reminders', 'reminders'],
      ['lead_handovers', 'lead_handovers', 'lead_handovers'], ['call_log_entries', 'call_log_entries', 'call_log_entries'], ['doctor_messages', 'doctor_messages', 'doctor_messages'],
      ['claim_attempts', 'claim_attempts', 'claim_attempts'], ['daily_stats', 'daily_stats', 'daily_stats'], ['rep_targets', 'rep_targets', 'rep_targets'],
      ['rep_target_history', 'rep_target_history', 'rep_target_history'], ['attendance_records', 'attendance_records', 'attendance_records'], ['badge_overrides', 'badge_overrides', 'badge_overrides'],
      ['message_templates', 'message_templates'], ['fin_employees', 'fin_employees'], ['fin_cases', 'fin_cases'], ['fin_case_followups', 'fin_case_followups', 'fin_case_followups'],
      ['fin_payroll', 'fin_payroll', 'fin_payroll'], ['clinic_portals', 'clinic_portals', 'clinic_portals'], ['doctor_sheets', 'doctor_sheets', 'doctor_sheets'], ['users', 'users'],
    ];
    const unaccounted = accounting.filter(([src, key, skip]) => T(src).length !== (counts[key] ?? 0) + (skip ? skipped[skip] ?? 0 : 0)).map(([src]) => src);
    const leadsIn = T('leads').length === (counts.leads ?? 0) + (skipped.leads_without_campaign ?? 0);
    verdict(!unaccounted.length && leadsIn, 'every source row was imported or skipped with a reason', `source rows not accounted for: ${[...unaccounted, ...(leadsIn ? [] : ['leads'])].join(', ')}`);
    // 2. what is in the database for this company matches what was imported (>= where the company may already hold its own rows)
    const inDb = async (table: string) => Number((await q(`SELECT COUNT(*) AS n FROM ${table} WHERE company_id = ?`, [o.companyId]))[0].n);
    const dbCounts: [string, string, boolean][] = [
      ['users', 'users', true], ['users', 'company_memberships', true], ['teams', 'teams', true], ['services', 'services', true], ['doctors', 'doctors', false], ['user_doctors', 'user_doctors', false],
      ['campaigns', 'campaigns', false], ['uploads', 'uploads', false], ['leads', 'leads', false], ['bookings', 'bookings', false], ['booking_events', 'booking_events', false],
      ['call_results', 'call_results', false], ['reminders', 'reminders', false], ['lead_handovers', 'lead_handovers', false], ['call_log_entries', 'call_log_entries', false],
      ['doctor_messages', 'doctor_messages', false], ['claim_attempts', 'claim_attempts', false], ['daily_stats', 'daily_stats', false], ['rep_targets', 'rep_targets', false],
      ['rep_target_history', 'rep_target_history', false], ['attendance_records', 'attendance_records', false], ['badge_overrides', 'badge_overrides', false],
      ['message_templates', 'spec_message_templates', false], ['fin_employees', 'fin_employees', false], ['fin_cases', 'fin_cases', false], ['fin_case_followups', 'fin_case_followups', false],
      ['fin_payroll', 'fin_payroll', false], ['clinic_portals', 'clinic_portals', false], ['doctor_sheets', 'doctor_sheets', false],
    ];
    const wrong: string[] = [];
    for (const [key, table, atLeast] of dbCounts) {
      const want = counts[key] ?? 0; const have = await inDb(table);
      if (atLeast ? have < want : have !== want) wrong.push(`${table} (imported ${want}, found ${have})`);
    }
    verdict(!wrong.length, 'row counts in the database match what was imported', `row counts differ: ${wrong.join('; ')}`);
    // 3. links and company ownership: nothing points at a missing row or at another company's row
    const link = async (label: string, child: string, col: string, parent: string, parentCol = 'id') => {
      const n = Number((await q(`SELECT COUNT(*) AS n FROM ${child} x LEFT JOIN ${parent} p ON p.${parentCol} = x.${col} AND p.company_id = x.company_id WHERE x.company_id = ? AND x.${col} IS NOT NULL AND p.${parentCol} IS NULL`, [o.companyId]))[0].n);
      verdict(n === 0, `${label} all point at rows of the same company`, `${label}: ${n} point at a missing row or another company's row`);
    };
    await link('leads → campaigns', 'leads', 'campaign_id', 'campaigns');
    await link('leads → owners', 'leads', 'owner_user_id', 'users');
    await link('leads → uploads', 'leads', 'upload_id', 'uploads');
    await link('leads → services', 'leads', 'service_id', 'services');
    await link('campaigns → doctors', 'campaigns', 'doctor_id', 'doctors');
    await link('uploads → campaigns', 'uploads', 'campaign_id', 'campaigns');
    await link('bookings → leads', 'bookings', 'lead_id', 'leads');
    await link('bookings → staff', 'bookings', 'booked_by_user_id', 'users');
    await link('booking events → bookings', 'booking_events', 'booking_id', 'bookings');
    await link('call results → leads', 'call_results', 'lead_id', 'leads');
    await link('call results → staff', 'call_results', 'user_id', 'users');
    await link('handovers → leads', 'lead_handovers', 'lead_id', 'leads');
    await link('phone keys → leads', 'lead_phones', 'lead_id', 'leads');
    await link('accounts cases → bookings', 'fin_cases', 'booking_id', 'bookings');
    await link('case follow-ups → cases', 'fin_case_followups', 'case_id', 'fin_cases');
    await link('payroll → employees', 'fin_payroll', 'employee_id', 'fin_employees');
    // 4. duplicates
    const live = Number((await q("SELECT COUNT(*) AS n FROM (SELECT lead_id FROM bookings WHERE company_id = ? AND status = 'scheduled' GROUP BY lead_id HAVING COUNT(*) > 1) d", [o.companyId]))[0].n);
    verdict(live === 0, 'no lead has two live bookings', `${live} leads have two live bookings`);
    const dupPhones = Number((await q('SELECT COUNT(*) AS n FROM (SELECT phone_key FROM lead_phones WHERE company_id = ? GROUP BY phone_key HAVING COUNT(*) > 1) d', [o.companyId]))[0].n);
    verdict(dupPhones === 0, 'no phone number is registered twice', `${dupPhones} phone numbers are registered twice`);
    const owners = Number((await q("SELECT COUNT(*) AS n FROM company_memberships WHERE company_id = ? AND role = 'owner'", [o.companyId]))[0].n);
    if (T('users').length && owners === 0) warnings.push('The company has no member with the owner role after the import.');
    if (bad.length) throw new Error(`Validation failed, nothing was saved:\n  - ${bad.join('\n  - ')}`);
    return ok;
  };

  const [company] = await q('SELECT id FROM companies WHERE id = ?', [o.companyId]);
  if (!company) throw new Error(`Company ${o.companyId} does not exist. Create it first (platform admin), then import into it.`);
  const [{ n: existingLeads }] = await q('SELECT COUNT(*) AS n FROM leads WHERE company_id = ?', [o.companyId]);
  if (Number(existingLeads) > 0) throw new Error('This company already has leads. Import only into an empty company (no partial re-imports).');
  // system roles exist as code defaults (a company only has rows for its own custom roles / overrides)
  const roles = [...SYSTEM_ROLE_KEYS, ...(await q('SELECT `key` FROM roles WHERE company_id = ?', [o.companyId])).map((r: any) => r.key)];

  let validation: string[] = [];
  await c.beginTransaction();
  try {
    // ── teams from the old group ids ────────────────────────────────────────────────────────────
    const teamOf = new Map<number, number>();
    const groups = new Set<number>();
    for (const r of [...T('users'), ...T('doctors')]) if (r.group_id != null) groups.add(Number(r.group_id));
    for (const g of [...groups].sort((a, b) => a - b)) {
      const [ex] = await q('SELECT id FROM teams WHERE company_id = ? AND code = ?', [o.companyId, `G${g}`]);
      teamOf.set(g, ex ? Number(ex.id) : await insert('INSERT INTO teams (company_id, name, code) VALUES (?,?,?)', [o.companyId, `فريق ${g}`, `G${g}`]));
      bump(counts, 'teams');
    }

    // ── users ───────────────────────────────────────────────────────────────────────────────────
    const userOf = new Map<number, string>();
    const usedEmails = new Set<string>();
    let ownerEmailUsed = false;
    for (const u of T('users')) {
      const role = ROLE_MAP[u.role] ?? 'sales';
      if (!ROLE_MAP[u.role]) warnings.push(`User "${u.name}" had the old role "${u.role}", which has no equivalent: imported as "sales" (least access). Change it from the accounts page if needed.`);
      if (!roles.includes(role)) throw new Error(`The company has no "${role}" role. Was it created through the normal flow?`);
      let key = toCanonicalPhone(u.phone);
      // a phone can sign in to only one active account on the platform: if another account already owns it, the imported user keeps the
      // data but gets no phone login (the platform admin can give them another number from the accounts page)
      if (key) {
        const [clash] = await q("SELECT id FROM users WHERE phone_key = ? AND status IN ('active','pending')", [key]);
        if (clash) { warnings.push(`User "${u.name}": the phone ${u.phone} already belongs to another account on the platform, so it was imported without a login phone.`); key = null; }
      }
      let email = `${key ?? 'user' + u.id}@import.invalid`;
      if (role === 'owner' && o.ownerEmail && !ownerEmailUsed) { email = o.ownerEmail.trim().toLowerCase(); ownerEmailUsed = true; }
      while (usedEmails.has(email)) email = `u${u.id}.${email}`;
      usedEmails.add(email);
      const [taken] = await q('SELECT id FROM users WHERE email = ?', [email]);
      if (taken) throw new Error(`Email ${email} is already used by another account.`);
      const id = randomUUID();
      const active = u.active == null || Number(u.active) === 1;
      await q(
        'INSERT INTO users (id, name, email, password_hash, phone, phone_key, company_id, status, must_change_password, created_at) VALUES (?,?,?,?,?,?,?,?,0,?)',
        [id, u.name, email, u.password_hash, u.phone, key, o.companyId, active ? 'active' : 'inactive', stamp(u.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')],
      );
      await q(
        'INSERT INTO company_memberships (id, company_id, user_id, role, status, team_id, unrestricted, deactivated_at) VALUES (?,?,?,?,?,?,?,?)',
        [randomUUID(), o.companyId, id, role, active ? 'active' : 'inactive', u.group_id != null ? teamOf.get(Number(u.group_id)) ?? null : null, Number(u.unrestricted) === 1 ? 1 : 0, active ? null : new Date().toISOString().slice(0, 19).replace('T', ' ')],
      );
      userOf.set(Number(u.id), id);
      bump(counts, 'users');
    }
    if (o.ownerEmail && !ownerEmailUsed) warnings.push('No super_admin found in the old data: --owner-email was not applied.');
    const U = (id: any) => (id == null ? null : userOf.get(Number(id)) ?? null);

    // ── doctors ─────────────────────────────────────────────────────────────────────────────────
    const doctorOf = new Map<number, number>();
    for (const d of T('doctors')) {
      let slug: string | null = nz(d.slug);
      if (slug) {
        let n = 1; let cand = slug;
        while ((await q('SELECT id FROM doctors WHERE slug = ?', [cand])).length) cand = `${slug}-${++n}`;
        slug = cand;
      }
      const id = await insert(
        'INSERT INTO doctors (company_id, team_id, name, city, phone, whatsapp, address, maps_url, hours, facebook_url, instagram_url, notes, active, slug, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [o.companyId, d.group_id != null ? teamOf.get(Number(d.group_id)) ?? null : null, d.name, nz(d.city), nz(d.phone), nz(d.whatsapp), nz(d.address), nz(d.maps_url), nz(d.hours), nz(d.facebook_url), nz(d.instagram_url), nz(d.notes), d.active == null || Number(d.active) === 1 ? 1 : 0, slug, stamp(d.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')],
      );
      doctorOf.set(Number(d.id), id);
      bump(counts, 'doctors');
    }
    for (const u of T('users')) {
      const uid = userOf.get(Number(u.id));
      const ranks: [string, any][] = [['primary', u.primary_doctor_id], ['secondary', u.secondary_doctor_id], ['tertiary', u.tertiary_doctor_id]];
      const seen = new Set<number>();
      for (const [rank, old] of ranks) {
        const did = old != null ? doctorOf.get(Number(old)) : undefined;
        if (!uid || !did || seen.has(did)) continue;
        seen.add(did);
        await bq('INSERT INTO user_doctors (company_id, user_id, doctor_id, `rank`) VALUES (?,?,?,?)', [o.companyId, uid, did, rank]);
        bump(counts, 'user_doctors');
      }
    }

    // ── services, campaigns, uploads ───────────────────────────────────────────────────────────
    const serviceOf = new Map<number, number>();
    for (const s of T('services')) {
      const [ex] = await q('SELECT id FROM services WHERE company_id = ? AND name = ?', [o.companyId, s.name]);
      serviceOf.set(Number(s.id), ex ? Number(ex.id) : await insert('INSERT INTO services (company_id, name, active, created_at) VALUES (?,?,?,?)', [o.companyId, s.name, Number(s.active ?? 1) ? 1 : 0, stamp(s.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]));
      bump(counts, 'services');
    }
    const campaignOf = new Map<number, number>();
    for (const cp of T('campaigns')) {
      const did = doctorOf.get(Number(cp.doctor_id));
      if (!did) { bump(skipped, 'campaigns'); continue; }
      campaignOf.set(Number(cp.id), await insert('INSERT INTO campaigns (company_id, doctor_id, name, created_at) VALUES (?,?,?,?)', [o.companyId, did, cp.name, stamp(cp.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]));
      bump(counts, 'campaigns');
    }
    const uploadOf = new Map<number, number>();
    {
      const sql = 'INSERT INTO uploads (company_id, campaign_id, uploaded_by, filename, total_rows, valid_count, duplicate_count, invalid_count, created_at) VALUES (?,?,?,?,?,?,?,?,?)';
      const rows: any[][] = []; const olds: number[] = [];
      for (const up of T('uploads')) {
        const cid = campaignOf.get(Number(up.campaign_id));
        if (!cid) { bump(skipped, 'uploads'); continue; }
        rows.push([o.companyId, cid, U(up.uploaded_by), nz(up.filename), num(up.total_rows), num(up.valid_count), num(up.duplicate_count), num(up.invalid_count), stamp(up.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]);
        olds.push(Number(up.id));
      }
      (await idInsert(sql, rows)).forEach((id, k) => { uploadOf.set(olds[k], id); bump(counts, 'uploads'); });
    }

    // ── leads (+ their phone keys) ──────────────────────────────────────────────────────────────
    const leadOf = new Map<number, number>();
    {
      const sql = 'INSERT INTO leads (company_id, name, phone, whatsapp_phone, alt_name, alt_phone, status, owner_user_id, claimed_at, first_claimed_at, campaign_id, upload_id, service_id, source, notes, whatsapp_count, whatsapp_sent_at, client_contact_at, client_contact_via, client_contact_note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';
      const rows: any[][] = []; const src: any[] = [];
      // lead_notes (the old app's note timeline) has no table here: each note that is not already in the lead's notes
      // text is added to it, newest last, with its date, so nothing a rep wrote is lost
      const extraNotes = new Map<number, string[]>();
      const notesText = new Map<number, string>(T('leads').map((l) => [Number(l.id), String(l.notes ?? '')]));
      for (const n of [...T('lead_notes')].sort((a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')) || num(a.id) - num(b.id))) {
        const body = String(n.body ?? '').trim();
        const lid = Number(n.lead_id);
        if (!body || (notesText.get(lid) ?? '').includes(body)) continue;
        const day = (stamp(n.created_at) ?? '').slice(0, 10);
        extraNotes.set(lid, [...(extraNotes.get(lid) ?? []), day ? `[${day}] ${body}` : body]);
        bump(counts, 'lead_notes_merged');
      }
      const notesOf = (l: any) => {
        const extra = extraNotes.get(Number(l.id));
        if (!extra) return nz(l.notes);
        return [String(l.notes ?? '').trim(), ...extra].filter(Boolean).join('\n');
      };
      for (const l of T('leads')) {
        const cid = l.campaign_id != null ? campaignOf.get(Number(l.campaign_id)) : undefined;
        if (!cid) { bump(skipped, 'leads_without_campaign'); continue; }
        const status = LEAD_STATUS.has(l.status) ? l.status : 'new';
        const source = LEAD_SOURCE.has(l.source) ? l.source : null;
        rows.push([o.companyId, l.name, l.phone, nz(l.whatsapp_phone), nz(l.alt_name), nz(l.alt_phone), status, U(l.assigned_user_id), stamp(l.claimed_at), stamp(l.first_claimed_at), cid, l.upload_id != null ? uploadOf.get(Number(l.upload_id)) ?? null : null, l.service_id != null ? serviceOf.get(Number(l.service_id)) ?? null : null, source, notesOf(l), num(l.whatsapp_count), stamp(l.whatsapp_sent_at), stamp(l.client_contact_at), nz(l.client_contact_via), nz(l.client_contact_note), stamp(l.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]);
        src.push(l);
      }
      const ids = await idInsert(sql, rows);
      // the phone keys go in the same order as before, so when two leads share a number the earlier one keeps it (INSERT IGNORE)
      for (let k = 0; k < src.length; k++) {
        const l = src[k]; const id = ids[k];
        leadOf.set(Number(l.id), id);
        bump(counts, 'leads');
        for (const [kind, raw] of [['phone', l.phone], ['whatsapp', l.whatsapp_phone], ['alt', l.alt_phone]] as const) {
          const key = raw ? toCanonicalPhone(raw) : null;
          if (key && key.length <= 20) await bq('INSERT IGNORE INTO lead_phones (company_id, lead_id, kind, phone_key) VALUES (?,?,?,?)', [o.companyId, id, kind, key]);
        }
      }
    }
    const L = (id: any) => (id == null ? null : leadOf.get(Number(id)) ?? null);

    // ── bookings and their events ──────────────────────────────────────────────────────────────
    const bookingOf = new Map<number, number>();
    {
      const sql = 'INSERT INTO bookings (company_id, lead_id, booked_by_user_id, service_id, contacted_at, scheduled_for, reminder_owner_user_id, reminder_call_at, reminder_outcome, status, notes, created_at, case_name, reminder_message_at, reminder_no_answer_count, reminder_first_no_answer_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';
      const rows: any[][] = []; const keep: { b: any; params: (st: string) => any[]; status: string }[] = [];
      const liveLeads = new Set<number>(); // the database allows one "scheduled" booking per lead
      for (const b of T('bookings')) {
        const lead = L(b.lead_id); const booker = U(b.booked_by_user_id);
        if (!lead || !booker) { bump(skipped, 'bookings'); continue; }
        let status = BOOKING_STATUS.has(b.status) ? b.status : 'cancelled';
        const params = (st: string) => [o.companyId, lead, booker, b.service_id != null ? serviceOf.get(Number(b.service_id)) ?? null : null, stamp(b.contacted_at) ?? stamp(b.created_at), wallStampToUtc(b.scheduled_for), U(b.reminder_owner_user_id) ?? booker, stamp(b.reminder_call_at), nz(b.reminder_outcome), st, nz(b.notes), stamp(b.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' '), nz(b.case_name), stamp(b.reminder_message_at), num(b.reminder_no_answer_count), stamp(b.reminder_first_no_answer_at)];
        if (!stamp(b.scheduled_for)) { bump(skipped, 'bookings'); continue; }
        if (status === 'scheduled') {
          if (liveLeads.has(lead)) { status = 'cancelled'; bump(skipped, 'duplicate_live_bookings_cancelled'); } else liveLeads.add(lead);
        }
        rows.push(params(status)); keep.push({ b, params, status });
      }
      const retry = async (k: number) => {
        // a batch the database refused is redone one row at a time, exactly as the row-by-row importer did
        const { params, status } = keep[k];
        try { return await insert(sql, params(status)); } catch (e: any) {
          if (e?.code !== 'ER_DUP_ENTRY' || status !== 'scheduled') throw e;
          bump(skipped, 'duplicate_live_bookings_cancelled');
          return insert(sql, params('cancelled'));
        }
      };
      (await idInsert(sql, rows, retry)).forEach((id, k) => { bookingOf.set(Number(keep[k].b.id), id); bump(counts, 'bookings'); });
    }
    for (const ev of T('booking_events')) {
      const bid = bookingOf.get(Number(ev.booking_id));
      if (!bid) { bump(skipped, 'booking_events'); continue; }
      await bq('INSERT INTO booking_events (company_id, booking_id, kind, detail, by_user_id, at) VALUES (?,?,?,?,?,?)', [o.companyId, bid, ev.kind, nz(ev.detail), U(ev.by_user_id), stamp(ev.at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]);
      bump(counts, 'booking_events');
    }

    // ── calls, reminders, handovers, device call log, doctor messages ──────────────────────────
    for (const r of T('call_results')) {
      const lead = L(r.lead_id); const user = U(r.user_id);
      if (!lead || !user) { bump(skipped, 'call_results'); continue; }
      await bq('INSERT INTO call_results (company_id, lead_id, user_id, outcome, created_at, kind, direction, duration_seconds, booking_id) VALUES (?,?,?,?,?,?,?,?,?)', [o.companyId, lead, user, r.outcome, stamp(r.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' '), ['lead', 'manual', 'reminder'].includes(r.kind) ? r.kind : 'lead', nz(r.direction), r.duration_seconds == null ? null : num(r.duration_seconds), r.booking_id != null ? bookingOf.get(Number(r.booking_id)) ?? null : null]);
      bump(counts, 'call_results');
    }
    for (const r of T('reminders')) {
      const lead = L(r.lead_id); const user = U(r.user_id);
      if (!lead || !user || !stamp(r.remind_at)) { bump(skipped, 'reminders'); continue; }
      await bq('INSERT INTO reminders (company_id, lead_id, user_id, remind_at, created_at, reason) VALUES (?,?,?,?,?,?)', [o.companyId, lead, user, stamp(r.remind_at), stamp(r.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' '), nz(r.reason)]);
      bump(counts, 'reminders');
    }
    for (const h of T('lead_handovers')) {
      const lead = L(h.lead_id);
      if (!lead) { bump(skipped, 'lead_handovers'); continue; }
      await bq('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts, created_at) VALUES (?,?,?,?,?,?,?)', [o.companyId, lead, U(h.from_user_id), U(h.to_user_id), h.reason, num(h.attempts), stamp(h.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]);
      bump(counts, 'lead_handovers');
    }
    for (const e of T('call_log_entries')) {
      const user = U(e.user_id);
      if (!user) { bump(skipped, 'call_log_entries'); continue; }
      await bq('INSERT INTO call_log_entries (company_id, user_id, phone_number, lead_id, direction, duration_seconds, occurred_at, device_call_id, cached_name, phone_account_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', [o.companyId, user, String(e.phone_number).slice(0, 30), L(e.lead_id), e.direction, num(e.duration_seconds), num(e.occurred_at), e.device_call_id == null ? null : num(e.device_call_id), nz(e.cached_name), nz(e.phone_account_id), stamp(e.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]);
      bump(counts, 'call_log_entries');
    }
    for (const m of T('doctor_messages')) {
      const did = doctorOf.get(Number(m.doctor_id));
      if (!did) { bump(skipped, 'doctor_messages'); continue; }
      await bq('INSERT INTO doctor_messages (company_id, doctor_id, title, body, sort_order, created_at) VALUES (?,?,?,?,?,?)', [o.companyId, did, m.title, m.body, num(m.sort_order), stamp(m.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]);
      bump(counts, 'doctor_messages');
    }

    // ── phase 2: targets, attendance, daily stats, templates, accounts, portals, sheets ────────
    const NOW = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
    for (const r of T('claim_attempts')) {
      const user = U(r.user_id);
      if (!user) { bump(skipped, 'claim_attempts'); continue; }
      await bq('INSERT INTO claim_attempts (company_id, user_id, result, requested, claimed, created_at) VALUES (?,?,?,?,?,?)', [o.companyId, user, r.result, r.requested == null ? null : num(r.requested), r.claimed == null ? null : num(r.claimed), stamp(r.created_at) ?? NOW()]);
      bump(counts, 'claim_attempts');
    }
    for (const r of T('daily_stats')) {
      const user = U(r.user_id);
      if (!user || !r.stat_date) { bump(skipped, 'daily_stats'); continue; }
      await bq(
        'INSERT INTO daily_stats (company_id, user_id, stat_date, answered_count, no_answer_count, talk_seconds, active_work_seconds, work_start_at, work_end_at, incoming_count, outgoing_count, missed_count, incoming_talk_seconds, ring_seconds_total, ring_sample_count, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [o.companyId, user, String(r.stat_date).slice(0, 10), num(r.answered_count), num(r.no_answer_count), num(r.talk_seconds), num(r.active_work_seconds), nz(r.work_start_at), nz(r.work_end_at), num(r.incoming_count), num(r.outgoing_count), num(r.missed_count), num(r.incoming_talk_seconds), num(r.ring_seconds_total), num(r.ring_sample_count), stamp(r.updated_at) ?? NOW()],
      );
      bump(counts, 'daily_stats');
    }
    for (const r of T('rep_targets')) {
      const user = U(r.user_id);
      if (!user) { bump(skipped, 'rep_targets'); continue; }
      await bq('INSERT INTO rep_targets (company_id, user_id, calls_target, minutes_target, updated_at, updated_by) VALUES (?,?,?,?,?,?)', [o.companyId, user, r.calls_target == null ? null : num(r.calls_target), r.minutes_target == null ? null : num(r.minutes_target), stamp(r.updated_at) ?? NOW(), U(r.updated_by)]);
      bump(counts, 'rep_targets');
    }
    for (const r of T('rep_target_history')) {
      const user = U(r.user_id);
      if (!user || !r.effective_from) { bump(skipped, 'rep_target_history'); continue; }
      await bq('INSERT INTO rep_target_history (company_id, user_id, calls_target, minutes_target, effective_from, set_by, created_at) VALUES (?,?,?,?,?,?,?)', [o.companyId, user, r.calls_target == null ? null : num(r.calls_target), r.minutes_target == null ? null : num(r.minutes_target), String(r.effective_from).slice(0, 10), U(r.set_by), stamp(r.created_at) ?? NOW()]);
      bump(counts, 'rep_target_history');
    }
    for (const r of T('attendance_records')) {
      const user = U(r.user_id);
      if (!user) { bump(skipped, 'attendance_records'); continue; }
      await bq('INSERT INTO attendance_records (company_id, user_id, on_date, kind, from_time, to_time, approved, note, recorded_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', [o.companyId, user, String(r.on_date).slice(0, 10), r.kind, nz(r.from_time), nz(r.to_time), Number(r.approved ?? 1) ? 1 : 0, nz(r.note), U(r.recorded_by), stamp(r.created_at) ?? NOW()]);
      bump(counts, 'attendance_records');
    }
    for (const r of T('badge_overrides')) {
      const user = U(r.user_id);
      if (!user) { bump(skipped, 'badge_overrides'); continue; }
      await bq('INSERT INTO badge_overrides (company_id, user_id, on_date, reason, status, recorded_by, created_at) VALUES (?,?,?,?,?,?,?)', [o.companyId, user, String(r.on_date).slice(0, 10), r.reason, nz(r.status) ?? 'exempt', U(r.recorded_by), stamp(r.created_at) ?? NOW()]);
      bump(counts, 'badge_overrides');
    }
    for (const r of T('message_templates')) {
      await bq('INSERT INTO spec_message_templates (id, company_id, `key`, label, body, updated_by, updated_at) VALUES (?,?,?,?,?,?,?)', [randomUUID(), o.companyId, r.key, r.label, r.body, U(r.updated_by), stamp(r.updated_at) ?? NOW()]);
      bump(counts, 'message_templates');
    }

    // accounts (finance): employees → cases → case follow-ups, payroll lines
    const employeeOf = new Map<number, number>();
    for (const e of T('fin_employees')) {
      employeeOf.set(Number(e.id), await insert(
        'INSERT INTO fin_employees (company_id, user_id, name, salary, joined_on, left_on, status, group_name, bonus_per_case, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        [o.companyId, U(e.user_id), e.name, e.salary == null ? null : num(e.salary), nz(e.joined_on), nz(e.left_on), nz(e.status) ?? 'active', nz(e.group_name), e.bonus_per_case == null ? null : num(e.bonus_per_case), nz(e.notes), stamp(e.created_at) ?? NOW(), stamp(e.updated_at) ?? NOW()],
      ));
      bump(counts, 'fin_employees');
    }
    const caseOf = new Map<number, number>();
    {
      const sql = 'INSERT INTO fin_cases (company_id, day, doctor_id, clinic_name, case_name, phone, employee_id, employee_name, arrived, plan_started, plan_started_on, notes, booking_id, source, flags, created_by, bonus_paid_at, followup_user_id, followup_next_on, followup_closed_at, followup_closed_reason, followup_reopened_at, plan_reported_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';
      const rows: any[][] = []; const keep: { c: any; row: (b: number | null) => any[]; booking: number | null }[] = [];
      const usedBookings = new Set<number>(); // a booking can be linked to one accounts case only
      for (const c of T('fin_cases')) {
        let booking = c.booking_id != null ? bookingOf.get(Number(c.booking_id)) ?? null : null;
        const row = (b: number | null) => [o.companyId, String(c.day).slice(0, 10), c.doctor_id != null ? doctorOf.get(Number(c.doctor_id)) ?? null : null, nz(c.clinic_name), nz(c.case_name), nz(c.phone), c.employee_id != null ? employeeOf.get(Number(c.employee_id)) ?? null : null, nz(c.employee_name), Number(c.arrived ?? 1) ? 1 : 0, Number(c.plan_started ?? 0) ? 1 : 0, nz(c.plan_started_on), nz(c.notes), b, nz(c.source) ?? 'manual', nz(c.flags), U(c.created_by), stamp(c.bonus_paid_at), U(c.followup_user_id), nz(c.followup_next_on), stamp(c.followup_closed_at), nz(c.followup_closed_reason), stamp(c.followup_reopened_at), U(c.plan_reported_by), stamp(c.created_at) ?? NOW(), stamp(c.updated_at) ?? NOW()];
        if (booking != null) {
          if (usedBookings.has(booking)) { booking = null; bump(skipped, 'fin_cases_booking_link_dropped'); } else usedBookings.add(booking);
        }
        rows.push(row(booking)); keep.push({ c, row, booking });
      }
      const retry = async (k: number) => {
        const { row, booking } = keep[k];
        try { return await insert(sql, row(booking)); } catch (e: any) {
          if (e?.code !== 'ER_DUP_ENTRY' || booking == null) throw e;
          bump(skipped, 'fin_cases_booking_link_dropped');
          return insert(sql, row(null));
        }
      };
      (await idInsert(sql, rows, retry)).forEach((id, k) => { caseOf.set(Number(keep[k].c.id), id); bump(counts, 'fin_cases'); });
    }
    for (const f of T('fin_case_followups')) {
      const cid = caseOf.get(Number(f.case_id)); const user = U(f.user_id);
      if (!cid || !user) { bump(skipped, 'fin_case_followups'); continue; }
      await bq('INSERT INTO fin_case_followups (company_id, case_id, user_id, outcome, note, next_on, evidence, created_at) VALUES (?,?,?,?,?,?,?,?)', [o.companyId, cid, user, f.outcome, nz(f.note), nz(f.next_on), nz(f.evidence) ?? 'manual', stamp(f.created_at) ?? NOW()]);
      bump(counts, 'fin_case_followups');
    }
    for (const p of T('fin_payroll')) {
      const eid = employeeOf.get(Number(p.employee_id));
      if (!eid) { bump(skipped, 'fin_payroll'); continue; }
      await bq('INSERT INTO fin_payroll (company_id, month, employee_id, extra_bonus, extra_note, salary_paid_at, bonus_paid_at, note, updated_at) VALUES (?,?,?,?,?,?,?,?,?)', [o.companyId, p.month, eid, num(p.extra_bonus), nz(p.extra_note), stamp(p.salary_paid_at), stamp(p.bonus_paid_at), nz(p.note), stamp(p.updated_at) ?? NOW()]);
      bump(counts, 'fin_payroll');
    }

    // clinic portals keep their link, password and on/off state
    // The slug is unique across ALL companies: a link already taken elsewhere gets a fresh random one (reported below).
    const portalSlugs = T('clinic_portals').map((r: any) => String(r.slug));
    const takenSlugs = new Set<string>();
    if (portalSlugs.length) {
      for (const row of await q(`SELECT slug FROM clinic_portals WHERE slug IN (${portalSlugs.map(() => '?').join(',')})`, portalSlugs)) takenSlugs.add(String(row.slug));
    }
    const usedSlugs = new Set<string>();
    for (const r of T('clinic_portals')) {
      const did = doctorOf.get(Number(r.doctor_id));
      if (!did) { bump(skipped, 'clinic_portals'); continue; }
      let slug = String(r.slug);
      if (takenSlugs.has(slug) || usedSlugs.has(slug)) {
        const fresh = randomBytes(8).toString('hex');
        warnings.push(`Clinic page of doctor #${r.doctor_id}: the link "${slug}" is already used on the platform, so a new link was issued (${fresh}). Send the clinic the new link from the doctor's page.`);
        slug = fresh;
      }
      usedSlugs.add(slug);
      await bq('INSERT INTO clinic_portals (company_id, doctor_id, slug, password_hash, enabled, token_version, last_seen_at, updated_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', [o.companyId, did, slug, r.password_hash, Number(r.enabled ?? 1) ? 1 : 0, num(r.token_version), stamp(r.last_seen_at), U(r.updated_by), stamp(r.created_at) ?? NOW(), stamp(r.updated_at) ?? NOW()]);
      bump(counts, 'clinic_portals');
    }
    // Google Sheet pollers are imported SWITCHED OFF: while the old app still polls the same sheets, two pollers would
    // pull every new row twice. Turn them on from the doctor's page once the old app is retired.
    const doctorNames = new Map(T('doctors').map((d) => [Number(d.id), d.name]));
    for (const r of T('doctor_sheets')) {
      const did = doctorOf.get(Number(r.doctor_id)); const cid = campaignOf.get(Number(r.campaign_id));
      if (!did || !cid) { bump(skipped, 'doctor_sheets'); continue; }
      await bq(
        'INSERT INTO doctor_sheets (company_id, doctor_id, campaign_id, label, sheet_url, columns_json, service_id, interval_minutes, enabled, next_poll_at, last_polled_at, last_status, last_message, last_added, total_added, created_at) VALUES (?,?,?,?,?,?,?,?,0,NULL,?,?,?,?,?,?)',
        [o.companyId, did, cid, nz(r.label) ?? doctorNames.get(Number(r.doctor_id)) ?? 'شيت', r.sheet_url, r.columns_json, r.service_id != null ? serviceOf.get(Number(r.service_id)) ?? null : null, num(r.interval_minutes, 30), stamp(r.last_polled_at), nz(r.last_status), nz(r.last_error), num(r.last_new_count), num(r.total_imported), stamp(r.updated_at) ?? NOW()],
      );
      bump(counts, 'doctor_sheets');
    }
    if (T('doctor_sheets').length) warnings.push('Google Sheet pollers were imported switched OFF (so nothing is pulled twice). Switch them on once the old app stops polling.');

    // «حسابات العيادات»: each doctor's deal and the months marked collected (column names read loosely: the old file's spelling).
    const pick = (r: any, ...k: string[]) => { for (const x of k) if (r[x] !== undefined && r[x] !== null && r[x] !== '') return r[x]; return null; };
    const dayOf = (v: unknown) => { const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? '')); return m ? m[1] : null; };
    const termsDone = new Set<number>();
    for (const r of T('fin_clinic_terms')) {
      const did = doctorOf.get(Number(pick(r, 'doctor_id', 'doctorId')));
      if (!did || termsDone.has(did)) { bump(skipped, 'fin_clinic_terms'); continue; }
      termsDone.add(did);
      // the old file carries two generations of columns: retainer/case_bonus/billing_day, and before them
      // fixed_monthly/price_per_case/billing; with no billing day the deal's own start day is its billing day
      const joinedOn = dayOf(pick(r, 'joined_on', 'joinedOn', 'started_on'));
      const day = pick(r, 'billing_day', 'billingDay') ?? (joinedOn ? Number(joinedOn.slice(8, 10)) : 1);
      const billingDay = Math.min(31, Math.max(1, num(day, 1)));
      const manager = nz(pick(r, 'account_manager'));
      const billing = nz(pick(r, 'billing'));
      const notes = [nz(pick(r, 'notes', 'note')), manager ? `مسؤول الحساب: ${manager}` : null, billing && billing !== 'per_case' ? `نظام المحاسبة القديم: ${billing}` : null].filter(Boolean).join('\n') || null;
      await bq(
        'INSERT INTO fin_clinic_terms (company_id, doctor_id, retainer, case_bonus, billing_day, joined_on, stopped_on, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [o.companyId, did, Number(pick(r, 'retainer', 'fixed_monthly') ?? 0) || 0, Number(pick(r, 'case_bonus', 'price_per_case', 'caseBonus', 'bonus') ?? 0) || 0, billingDay, joinedOn, dayOf(pick(r, 'stopped_on', 'stoppedOn')), notes ? String(notes).slice(0, 500) : null, stamp(r.created_at) ?? NOW(), stamp(r.updated_at) ?? NOW()],
      );
      bump(counts, 'fin_clinic_terms');
    }
    const collDone = new Set<string>();
    for (const r of T('fin_clinic_collections')) {
      const did = doctorOf.get(Number(pick(r, 'doctor_id', 'doctorId')));
      const dueOn = dayOf(pick(r, 'due_on', 'dueOn'));
      if (!did || !dueOn || !termsDone.has(did) || collDone.has(`${did}|${dueOn}`)) { bump(skipped, 'fin_clinic_collections'); continue; }
      collDone.add(`${did}|${dueOn}`);
      await bq(
        'INSERT INTO fin_clinic_collections (company_id, doctor_id, due_on, amount, note, collected_at, collected_by) VALUES (?,?,?,?,?,?,?)',
        [o.companyId, did, dueOn, Number(pick(r, 'amount', 'collected_amount') ?? 0) || 0, nz(pick(r, 'note', 'notes')), stamp(pick(r, 'collected_at', 'created_at')) ?? NOW(), U(pick(r, 'collected_by', 'created_by'))],
      );
      bump(counts, 'fin_clinic_collections');
    }

    // the weekly days off (settings.weekly_off_days): the new system's default (Friday) would otherwise apply
    const off = T('settings').find((r) => r.key === 'weekly_off_days');
    if (off && typeof off.value === 'string') {
      let days: number[] | null = null;
      try { const v = JSON.parse(off.value); if (Array.isArray(v)) days = v.filter((d: any) => Number.isInteger(d) && d >= 0 && d <= 6); } catch { days = null; }
      if (days) {
        await q("INSERT INTO spec_company_settings (id, company_id, `key`, value) VALUES (UUID(), ?, 'weekly_off_days', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [o.companyId, JSON.stringify(days)]);
        bump(counts, 'company_settings');
      }
    }

    const noHome = ['fin_payments', 'fin_expenses'].filter((t) => T(t).length);
    if (noHome.length) warnings.push(`No table for these in the new system yet, left in the old file only: ${noHome.map((t) => `${t}(${T(t).length})`).join(', ')}`);

    await flushAll();
    validation = await validate();
    if (o.dryRun) { await c.rollback(); log('Dry run: everything was rolled back.'); } else await c.commit();
  } catch (e) {
    await c.rollback().catch(() => undefined);
    throw e;
  }
  const perTable: Record<string, { rows: number; batches: number }> = {};
  for (const [t, v] of prog) perTable[t] = { rows: v.rows, batches: v.batches };
  return { counts, skipped, warnings, statements, elapsedMs: Date.now() - t0, perTable, validation };
}
