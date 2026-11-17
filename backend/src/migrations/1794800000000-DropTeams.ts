import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Teams are gone: a company is one group. Every member and every clinic is taken out of its team so nothing is left sorted by a
 * group that no screen shows any more. The columns and the teams table stay (empty of meaning), so this loses no structure.
 */
export class DropTeams1794800000000 implements MigrationInterface {
  name = 'DropTeams1794800000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query('UPDATE `company_memberships` SET `team_id` = NULL WHERE `team_id` IS NOT NULL');
    await q.query('UPDATE `doctors` SET `team_id` = NULL WHERE `team_id` IS NOT NULL');
  }

  public async down(): Promise<void> {
    // the old grouping is not kept anywhere, so there is nothing to put back
  }
}
