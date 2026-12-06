import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The calling staff are called «Call Center» on screen instead of «Setter». Company words come from the industry
 * templates in code (only a company's own overrides are stored), so the one stored copy that still says «Setter» is
 * the plans' bullet text shown on the billing page.
 */
export class CallCenterWording1797400000000 implements MigrationInterface {
  name = 'CallCenterWording1797400000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query("UPDATE `plans` SET `features` = REPLACE(CAST(`features` AS CHAR), 'Setter', 'Call Center') WHERE CAST(`features` AS CHAR) LIKE '%Setter%'");
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query("UPDATE `plans` SET `features` = REPLACE(CAST(`features` AS CHAR), 'Call Center', 'Setter') WHERE CAST(`features` AS CHAR) LIKE '%Call Center%'");
  }
}
