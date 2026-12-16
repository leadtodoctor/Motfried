import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { imageTypeOf } from '../complaints/complaints.service';
import { bucketConfig, deleteObject, presign } from '../recordings/bucket';

/** Requests a company gets free the first time it uses the assistant, once. */
export const FREE_REQUESTS = 5;
const MAX_GRANT = 100_000;
/** Ways a company may pay for a charge today. */
export const CHARGE_METHODS = ['instapay'] as const;
export const RECEIPT_MAX_BYTES = 8 * 1024 * 1024;

/** Where a company's charge receipts live in the bucket (removed with the company). */
export const receiptsPrefix = (companyId: string) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId)) throw new Error('Invalid company id for a receipts key');
  return `assistant-receipts/${companyId.toLowerCase()}/`;
};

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

  /**
   * A claim that the company paid by InstaPay: a pack (its requests and price from the pack row), or any number of
   * requests with the amount the company says it sent. Proof is the transfer reference, a picture of the receipt, or
   * both. Nothing is added until the platform admin approves, and the admin decides how many requests to add.
   */
  async requestCharge(companyId: string, userId: string, body: Record<string, unknown>, receipt?: { buffer: Buffer }) {
    // a transfer claimed by hand; card gateways (Paymob, …) will pay online and need no review
    const method = text(body.method, 20) ?? 'instapay';
    if (!(CHARGE_METHODS as readonly string[]).includes(method)) throw new BadRequestException('طريقة الدفع هذه غير متاحة بعد');
    let packId: number | null = null;
    let label: string;
    let requests: number;
    let amount: number;
    let currency: string;
    if (body.pack_id !== undefined && body.pack_id !== null && String(body.pack_id) !== '') {
      const [pack] = await this.ds.query('SELECT * FROM assistant_credit_packs WHERE id = ? AND active = 1', [n(body.pack_id)]);
      if (!pack) throw new BadRequestException('هذه الباقة غير متاحة حاليًا');
      packId = n(pack.id); label = pack.name; requests = n(pack.requests); amount = n(pack.price); currency = pack.currency;
    } else {
      requests = n(body.requests);
      if (!Number.isInteger(requests) || requests < 1 || requests > MAX_GRANT) throw new BadRequestException('اكتب عدد الطلبات التي تريد شحنها');
      amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) throw new BadRequestException('اكتب المبلغ الذي حوّلته');
      amount = Math.round(amount * 100) / 100;
      currency = (text(body.currency, 10) ?? 'EGP').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 10) || 'EGP';
      label = 'شحن مخصّص';
    }
    const reference = text(body.reference, 100);
    const hasReceipt = !!receipt?.buffer?.length;
    if (!reference && !hasReceipt) throw new BadRequestException('أرفق صورة إيصال التحويل أو اكتب رقم العملية');
    if (reference && reference.length < 4) throw new BadRequestException('رقم العملية قصير جدًا');
    const key = reference ? reference.toLowerCase() : null;
    // one InstaPay reference pays for one thing only, a subscription or a charge
    if (key) {
      const [usedForPlan] = await this.ds.query('SELECT 1 FROM manual_payment_requests WHERE reference_key = ? LIMIT 1', [key]).catch(() => []);
      if (usedForPlan) throw new ConflictException('رقم العملية هذا مستخدم من قبل');
    }
    const [open] = await this.ds.query("SELECT COUNT(*) AS c FROM assistant_credit_requests WHERE company_id = ? AND status = 'pending'", [companyId]);
    if (n(open?.c) >= 3) throw new BadRequestException('لديك طلبات شحن قيد المراجعة؛ انتظر مراجعتها');
    const receiptKey = hasReceipt ? await this.storeReceipt(companyId, receipt!.buffer) : null;
    try {
      const r: any = await this.ds.query(
        'INSERT INTO assistant_credit_requests (company_id, method, pack_id, pack_name, requests, amount, currency, reference, reference_key, receipt_key, payer_phone, note, requested_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [companyId, method, packId, label, requests, amount, currency, reference, key, receiptKey, text(body.payer_phone, 30), text(body.note, 500), userId],
      );
      const [row] = await this.ds.query('SELECT * FROM assistant_credit_requests WHERE id = ?', [n(r.insertId)]);
      return this.requestView(row);
    } catch (e: any) {
      if (receiptKey) { const cfg = bucketConfig(); if (cfg) await deleteObject(cfg, receiptKey).catch(() => undefined); }
      if ((e?.code ?? e?.driverError?.code) === 'ER_DUP_ENTRY') throw new ConflictException('رقم العملية هذا مستخدم من قبل');
      throw e;
    }
  }

  /** The receipt picture, checked to be an image by its bytes, into the company's folder in the bucket. */
  private async storeReceipt(companyId: string, buffer: Buffer): Promise<string> {
    if (buffer.length > RECEIPT_MAX_BYTES) throw new BadRequestException('صورة الإيصال أكبر من 8 ميجابايت');
    const type = imageTypeOf(buffer);
    if (!type) throw new BadRequestException('الإيصال لازم يكون صورة (JPG أو PNG أو WEBP)');
    const cfg = bucketConfig();
    if (!cfg) throw new ServiceUnavailableException('تعذّر حفظ صورة الإيصال الآن؛ اكتب رقم العملية بدلًا منها أو حاول لاحقًا');
    const key = `${receiptsPrefix(companyId)}${randomBytes(16).toString('hex')}.${type.ext}`;
    const res = await fetch(presign(cfg, 'PUT', key, { expires: 600 }), { method: 'PUT', body: new Uint8Array(buffer), headers: { 'Content-Type': type.mime } }).catch(() => null);
    if (!res?.ok) throw new ServiceUnavailableException('تعذّر حفظ صورة الإيصال، حاول مرة أخرى بعد قليل');
    return key;
  }

  private requestView(r: any) {
    return {
      id: n(r.id), companyId: r.company_id, packName: r.pack_name, requests: n(r.requests), amount: n(r.amount), currency: r.currency,
      reference: r.reference, payerPhone: r.payer_phone ?? null, note: r.note ?? null, status: r.status as 'pending' | 'approved' | 'rejected',
      reviewNote: r.review_note ?? null, createdAt: iso(r.created_at), reviewedAt: iso(r.reviewed_at),
      hasReceipt: !!r.receipt_key, method: r.method ?? 'instapay',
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
      requests: requests.map((r: any) => {
        const cfg = r.receipt_key ? bucketConfig() : null;
        return { ...this.requestView(r), companyName: r.company_name, receiptUrl: cfg ? presign(cfg, 'GET', r.receipt_key, { expires: 3600 }) : null };
      }),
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
  /** Adds the requests the admin decides (the asked number unless the admin writes another), once. */
  async approve(id: number, adminId: string, note?: unknown, requests?: unknown) {
    const override = requests === undefined || requests === null || requests === '' ? null : n(requests);
    if (override !== null && (!Number.isInteger(override) || override < 1 || override > MAX_GRANT)) throw new BadRequestException('اكتب عدد الطلبات التي ستُضاف');
    return this.ds.transaction(async (m) => {
      const [r] = await m.query('SELECT * FROM assistant_credit_requests WHERE id = ? FOR UPDATE', [id]);
      if (!r) throw new NotFoundException('الطلب غير موجود');
      if (r.status !== 'pending') throw new ConflictException('تمت مراجعة هذا الطلب من قبل');
      await this.ensure(r.company_id, m);
      const add = override ?? n(r.requests);
      await m.query('UPDATE assistant_credits SET balance = balance + ? WHERE company_id = ?', [add, r.company_id]);
      await m.query("INSERT INTO assistant_credit_ledger (company_id, delta, reason, ref, user_id, note) VALUES (?, ?, 'purchase', ?, ?, ?)", [r.company_id, add, `request:${id}`, adminId, r.pack_name]);
      await m.query("UPDATE assistant_credit_requests SET status = 'approved', requests = ?, reviewed_by = ?, reviewed_at = NOW(3), review_note = ? WHERE id = ?", [add, adminId, text(note, 500), id]);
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
