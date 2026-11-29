import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Reps now link to campaigns only (التوزيع والربط). An older link to a whole doctor whose doctor has exactly one campaign
 * becomes a link to that campaign: it reaches the same leads. A doctor with several campaigns keeps its whole-doctor link
 * (shown as «كل حملات ‹الطبيب›») until someone picks a campaign for that slot, so no rep loses leads on deploy.
 */
export class CampaignLinks1796700000000 implements MigrationInterface {
  name = 'CampaignLinks1796700000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE user_doctors ud
         JOIN (SELECT company_id, doctor_id, MIN(id) AS campaign_id FROM campaigns WHERE doctor_id IS NOT NULL GROUP BY company_id, doctor_id HAVING COUNT(*) = 1) one
           ON one.company_id = ud.company_id AND one.doctor_id = ud.doctor_id
          SET ud.campaign_id = one.campaign_id
        WHERE ud.campaign_id IS NULL AND ud.doctor_id IS NOT NULL`,
    );
  }

  public async down(): Promise<void> {
    // a campaign link reaches the same leads as the whole-doctor link it replaced; nothing to undo
  }
}
