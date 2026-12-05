import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * «آخر ظهور»: when each member was last seen signed in, and where (the Setter app or the website). Written by the JWT
 * strategy at most once a minute per member, so the accounts page can show who has not opened the app.
 */
export class MembershipLastSeen1797100000000 implements MigrationInterface {
  name = 'MembershipLastSeen1797100000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `company_memberships` ADD `last_seen_at` datetime(3) NULL, ADD `last_seen_via` varchar(8) NULL');
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query('ALTER TABLE `company_memberships` DROP COLUMN `last_seen_via`, DROP COLUMN `last_seen_at`');
  }
}
