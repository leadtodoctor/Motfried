import { MigrationInterface, QueryRunner } from 'typeorm';

/** The campaign parts of the readable form link a campaign had before it was renamed, so shared links keep working. */
export class CampaignPrevPaths1797800000000 implements MigrationInterface {
  name = 'CampaignPrevPaths1797800000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `campaigns` ADD `prev_path_slugs` varchar(1000) NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `campaigns` DROP COLUMN `prev_path_slugs`');
  }
}
