import { randomUUID } from 'crypto';
import { toCanonicalPhone } from '../common/phone/phone';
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
}
export interface ImportReport { counts: Record<string, number>; skipped: Record<string, number>; warnings: string[] }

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
const nz = (v: any) => (v === undefined || v === '' ? null : v);
const num = (v: any, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

export async function importLegacy(c: Conn, dump: LegacyDump, o: ImportOptions): Promise<ImportReport> {
  const T = (n: string) => dump.tables[n] ?? [];
  const log = o.log ?? (() => undefined);
  const counts: Record<string, number> = {};
  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  const bump = (m: Record<string, number>, k: string, n = 1) => (m[k] = (m[k] ?? 0) + n);
  const q = async (sql: string, p: any[] = []) => (await c.query(sql, p))[0];
  const insert = async (sql: string, p: any[]) => Number((await q(sql, p)).insertId);

  const [company] = await q('SELECT id FROM companies WHERE id = ?', [o.companyId]);
  if (!company) throw new Error(`Company ${o.companyId} does not exist. Create it first (platform admin), then import into it.`);
  const [{ n: existingLeads }] = await q('SELECT COUNT(*) AS n FROM leads WHERE company_id = ?', [o.companyId]);
  if (Number(existingLeads) > 0) throw new Error('This company already has leads. Import only into an empty company (no partial re-imports).');
  // system roles exist as code defaults (a company only has rows for its own custom roles / overrides)
  const roles = [...SYSTEM_ROLE_KEYS, ...(await q('SELECT `key` FROM roles WHERE company_id = ?', [o.companyId])).map((r: any) => r.key)];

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
      const key = toCanonicalPhone(u.phone);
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
        await q('INSERT INTO user_doctors (company_id, user_id, doctor_id, `rank`) VALUES (?,?,?,?)', [o.companyId, uid, did, rank]);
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
    for (const up of T('uploads')) {
      const cid = campaignOf.get(Number(up.campaign_id));
      if (!cid) { bump(skipped, 'uploads'); continue; }
      uploadOf.set(Number(up.id), await insert('INSERT INTO uploads (company_id, campaign_id, uploaded_by, filename, total_rows, valid_count, duplicate_count, invalid_count, created_at) VALUES (?,?,?,?,?,?,?,?,?)', [o.companyId, cid, U(up.uploaded_by), nz(up.filename), num(up.total_rows), num(up.valid_count), num(up.duplicate_count), num(up.invalid_count), stamp(up.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]));
      bump(counts, 'uploads');
    }

    // ── leads (+ their phone keys) ──────────────────────────────────────────────────────────────
    const leadOf = new Map<number, number>();
    for (const l of T('leads')) {
      const cid = l.campaign_id != null ? campaignOf.get(Number(l.campaign_id)) : undefined;
      if (!cid) { bump(skipped, 'leads_without_campaign'); continue; }
      const status = LEAD_STATUS.has(l.status) ? l.status : 'new';
      const source = LEAD_SOURCE.has(l.source) ? l.source : null;
      const id = await insert(
        'INSERT INTO leads (company_id, name, phone, whatsapp_phone, alt_name, alt_phone, status, owner_user_id, claimed_at, first_claimed_at, campaign_id, upload_id, service_id, source, notes, whatsapp_count, whatsapp_sent_at, client_contact_at, client_contact_via, client_contact_note, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [o.companyId, l.name, l.phone, nz(l.whatsapp_phone), nz(l.alt_name), nz(l.alt_phone), status, U(l.assigned_user_id), stamp(l.claimed_at), stamp(l.first_claimed_at), cid, l.upload_id != null ? uploadOf.get(Number(l.upload_id)) ?? null : null, l.service_id != null ? serviceOf.get(Number(l.service_id)) ?? null : null, source, nz(l.notes), num(l.whatsapp_count), stamp(l.whatsapp_sent_at), stamp(l.client_contact_at), nz(l.client_contact_via), nz(l.client_contact_note), stamp(l.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')],
      );
      leadOf.set(Number(l.id), id);
      bump(counts, 'leads');
      for (const [kind, raw] of [['phone', l.phone], ['whatsapp', l.whatsapp_phone], ['alt', l.alt_phone]] as const) {
        const key = raw ? toCanonicalPhone(raw) : null;
        if (key && key.length <= 20) await q('INSERT IGNORE INTO lead_phones (company_id, lead_id, kind, phone_key) VALUES (?,?,?,?)', [o.companyId, id, kind, key]);
      }
    }
    const L = (id: any) => (id == null ? null : leadOf.get(Number(id)) ?? null);

    // ── bookings and their events ──────────────────────────────────────────────────────────────
    const bookingOf = new Map<number, number>();
    for (const b of T('bookings')) {
      const lead = L(b.lead_id); const booker = U(b.booked_by_user_id);
      if (!lead || !booker) { bump(skipped, 'bookings'); continue; }
      let status = BOOKING_STATUS.has(b.status) ? b.status : 'cancelled';
      const params = (st: string) => [o.companyId, lead, booker, b.service_id != null ? serviceOf.get(Number(b.service_id)) ?? null : null, stamp(b.contacted_at) ?? stamp(b.created_at), stamp(b.scheduled_for), U(b.reminder_owner_user_id) ?? booker, stamp(b.reminder_call_at), nz(b.reminder_outcome), st, nz(b.notes), stamp(b.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' '), nz(b.case_name), stamp(b.reminder_message_at), num(b.reminder_no_answer_count), stamp(b.reminder_first_no_answer_at)];
      const sql = 'INSERT INTO bookings (company_id, lead_id, booked_by_user_id, service_id, contacted_at, scheduled_for, reminder_owner_user_id, reminder_call_at, reminder_outcome, status, notes, created_at, case_name, reminder_message_at, reminder_no_answer_count, reminder_first_no_answer_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';
      if (!stamp(b.scheduled_for)) { bump(skipped, 'bookings'); continue; }
      let id: number;
      try {
        id = await insert(sql, params(status));
      } catch (e: any) {
        // the database allows one live ("scheduled") booking per lead; older data may hold two
        if (e?.code !== 'ER_DUP_ENTRY' || status !== 'scheduled') throw e;
        id = await insert(sql, params('cancelled'));
        bump(skipped, 'duplicate_live_bookings_cancelled');
      }
      bookingOf.set(Number(b.id), id);
      bump(counts, 'bookings');
    }
    for (const ev of T('booking_events')) {
      const bid = bookingOf.get(Number(ev.booking_id));
      if (!bid) { bump(skipped, 'booking_events'); continue; }
      await q('INSERT INTO booking_events (company_id, booking_id, kind, detail, by_user_id, at) VALUES (?,?,?,?,?,?)', [o.companyId, bid, ev.kind, nz(ev.detail), U(ev.by_user_id), stamp(ev.at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]);
      bump(counts, 'booking_events');
    }

    // ── calls, reminders, handovers, device call log, doctor messages ──────────────────────────
    for (const r of T('call_results')) {
      const lead = L(r.lead_id); const user = U(r.user_id);
      if (!lead || !user) { bump(skipped, 'call_results'); continue; }
      await q('INSERT INTO call_results (company_id, lead_id, user_id, outcome, created_at, kind, direction, duration_seconds, booking_id) VALUES (?,?,?,?,?,?,?,?,?)', [o.companyId, lead, user, r.outcome, stamp(r.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' '), ['lead', 'manual', 'reminder'].includes(r.kind) ? r.kind : 'lead', nz(r.direction), r.duration_seconds == null ? null : num(r.duration_seconds), r.booking_id != null ? bookingOf.get(Number(r.booking_id)) ?? null : null]);
      bump(counts, 'call_results');
    }
    for (const r of T('reminders')) {
      const lead = L(r.lead_id); const user = U(r.user_id);
      if (!lead || !user || !stamp(r.remind_at)) { bump(skipped, 'reminders'); continue; }
      await q('INSERT INTO reminders (company_id, lead_id, user_id, remind_at, created_at, reason) VALUES (?,?,?,?,?,?)', [o.companyId, lead, user, stamp(r.remind_at), stamp(r.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' '), nz(r.reason)]);
      bump(counts, 'reminders');
    }
    for (const h of T('lead_handovers')) {
      const lead = L(h.lead_id);
      if (!lead) { bump(skipped, 'lead_handovers'); continue; }
      await q('INSERT INTO lead_handovers (company_id, lead_id, from_user_id, to_user_id, reason, attempts, created_at) VALUES (?,?,?,?,?,?,?)', [o.companyId, lead, U(h.from_user_id), U(h.to_user_id), h.reason, num(h.attempts), stamp(h.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]);
      bump(counts, 'lead_handovers');
    }
    for (const e of T('call_log_entries')) {
      const user = U(e.user_id);
      if (!user) { bump(skipped, 'call_log_entries'); continue; }
      await q('INSERT INTO call_log_entries (company_id, user_id, phone_number, lead_id, direction, duration_seconds, occurred_at, device_call_id, cached_name, phone_account_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', [o.companyId, user, String(e.phone_number).slice(0, 30), L(e.lead_id), e.direction, num(e.duration_seconds), num(e.occurred_at), e.device_call_id == null ? null : num(e.device_call_id), nz(e.cached_name), nz(e.phone_account_id), stamp(e.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]);
      bump(counts, 'call_log_entries');
    }
    for (const m of T('doctor_messages')) {
      const did = doctorOf.get(Number(m.doctor_id));
      if (!did) { bump(skipped, 'doctor_messages'); continue; }
      await q('INSERT INTO doctor_messages (company_id, doctor_id, title, body, sort_order, created_at) VALUES (?,?,?,?,?,?)', [o.companyId, did, m.title, m.body, num(m.sort_order), stamp(m.created_at) ?? new Date().toISOString().slice(0, 19).replace('T', ' ')]);
      bump(counts, 'doctor_messages');
    }

    const notYet = ['fin_cases', 'fin_payments', 'fin_expenses', 'fin_employees', 'fin_payroll', 'fin_clinic_terms', 'fin_case_followups', 'clinic_portals', 'doctor_sheets', 'daily_stats', 'attendance_records', 'rep_targets', 'message_templates'].filter((t) => T(t).length);
    if (notYet.length) warnings.push(`Not imported yet (phase 2): ${notYet.map((t) => `${t}(${T(t).length})`).join(', ')}`);

    if (o.dryRun) { await c.rollback(); log('Dry run: everything was rolled back.'); } else await c.commit();
  } catch (e) {
    await c.rollback().catch(() => undefined);
    throw e;
  }
  return { counts, skipped, warnings };
}
