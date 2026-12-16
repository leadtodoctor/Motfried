import { assertNotCompanyOwner } from '../../common/tenant/company-owner';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, QueryRunner } from 'typeorm';
import { bucketConfig, deletePrefix } from '../recordings/bucket';
import { companyPrefix } from '../recordings/recordings-storage';
import { receiptsPrefix } from '../assistant/assistant-credits';
import { complaintsPrefix } from '../complaints/complaints.service';

const SAFE_NAME = /^[A-Za-z0-9_]+$/;
const FK_BLOCKED = 1451; // ER_ROW_IS_REFERENCED_2
const errno = (e: any) => e?.errno ?? e?.driverError?.errno;
const FK_MAX_PASSES = 12;
const DUPLICATE = 1062; // ER_DUP_ENTRY
const LIVE = new Set(['active', 'pending']);
/** The deleted employee's own rows: removed with them, never handed to someone else (handing over doctor links would widen the successor's access). */
const OWN_ROWS = new Set(['user_doctors', 'claim_attempts', 'password_reset_tokens', 'refresh_tokens', 'mobile_devices']);
/** Open work kept in columns that carry no foreign key: handed to the successor with the leads. */
const LOOSE_WORK: [string, string][] = [['fin_cases', 'followup_user_id']];

export interface DeletePreview {
  name: string;
  allowed: boolean;
  code: string | null;
  reason: string | null;
  successor: { id: string; name: string; same_role: boolean } | null;
  leads: number;
}

/**
 * What only the platform admin may do to the data itself: remove a company with everything that belongs to it,
 * or remove one user from the database. Both are permanent (no trash), so the web asks for confirmation first.
 */
@Injectable()
export class PlatformAdminService {
  private readonly logger = new Logger(PlatformAdminService.name);

  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Every table that carries a company_id column, found from the schema so a new table is never missed. */
  private async companyTables(q: QueryRunner): Promise<string[]> {
    const rows: { t: string }[] = await q.query(
      `SELECT DISTINCT c.TABLE_NAME AS t FROM information_schema.COLUMNS c
         JOIN information_schema.TABLES tb ON tb.TABLE_SCHEMA = c.TABLE_SCHEMA AND tb.TABLE_NAME = c.TABLE_NAME AND tb.TABLE_TYPE = 'BASE TABLE'
        WHERE c.TABLE_SCHEMA = DATABASE() AND c.COLUMN_NAME = 'company_id'`,
    );
    return rows.map((r) => r.t).filter((t) => SAFE_NAME.test(t) && t !== 'companies');
  }

  /**
   * Deletes the company, its CRM Admin and every employee account, its services and every row that points at it;
   * the only way a CRM Admin is removed (deleteUser refuses them). Tables are emptied in whatever order the
   * foreign keys allow: one that is still referenced is retried after the others, until nothing is left.
   * One transaction: a failure anywhere leaves the company exactly as it was.
   */
  async purgeCompany(id: string): Promise<{ message: string; tables: number }> {
    const q = this.ds.createQueryRunner();
    await q.connect();
    try {
      const [company] = await q.query('SELECT id, name FROM companies WHERE id = ?', [id]);
      if (!company) throw new NotFoundException('الشركة غير موجودة');
      await q.startTransaction();
      try {
        // the company's people, gathered before their memberships go: their accounts go with the company
        const people: { id: string }[] = await q.query(
          `SELECT user_id AS id FROM company_memberships WHERE company_id = ?
           UNION SELECT owner_user_id FROM companies WHERE id = ? AND owner_user_id IS NOT NULL
           UNION SELECT id FROM users WHERE company_id = ?`,
          [id, id, id],
        );
        // companies.owner_user_id and users.company_id point at each other: break the loop first.
        await q.query('UPDATE companies SET owner_user_id = NULL WHERE id = ?', [id]).catch(() => undefined);
        let pending = await this.companyTables(q);
        const total = pending.length;
        let lastError = '';
        for (let pass = 0; pass < FK_MAX_PASSES && pending.length; pass++) {
          const still: string[] = [];
          for (const t of pending) {
            try {
              await q.query(`DELETE FROM \`${t}\` WHERE company_id = ?`, [id]);
            } catch (e: any) {
              if (errno(e) !== FK_BLOCKED) throw e;
              lastError = String(e?.sqlMessage ?? e?.message ?? '');
              still.push(t);
            }
          }
          if (still.length === pending.length && pass > 0 && still.join() === pending.join()) break; // no progress
          pending = still;
        }
        if (pending.length) {
          throw new ConflictException({ message: `تعذّر حذف الشركة بالكامل: الجداول ${pending.join('، ')} مرتبطة ببيانات أخرى`, code: 'PURGE_BLOCKED', detail: lastError });
        }
        await q.query('DELETE FROM companies WHERE id = ?', [id]);
        // the owner and every employee: deleted with the company, unless they still belong to another company
        // (or run the platform). Their leads, bookings and history went with the company's tables above.
        for (const { id: userId } of people) {
          const [keep] = await q.query(
            `SELECT 1 AS k FROM users u WHERE u.id = ? AND (u.platform_role IS NOT NULL
               OR EXISTS (SELECT 1 FROM company_memberships m WHERE m.user_id = u.id AND m.company_id <> ?))`,
            [userId, id],
          );
          if (!keep) await q.query('DELETE FROM users WHERE id = ?', [userId]);
        }
        await q.commitTransaction();
        await this.purgeRecordings(companyPrefix(id)).catch((e) => this.logger.error(`Company ${id} was deleted but its recordings were not removed from the bucket: ${e?.message}`));
        await this.purgeRecordings(complaintsPrefix(id)).catch((e) => this.logger.error(`Company ${id} was deleted but its complaint pictures were not removed from the bucket: ${e?.message}`));
        await this.purgeRecordings(receiptsPrefix(id)).catch((e) => this.logger.error(`Company ${id} was deleted but its assistant receipts were not removed from the bucket: ${e?.message}`));
        this.logger.warn(`Company ${id} (${company.name}) was deleted by the platform admin`);
        return { message: 'حُذفت الشركة وجميع بياناتها', tables: total };
      } catch (e) {
        if (q.isTransactionActive) await q.rollbackTransaction();
        throw e;
      }
    } finally {
      await q.release();
    }
  }

