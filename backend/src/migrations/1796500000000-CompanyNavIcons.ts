import { MigrationInterface, QueryRunner } from 'typeorm';

/** Each company's own menu icons (page id → icon name). Nullable: every company keeps the default icons. */
export class CompanyNavIcons1796500000000 implements MigrationInterface {
  name = 'CompanyNavIcons1796500000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `companies` ADD `nav_icons` json NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `companies` DROP COLUMN `nav_icons`');
  }
}
