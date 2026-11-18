import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Company roles become: CRM Admin (the owner), callcenter (sales) and one media buyer. The media dashboard gets its
 * permission, and the accounts of the retired CRM manager (admin) and team lead roles become CRM Admins.
 */
export class MediaBuyer1795000000000 implements MigrationInterface {
  name = 'MediaBuyer1795000000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('INSERT INTO `permissions` (`key`, `group_name`, `description`) VALUES (?, ?, ?)', [
      'media.view',
      'reports',
      'Open the media dashboard: leads, bookings and visits per doctor, the weekly report and its exports',
    ]);
    await q.query("UPDATE `company_memberships` SET `role` = 'owner' WHERE `role` IN ('admin', 'team_lead')");
  }

  public async down(q: QueryRunner): Promise<void> {
    // the accounts moved to owner cannot be told apart from the original owners, so they stay
    await q.query("UPDATE `company_memberships` SET `role` = 'sales' WHERE `role` = 'media_buyer'");
    await q.query('DELETE FROM `role_permissions` WHERE `permission_key` = ?', ['media.view']);
    await q.query('DELETE FROM `permissions` WHERE `key` = ?', ['media.view']);
  }
}
