import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `password_enc` on the campaign's results link and on each doctor's link: the password sealed with AES-GCM
 * (common/security/link-password.ts) so the admin can see and copy it again. Sign-in still checks `password_hash`.
 * Links made before stay as they are (NULL): their password cannot be shown until a new one is set.
 */
export class LinkPasswordShown1799000000000 implements MigrationInterface {
  name = 'LinkPasswordShown1799000000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const t of ['campaign_portals', 'campaign_doctor_portals']) {
      const has: any[] = await q.query(
        "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'password_enc'",
        [t],
      );
      if (!has.length) await q.query(`ALTER TABLE \`${t}\` ADD COLUMN \`password_enc\` varchar(255) NULL`);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const t of ['campaign_portals', 'campaign_doctor_portals']) {
      await q.query(`ALTER TABLE \`${t}\` DROP COLUMN \`password_enc\``);
    }
  }
}