  /**
   * Who and what a stopped employee's deletion would touch, for the confirmation window: whether they may be deleted
   * now (and why not), the account their leads and work move to, and how many leads move.
   */
  async deleteUserPreview(id: string, actorId: string): Promise<DeletePreview> {
    const q = this.ds.createQueryRunner();
    await q.connect();
    try {
      return await this.plan(q, id, actorId);
    } finally {
      await q.release();
    }
  }

  /**
   * Removes a stopped employee for good. Their leads, open work and work history move to the oldest account of the
   * same role in the same company (the CRM Admin when there is none), so every booking, call and report stays whole;
   * their own links (doctors they were given, pull attempts, membership, sign-in tokens) go with them.
   * The rows that point at the user are found from the schema's foreign keys, so a new table is never missed.
   * One transaction: a failure anywhere leaves everything exactly as it was.
   */
  async deleteUser(id: string, actorId: string): Promise<{ message: string; moved_leads: number; successor: string | null }> {
    const q = this.ds.createQueryRunner();
    await q.connect();
    let p: DeletePreview;
    try {
      await q.startTransaction();
      try {
        // lock the user's row so two deletions (or a reactivation) can't race
        await q.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [id]);
        p = await this.plan(q, id, actorId);
        if (!p.allowed) throw new ConflictException({ message: p.reason, code: p.code });
        const to = p.successor?.id ?? null;
        const refs = await this.userReferences(q);
        for (const { table, column, rules } of refs) {
          if (table === 'company_memberships' && column === 'user_id') continue; // removed below
          if (OWN_ROWS.has(table)) {
            await q.query(`DELETE FROM \`${table}\` WHERE \`${column}\` = ?`, [id]);
          } else if (rules.every((r) => r === 'CASCADE' || r === 'SET NULL')) {
            continue; // the database itself takes care of these
          } else {
            if (to) {
              await this.reassign(q, table, column, id, to);
            } else if ((await q.query(`SELECT 1 FROM \`${table}\` WHERE \`${column}\` = ? LIMIT 1`, [id])).length) {
              throw new ConflictException({ message: 'لا يوجد حساب في الشركة تنتقل إليه بيانات الموظف', code: 'NO_SUCCESSOR' });
            }
          }
        }
        // open work kept in columns without a foreign key
        if (to) for (const [table, column] of LOOSE_WORK) {
          if (await this.hasColumn(q, table, column)) await q.query(`UPDATE \`${table}\` SET \`${column}\` = ? WHERE \`${column}\` = ?`, [to, id]);
        }
        await q.query('DELETE FROM company_memberships WHERE user_id = ?', [id]);
        await q.query('DELETE FROM users WHERE id = ?', [id]);
        await q.commitTransaction();
      } catch (e: any) {
        if (q.isTransactionActive) await q.rollbackTransaction();
        if (errno(e) === FK_BLOCKED) {
          throw new ConflictException({ message: 'تعذّر حذف الموظف: ما زالت بيانات مرتبطة به، ولم يتغيّر شيء', code: 'USER_IN_USE', detail: String(e?.sqlMessage ?? e?.message ?? '') });
        }
        throw e;
      }
    } finally {
      await q.release();
    }
    const moved = p.leads;
    const successor = p.successor?.name ?? null;
    this.logger.warn(`User ${id} (${p.name}) was deleted by the platform admin; work moved to ${p.successor?.id ?? 'nobody'} (${moved} leads)`);
    return {
      message: successor ? `حُذف ${p.name}، وانتقل ${moved ? `${moved} ليد و` : ''}سجل عمله إلى ${successor}` : `حُذف ${p.name}`,
      moved_leads: moved,
      successor,
    };
  }

  /** Decides whether the user may be deleted now and who inherits their work. */
  private async plan(q: QueryRunner, id: string, actorId: string): Promise<DeletePreview> {
    if (id === actorId) throw new BadRequestException('لا يمكنك حذف حسابك');
    const [user] = await q.query('SELECT id, name, status, platform_role, company_id FROM users WHERE id = ?', [id]);
    if (!user) throw new NotFoundException('الموظف غير موجود');
    if (user.platform_role) throw new BadRequestException('لا تُحذف حسابات إدارة المنصة من هنا');
    await assertNotCompanyOwner(q.manager, id);
    const memberships: { company_id: string; role: string; status: string }[] = await q.query(
      'SELECT company_id, role, status FROM company_memberships WHERE user_id = ?',
      [id],
    );
    const base = { name: user.name as string, successor: null as DeletePreview['successor'], leads: 0 };
    if (memberships.length > 1) {
      return { ...base, allowed: false, code: 'MANY_COMPANIES', reason: 'الموظف مسجّل في أكثر من شركة، فلا يُحذف من هنا' };
    }
    const m = memberships[0];
    const stopped = !LIVE.has(user.status) || (m && m.status !== 'active');
    if (!stopped) {
      return { ...base, allowed: false, code: 'USER_ACTIVE', reason: 'أوقف حساب الموظف أولًا، ثم احذفه' };
    }
    const companyId: string | null = m?.company_id ?? user.company_id ?? null;
    let successor: DeletePreview['successor'] = null;
    if (companyId) {
      // the oldest live account of the same role in the same company; the CRM Admin when there is none
      const [same] = m
        ? await q.query(
            `SELECT u.id, u.name FROM company_memberships cm JOIN users u ON u.id = cm.user_id
              WHERE cm.company_id = ? AND cm.role = ? AND cm.status = 'active' AND u.status IN ('active','pending')
                AND u.platform_role IS NULL AND u.id <> ?
              ORDER BY u.created_at ASC, cm.created_at ASC LIMIT 1`,
            [companyId, m.role, id],
          )
        : [];
      const [owner] = same
        ? [same]
        : await q.query(
            `SELECT u.id, u.name FROM company_memberships cm JOIN users u ON u.id = cm.user_id
              WHERE cm.company_id = ? AND cm.role = 'owner' AND u.id <> ? ORDER BY cm.created_at ASC LIMIT 1`,
            [companyId, id],
          );
      if (owner) successor = { id: owner.id, name: owner.name, same_role: !!same };
    }
    const [{ n }] = await q.query('SELECT COUNT(*) AS n FROM leads WHERE owner_user_id = ?', [id]);
    const leads = Number(n) || 0;
    return { ...base, allowed: true, code: null, reason: null, successor, leads };
  }

  /** Every (table, column) a foreign key points from at a user: users.id, or company_memberships(company_id, user_id). */
  private async userReferences(q: QueryRunner): Promise<{ table: string; column: string; rules: string[] }[]> {
    const rows: { t: string; col: string; r: string }[] = await q.query(
      `SELECT k.TABLE_NAME AS t, k.COLUMN_NAME AS col, rc.DELETE_RULE AS r
         FROM information_schema.KEY_COLUMN_USAGE k
         JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
           ON rc.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND rc.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND rc.TABLE_NAME = k.TABLE_NAME
        WHERE k.TABLE_SCHEMA = DATABASE()
          AND ((k.REFERENCED_TABLE_NAME = 'users' AND k.REFERENCED_COLUMN_NAME = 'id')
            OR (k.REFERENCED_TABLE_NAME = 'company_memberships' AND k.REFERENCED_COLUMN_NAME = 'user_id'))`,
    );
    const byPair = new Map<string, { table: string; column: string; rules: string[] }>();
    for (const r of rows) {
      if (!SAFE_NAME.test(r.t) || !SAFE_NAME.test(r.col)) continue;
      const key = `${r.t}.${r.col}`;
      const e = byPair.get(key) ?? { table: r.t, column: r.col, rules: [] };
      e.rules.push(String(r.r).toUpperCase());
      byPair.set(key, e);
    }
    return [...byPair.values()];
  }

  /** Points the column at the successor; where that would duplicate a row the successor already has, the old row goes. */
  private async reassign(q: QueryRunner, table: string, column: string, from: string, to: string) {
    try {
      await q.query(`UPDATE \`${table}\` SET \`${column}\` = ? WHERE \`${column}\` = ?`, [to, from]);
    } catch (e: any) {
      if (errno(e) !== DUPLICATE) throw e;
      await q.query(`UPDATE IGNORE \`${table}\` SET \`${column}\` = ? WHERE \`${column}\` = ?`, [to, from]);
      await q.query(`DELETE FROM \`${table}\` WHERE \`${column}\` = ?`, [from]);
    }
  }

  private async hasColumn(q: QueryRunner, table: string, column: string) {
    const r = await q.query('SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?', [table, column]);
    return r.length > 0;
  }

  /** Removes a company's or a rep's recordings from the bucket (nothing to do when no bucket is configured). */
  private async purgeRecordings(prefix: string) {
    const cfg = bucketConfig();
    if (cfg) await deletePrefix(cfg, prefix);
  }
}
