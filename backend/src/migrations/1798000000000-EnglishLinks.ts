import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Every generated link is English (common/slug/english-slug.ts). What this adds so the Arabic links already shared keep
 * working, and turn into English ones the first time the app touches them:
 *  - companies.prev_path_slugs: the company's earlier parts of /<company>/<campaign>;
 *  - campaigns.path_name: the name the campaign's link part was made from ('=' when an admin typed it), so a rename is
 *    seen without re-translating the name on every view;
 *  - prev_aliases on the three password-page tables: their earlier readable addresses.
 * Links already in English keep their current address: path_name is filled with today's name for them.
 */
export class EnglishLinks1798000000000 implements MigrationInterface {
  name = 'EnglishLinks1798000000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `companies` ADD `prev_path_slugs` varchar(1000) NULL');
    await q.query('ALTER TABLE `campaigns` ADD `path_name` varchar(255) NULL');
    for (const t of ['campaign_portals', 'campaign_doctor_portals', 'clinic_portals']) {
      await q.query(`ALTER TABLE \`${t}\` ADD \`prev_aliases\` varchar(1000) NULL`);
    }
    await q.query("UPDATE `campaigns` SET `path_name` = LEFT(`name`, 255) WHERE `path_slug` IS NOT NULL AND REGEXP_LIKE(`path_slug`, '^[a-z0-9-]+$', 'c')");
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const t of ['campaign_portals', 'campaign_doctor_portals', 'clinic_portals']) {
      await q.query(`ALTER TABLE \`${t}\` DROP COLUMN \`prev_aliases\``);
    }
    await q.query('ALTER TABLE `campaigns` DROP COLUMN `path_name`');
    await q.query('ALTER TABLE `companies` DROP COLUMN `prev_path_slugs`');
  }
}
