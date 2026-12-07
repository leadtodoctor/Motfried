import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Readable addresses for the password pages: /campaign/<campaign name> (and <campaign>-<doctor> for a doctor's link in
 * a campaign) and /clinic/<doctor name>. The random slug stays and keeps working; the alias is the one shown.
 */
export class PortalAliases1797700000000 implements MigrationInterface {
  name = 'PortalAliases1797700000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const t of ['campaign_portals', 'campaign_doctor_portals', 'clinic_portals']) {
      await q.query(`ALTER TABLE \`${t}\` ADD \`alias\` varchar(80) NULL`);
      await q.query(`ALTER TABLE \`${t}\` ADD UNIQUE INDEX \`UQ_${t}_alias\` (\`alias\`)`);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const t of ['campaign_portals', 'campaign_doctor_portals', 'clinic_portals']) {
      await q.query(`DROP INDEX \`UQ_${t}_alias\` ON \`${t}\``);
      await q.query(`ALTER TABLE \`${t}\` DROP COLUMN \`alias\``);
    }
  }
}
