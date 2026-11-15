import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, QueryRunner } from 'typeorm';
import { bucketConfig, deletePrefix } from '../recordings/bucket';
import { companyPrefix, repPrefix } from '../recordings/recordings-storage';

const SAFE_NAME = /^[A-Za-z0-9_]+$/;
const FK_BLOCKED = 1451; // ER_ROW_IS_REFERENCED_2
const errno = (e: any) => e?.errno ?? e?.driverError?.errno;
const FK_MAX_PASSES = 12;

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
   * Deletes the company, its users and every row that points at it. Tables are emptied in whatever order the
   * foreign keys allow: one that is still referenced is retried after the others, until nothing is left.
   * One transaction: a failure anywhere leaves the company exactly as it was.
   */
  async purgeCompany(id: string): Promise<{ message: string; tables: number }> {
    const q = this.ds.createQueryRunner();
    await q.connect();
    try {
      const [company] = await q.query('SELECT id, name FROM companies WHERE id = ?', [id]);
      if (!company) throw new NotFoundException('الشركة مش موجودة');
      await q.startTransaction();
      try {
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
          throw new ConflictException({ message: `مقدرتش أمسح الشركة بالكامل: الجداول ${pending.join('، ')} لسه مرتبطة ببيانات تانية`, code: 'PURGE_BLOCKED', detail: lastError });
        }
        await q.query('DELETE FROM companies WHERE id = ?', [id]);
        await q.commitTransaction();
        await this.purgeRecordings(companyPrefix(id)).catch((e) => this.logger.error(`Company ${id} was deleted but its recordings were not removed from the bucket: ${e?.message}`));
        this.logger.warn(`Company ${id} (${company.name}) was deleted by the platform admin`);
        return { message: 'اتمسحت الشركة وكل بياناتها', tables: total };
      } catch (e) {
        if (q.isTransactionActive) await q.rollbackTransaction();
        throw e;
      }
    } finally {
      await q.release();
    }
  }

  /** Removes one user row. A user that leads, bookings or history still point at is refused, with the reason. */
  async deleteUser(id: string, actorId: string): Promise<{ message: string }> {
    if (id === actorId) throw new BadRequestException('مينفعش تمسح حسابك إنت');
    const [user] = await this.ds.query('SELECT id, name, platform_role, company_id FROM users WHERE id = ?', [id]);
    if (!user) throw new NotFoundException('الموظف مش موجود');
    if (user.platform_role) throw new BadRequestException('حسابات إدارة المنصة مش بتتمسح من هنا');
    try {
      await this.ds.query('DELETE FROM users WHERE id = ?', [id]);
    } catch (e: any) {
      if (errno(e) === FK_BLOCKED) {
        throw new ConflictException({
          message: 'الموظف ده عليه ليدز أو حجوزات أو سجل شغل، فمش هينفع يتمسح. اقفل حسابه بدل المسح، أو امسح الشركة كلها',
          code: 'USER_IN_USE',
          detail: String(e?.sqlMessage ?? e?.message ?? ''),
        });
      }
      throw e;
    }
    if (user.company_id) await this.purgeRecordings(repPrefix(user.company_id, id)).catch((e) => this.logger.error(`User ${id} was deleted but their recordings were not removed from the bucket: ${e?.message}`));
    this.logger.warn(`User ${id} (${user.name}) was deleted by the platform admin`);
    return { message: 'اتمسح الموظف' };
  }

  /** Removes a company's or a rep's recordings from the bucket (nothing to do when no bucket is configured). */
  private async purgeRecordings(prefix: string) {
    const cfg = bucketConfig();
    if (cfg) await deletePrefix(cfg, prefix);
  }
}
