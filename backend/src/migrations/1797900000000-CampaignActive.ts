import { MigrationInterface, QueryRunner } from 'typeorm';

/** A campaign the company marks active or inactive by hand (the campaigns page filter and its toggle). */
export class CampaignActive1797900000000 implements MigrationInterface {
  name = 'CampaignActive1797900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `campaigns` ADD `active` tinyint NOT NULL DEFAULT 1');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `campaigns` DROP COLUMN `active`');
  }
}
