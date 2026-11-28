import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The app's own id for a submitted call result, so a result queued while offline and resent after a lost reply is
 * stored once. Nullable (results from the web carry none); unique per company and rep. No existing row changes.
 */
export class CallResultClientRequest1796200000000 implements MigrationInterface {
  name = 'CallResultClientRequest1796200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `call_results` ADD `client_request_id` varchar(64) NULL');
    await q.query('CREATE UNIQUE INDEX `UQ_call_results_client_request` ON `call_results` (`company_id`, `user_id`, `client_request_id`)');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('DROP INDEX `UQ_call_results_client_request` ON `call_results`');
    await q.query('ALTER TABLE `call_results` DROP COLUMN `client_request_id`');
  }
}
