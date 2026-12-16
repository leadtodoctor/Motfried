import { MigrationInterface, QueryRunner } from 'typeorm';

/** How a charge of «المساعد الذكي» was paid (instapay today; card gateways later), apart from the subscription's payments. */
export class AssistantCreditMethod1799400000001 implements MigrationInterface {
  name = 'AssistantCreditMethod1799400000001';

  public async up(q: QueryRunner): Promise<void> {
    const [has] = await q.query("SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'assistant_credit_requests' AND COLUMN_NAME = 'method'");
    if (!has) await q.query("ALTER TABLE `assistant_credit_requests` ADD `method` varchar(20) NOT NULL DEFAULT 'instapay'");
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `assistant_credit_requests` DROP COLUMN `method`');
  }
}
