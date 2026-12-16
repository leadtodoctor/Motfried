import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A charge of «المساعد الذكي» need not be a pack: the company asks for any number of requests and says what it sent,
 * with the transfer reference, a picture of the receipt, or both. So the pack and the reference become optional
 * (several NULL reference keys are allowed by the unique index) and the receipt's key in the bucket is kept.
 */
export class AssistantCreditReceipts1799300000003 implements MigrationInterface {
  name = 'AssistantCreditReceipts1799300000003';

  public async up(q: QueryRunner): Promise<void> {
    const col = async (c: string) =>
      (await q.query("SELECT IS_NULLABLE AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assistant_credit_requests' AND COLUMN_NAME = ?", [c]))[0];
    if ((await col('pack_id'))?.n === 'NO') await q.query('ALTER TABLE `assistant_credit_requests` MODIFY `pack_id` int UNSIGNED NULL');
    if ((await col('reference'))?.n === 'NO') await q.query('ALTER TABLE `assistant_credit_requests` MODIFY `reference` varchar(100) NULL');
    if ((await col('reference_key'))?.n === 'NO') await q.query('ALTER TABLE `assistant_credit_requests` MODIFY `reference_key` varchar(100) NULL');
    if (!(await col('receipt_key'))) await q.query('ALTER TABLE `assistant_credit_requests` ADD `receipt_key` varchar(255) NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `assistant_credit_requests` DROP COLUMN `receipt_key`');
  }
}
