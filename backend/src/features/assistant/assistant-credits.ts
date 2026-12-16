import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

/** Requests a company gets free the first time it uses the assistant, once. */
export const FREE_REQUESTS = 5;
const MAX_GRANT = 100_000;

const n = (v: unknown) => Number(v ?? 0);
const iso = (v: unknown) => (v ? new Date(v as any).toISOString() : null);
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

export interface CreditPack { id: number; name: string; requests: number; price: number; currency: string; active: boolean }

/**
 * The assistant's balance, in requests: one message to the assistant takes one. A company's first use gives it
 * FREE_REQUESTS once; after that it buys packs. A taken request is given back when no model answered.
 *
 * The balance row is the truth and is only ever changed by one conditional UPDATE, so two messages at once can never
 * take the last request twice; every change is also written to the ledger with its reason.
 */
@Injectable()
export class AssistantCredits {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** The company's row, made on first use with the free requests (once: the row's existence is the record). */
  private async ensure(companyId: string, m: EntityManager | DataSource = this.ds) {
    const r: any = await m.query('INSERT IGNORE INTO assistant_credits (company_id, balance) VALUES (?, ?)', [companyId, FREE_REQUESTS]);
    if (n(r?.affectedRows) === 1) {
      await m.query("INSERT INTO assistant_credit_ledger (company_id, delta, reason, note) VALUES (?, ?, 'free', ?)", [companyId, FREE_REQUESTS, 'طلبات مجانية لأول استخدام']);
    }
  }

  async balance(companyId: string): Promise<number> {
    await this.ensure(companyId);
    const [r] = await this.ds.query('SELECT balance FROM assistant_credits WHERE company_id = ?', [companyId]);
    return n(r?.balance);
  }

  /** Takes one request for a message, or refuses (402) when none is left. */
  async take(companyId: string, userId: string) {
    await this.ensure(companyId);
    const r: any = await this.ds.query('UPDATE assistant_credits SET balance = balance - 1 WHERE company_id = ? AND balance > 0', [companyId]);
    if (n(r?.affectedRows) !== 1) {
      throw new HttpException({ message: 'انتهى رصيد طلبات المساعد الذكي. اشحن رصيدك لتكمل.', code: 'ASSISTANT_NO_CREDIT' }, HttpStatus.PAYMENT_REQUIRED);
    }
    await this.ds.query("INSERT INTO assistant_credit_ledger (company_id, delta, reason, user_id) VALUES (?, -1, 'use', ?)", [companyId, userId]);
  }

  /** Gives back a request no model answered. */
  async refund(companyId: string, userId: string) {
    await this.ds.query('UPDATE assistant_credits SET balance = balance + 1 WHERE company_id = ?', [companyId]);
    await this.ds.query("INSERT INTO assistant_credit_ledger (company_id, delta, reason, user_id, note) VALUES (?, 1, 'refund', ?, ?)", [companyId, userId, 'لم يرد المساعد']);
  }

  // ───────────────────────────── the company ─────────────────────────────

  async packs(all = false): Promise<CreditPack[]> {
    const rows = await this.ds.query(`SELECT id, name, requests, price, currency, active FROM assistant_credit_packs ${all ? '' : 'WHERE active = 1'} ORDER BY requests, id`);
    return rows.map((p: any) => ({ id: n(p.id), name: p.name, requests: n(p.requests), price: n(p.price), currency: p.currency, active: !!n(p.active) }));
  }

  /** What the company's page shows: its balance, the packs on sale, its charge requests and the latest movements. */
  async summary(companyId: string) {
    const balance = await this.balance(companyId);
    const [requests, ledger] = await Promise.all([
      this.ds.query('SELECT * FROM assistant_credit_requests WHERE company_id = ? ORDER BY id DESC LIMIT 30', [companyId]),
      this.ds.query('SELECT delta, reason, note, created_at FROM assistant_credit_ledger WHERE company_id = ? AND reason <> ? ORDER BY id DESC LIMIT 30', [companyId, 'use']),
    ]);
    const [used] = await this.ds.query("SELECT COUNT(*) AS c FROM assistant_credit_ledger WHERE company_id = ? AND reason = 'use' AND created_at >= DATE_FORMAT(NOW(), '%Y-%m-01')", [companyId]);
    return {
      balance, free: FREE_REQUESTS, usedThisMonth: n(used?.c), packs: await this.packs(),
      requests: requests.map((r: any) => this.requestView(r)),
      history: ledger.map((l: any) => ({ delta: n(l.delta), reason: l.reason, note: l.note ?? null, at: iso(l.created_at) })),
    };
  }

  /** A claim that a pack was paid for by InstaPay. Amount and requests come from the pack row, never from the browser. */
  async requestCharge(companyId: string, userId: string, body: Record<string, unknown>) {
    const packId = n(body.pack_id);
    const [pack] = await this.ds.query('SELECT * FROM assistant_credit_packs WHERE id = ? AND active = 1', [packId]);
    if (!pack) throw new BadRequestException('هذه الباقة غير متاحة حاليًا');
    const reference = text(body.reference, 100);
    if (!reference || reference.length < 4) throw new BadRequestException('اكتب رقم عملية التحويل');
    const key = reference.toLowerCase();
    // one InstaPay reference pays for one thing only, a subscription or a pack
    const [usedForPlan] = await this.ds.query('SELECT 1 FROM manual_payment_requests WHERE reference_key = ? LIMIT 1', [key]).catch(() => []);
    if (usedForPlan) throw new ConflictException('رقم العملية هذا مستخدم من قبل');
    const [open] = await this.ds.query("SELECT COUNT(*) AS c FROM assistant_credit_requests WHERE company_id = ? AND status = 'pending'", [companyId]);
    if (n(open?.c) >= 3) throw new BadRequestException('لديك طلبات شحن قيد المراجعة؛ انتظر مراجعتها');
    try {
      const r: any = await this.ds.query(
        'INSERT INTO assistant_credit_requests (company_id, pack_id, pack_name, requests, amount, currency, reference, reference_key, payer_phone, note, requested_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [companyId, n(pack.id), pack.name, n(pack.requests), pack.price, pack.currency, reference, key, text(body.payer_phone, 30), text(body.note, 500), userId],
      );
      const [row] = await this.ds.query('SELECT * FROM assistant_credit_requests WHERE id = ?', [n(r.insertId)]);
      return this.requestView(row);
    } catch (e: any) {
      if ((e?.code ?? e?.driverError?.code) === 'ER_DUP_ENTRY') throw new ConflictException('رقم العملية هذا مستخدم من قبل');
      throw e;
    }
  }

  private requestView(r: any) {
    return {
      id: n(r.id), companyId: r.company_id, packName: r.pack_name, requests: n(r.requests), amount: n(r.amount), currency: r.currency,
      reference: r.reference, payerPhone: r.payer_phone ?? null, note: r.note ?? null, status: r.status as 'pending' | 'approved' | 'rejected',
      reviewNote: r.review_note ?? null, createdAt: iso(r.created_at), reviewedAt: iso(r.reviewed_at),
    };
  }

  // ───────────────────────────── the platform admin ─────────────────────────────

  async adminOverview() {
    const [requests, companies] = await Promise.all([
      this.ds.query('SELECT r.*, c.name AS company_name FROM assistant_credit_requests r JOIN companies c ON c.id = r.company_id ORDER BY (r.status = ?) DESC, r.id DESC LIMIT 200', ['pending']),
      this.ds.query(
        `SELECT c.id, c.name, COALESCE(a.balance, 0) AS balance, a.company_id IS NOT NULL AS started,
                (SELECT COUNT(*) FROM assistant_credit_ledger l WHERE l.company_id = c.id AND l.reason = 'use' AND l.created_at >= DATE_FORMAT(NOW(), '%Y-%m-01')) AS used
           FROM companies c LEFT JOIN assistant_credits a ON a.company_id = c.id ORDER BY c.name`,
      ),
    ]);
    return {
      packs: await this.packs(true),
      requests: requests.map((r: any) => ({ ...this.requestView(r), companyName: r.company_name })),
      companies: companies.map((c: any) => ({ id: c.id, name: c.name, balance: n(c.balance), started: !!n(c.started), usedThisMonth: n(c.used) })),
    };
  }

  async savePack(body: Record<string, unknown>, id?: number) {
    const name = text(body.name, 80);
    const requests = n(body.requests);
    const price = Number(body.price);
    const currency = (text(body.currency, 10) ?? 'EGP').toUpperCase();
    if (id) {
      const [p] = await this.ds.query('SELECT id FROM assistant_credit_packs WHERE id = ?', [id]);
      if (!p) throw new NotFoundException('الباقة غير موجودة');
      const sets: string[] = [];
      const args: unknown[] = [];
      if (name) { sets.push('name = ?'); args.push(name); }
      if (body.requests !== undefined) { if (!Number.isInteger(requests) || requests < 1 || requests > MAX_GRANT) throw new BadRequestException('عدد الطلبات غير صحيح'); sets.push('requests = ?'); args.push(requests); }
      if (body.price !== undefined) { if (!Number.isFinite(price) || price < 0) throw new BadRequestException('السعر غير صحيح'); sets.push('price = ?'); args.push(price); }
      if (body.currency !== undefined) { sets.push('currency = ?'); args.push(currency); }
      if (typeof body.active === 'boolean') { sets.push('active = ?'); args.push(body.active ? 1 : 0); }
      if (sets.length) await this.ds.query(`UPDATE assistant_credit_packs SET ${sets.join(', ')} WHERE id = ?`, [...args, id]);
    } else {
      if (!name) throw new BadRequestException('اكتب اسم الباقة');
      if (!Number.isInteger(requests) || requests < 1 || requests > MAX_GRANT) throw new BadRequestException('عدد الطلبات غير صحيح');
      if (!Number.isFinite(price) || price < 0) throw new BadRequestException('السعر غير صحيح');
      const r: any = await this.ds.query('INSERT INTO assistant_credit_packs (name, requests, price, currency) VALUES (?, ?, ?, ?)', [name, requests, price, currency]);
      id = n(r.insertId);
    }
    return (await this.packs(true)).find((p) => p.id === id);
  }

  /** Approves a charge: the request row is locked, so it adds the requests once only. */
  async approve(id: number, adminId: string, note?: unknown) {
    return this.ds.transaction(async (m) => {
      const [r] = await m.query('SELECT * FROM assistant_credit_requests WHERE id = ? FOR UPDATE', [id]);
      if (!r) throw new NotFoundException('الطلب غير موجود');
      if (r.status !== 'pending') throw new ConflictException('تمت مراجعة هذا الطلب من قبل');
      await this.ensure(r.company_id, m);
      await m.query('UPDATE assistant_credits SET balance = balance + ? WHERE company_id = ?', [n(r.requests), r.company_id]);
      await m.query("INSERT INTO assistant_credit_ledger (company_id, delta, reason, ref, user_id, note) VALUES (?, ?, 'purchase', ?, ?, ?)", [r.company_id, n(r.requests), `request:${id}`, adminId, r.pack_name]);
      await m.query("UPDATE assistant_credit_requests SET status = 'approved', reviewed_by = ?, reviewed_at = NOW(3), review_note = ? WHERE id = ?", [adminId, text(note, 500), id]);
      const [after] = await m.query('SELECT * FROM assistant_credit_requests WHERE id = ?', [id]);
      return this.requestView(after);
    });
  }

  async reject(id: number, adminId: string, note: unknown) {
    const why = text(note, 500);
    if (!why) throw new BadRequestException('اكتب سبب الرفض');
    const r: any = await this.ds.query("UPDATE assistant_credit_requests SET status = 'rejected', reviewed_by = ?, reviewed_at = NOW(3), review_note = ? WHERE id = ? AND status = 'pending'", [adminId, why, id]);
    if (n(r?.affectedRows) !== 1) throw new ConflictException('الطلب غير موجود أو تمت مراجعته');
    const [after] = await this.ds.query('SELECT * FROM assistant_credit_requests WHERE id = ?', [id]);
    return this.requestView(after);
  }

  /** The platform admin adds (or takes back, with a negative number) requests by hand, with a note of why. */
  async grant(companyId: unknown, amount: unknown, adminId: string, note: unknown) {
    const delta = n(amount);
    if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > MAX_GRANT) throw new BadRequestException('اكتب عدد الطلبات');
    const id = String(companyId ?? '');
    const [c] = await this.ds.query('SELECT id FROM companies WHERE id = ?', [id]);
    if (!c) throw new NotFoundException('الشركة غير موجودة');
    return this.ds.transaction(async (m) => {
      await this.ensure(id, m);
      const r: any = await m.query('UPDATE assistant_credits SET balance = balance + ? WHERE company_id = ? AND balance + ? >= 0', [delta, id, delta]);
      if (n(r?.affectedRows) !== 1) throw new BadRequestException('لا يمكن أن يصبح الرصيد أقل من صفر');
      await m.query("INSERT INTO assistant_credit_ledger (company_id, delta, reason, user_id, note) VALUES (?, ?, 'grant', ?, ?)", [id, delta, adminId, text(note, 255)]);
      const [b] = await m.query('SELECT balance FROM assistant_credits WHERE company_id = ?', [id]);
      return { companyId: id, balance: n(b?.balance) };
    });
  }
}
