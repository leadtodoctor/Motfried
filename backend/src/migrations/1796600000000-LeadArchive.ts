import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Leads are no longer deleted: «حذف» moves a lead to the new `archived` status, remembering when, by whom and the
 * status it had, so it can be restored with everything it went through.
 */
export class LeadArchive1796600000000 implements MigrationInterface {
  name = 'LeadArchive1796600000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      "ALTER TABLE `leads` MODIFY `status` enum ('new','no_answer','interested','very_interested','follow_up','booked','examined','no_show','not_interested','unreachable','won','archived') NOT NULL DEFAULT 'new'",
    );
    await q.query('ALTER TABLE `leads` ADD `archived_at` datetime(3) NULL, ADD `archived_by` varchar(36) NULL, ADD `status_before_archive` varchar(30) NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query("UPDATE `leads` SET `status` = COALESCE(`status_before_archive`, 'not_interested') WHERE `status` = 'archived'");
    await q.query('ALTER TABLE `leads` DROP COLUMN `status_before_archive`, DROP COLUMN `archived_by`, DROP COLUMN `archived_at`');
    await q.query(
      "ALTER TABLE `leads` MODIFY `status` enum ('new','no_answer','interested','very_interested','follow_up','booked','examined','no_show','not_interested','unreachable','won') NOT NULL DEFAULT 'new'",
    );
  }
}
