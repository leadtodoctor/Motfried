import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Readable registration links: motafaredcrm.com/<company>/<campaign>. Each company gets a site-wide unique path part and
 * each campaign one unique inside its company; both are filled the first time the link is shown (old /f/<slug> links
 * keep working).
 */
export class CampaignFormPaths1797500000000 implements MigrationInterface {
  name = 'CampaignFormPaths1797500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `companies` ADD `path_slug` varchar(80) NULL');
    await q.query('ALTER TABLE `companies` ADD UNIQUE INDEX `UQ_companies_path_slug` (`path_slug`)');
    await q.query('ALTER TABLE `campaigns` ADD `path_slug` varchar(80) NULL');
    await q.query('ALTER TABLE `campaigns` ADD UNIQUE INDEX `UQ_campaigns_company_path_slug` (`company_id`, `path_slug`)');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `campaigns` DROP INDEX `UQ_campaigns_company_path_slug`');
    await q.query('ALTER TABLE `campaigns` DROP COLUMN `path_slug`');
    await q.query('ALTER TABLE `companies` DROP INDEX `UQ_companies_path_slug`');
    await q.query('ALTER TABLE `companies` DROP COLUMN `path_slug`');
  }
}
