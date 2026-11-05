import { MigrationInterface, QueryRunner } from 'typeorm';

/** Phase 3: daily stats, targets (with history), attendance records and badge overrides. */
export class Performance1793900000000 implements MigrationInterface {
  name = 'Performance1793900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      "CREATE TABLE `daily_stats` (`company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `stat_date` varchar(10) NOT NULL, `answered_count` int UNSIGNED NOT NULL DEFAULT '0', `no_answer_count` int UNSIGNED NOT NULL DEFAULT '0', `talk_seconds` int UNSIGNED NOT NULL DEFAULT '0', `active_work_seconds` int UNSIGNED NOT NULL DEFAULT '0', `work_start_at` varchar(40) NULL, `work_end_at` varchar(40) NULL, `incoming_count` int UNSIGNED NOT NULL DEFAULT '0', `outgoing_count` int UNSIGNED NOT NULL DEFAULT '0', `missed_count` int UNSIGNED NOT NULL DEFAULT '0', `incoming_talk_seconds` int UNSIGNED NOT NULL DEFAULT '0', `ring_seconds_total` int UNSIGNED NOT NULL DEFAULT '0', `ring_sample_count` int UNSIGNED NOT NULL DEFAULT '0', `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (`company_id`, `user_id`, `stat_date`)) ENGINE=InnoDB",
    );
    await q.query(
      "CREATE TABLE `rep_targets` (`company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `calls_target` int UNSIGNED NULL, `minutes_target` int UNSIGNED NULL, `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updated_by` varchar(36) NULL, PRIMARY KEY (`company_id`, `user_id`)) ENGINE=InnoDB",
    );
    await q.query(
      "CREATE TABLE `rep_target_history` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `calls_target` int UNSIGNED NULL, `minutes_target` int UNSIGNED NULL, `effective_from` varchar(10) NOT NULL, `set_by` varchar(36) NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX `IDX_rep_target_history_user_day` (`company_id`, `user_id`, `effective_from`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
    );
    await q.query(
      "CREATE TABLE `attendance_records` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `on_date` varchar(10) NOT NULL, `kind` varchar(12) NOT NULL, `from_time` varchar(5) NULL, `to_time` varchar(5) NULL, `approved` tinyint NOT NULL DEFAULT 1, `note` varchar(500) NULL, `recorded_by` varchar(36) NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), UNIQUE INDEX `UQ_attendance_user_day` (`company_id`, `user_id`, `on_date`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
    );
    await q.query(
      "CREATE TABLE `badge_overrides` (`id` bigint UNSIGNED NOT NULL AUTO_INCREMENT, `company_id` varchar(36) NOT NULL, `user_id` varchar(36) NOT NULL, `on_date` varchar(10) NOT NULL, `reason` varchar(500) NOT NULL, `status` varchar(10) NOT NULL DEFAULT 'exempt', `recorded_by` varchar(36) NULL, `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), UNIQUE INDEX `UQ_badge_overrides_user_day` (`company_id`, `user_id`, `on_date`), PRIMARY KEY (`id`)) ENGINE=InnoDB",
    );
    for (const [t, n] of [['daily_stats', 'daily_stats'], ['rep_targets', 'rep_targets'], ['rep_target_history', 'rep_target_history'], ['attendance_records', 'attendance'], ['badge_overrides', 'badge_overrides']]) {
      await q.query(`ALTER TABLE \`${t}\` ADD CONSTRAINT \`FK_${n}_company\` FOREIGN KEY (\`company_id\`) REFERENCES \`companies\`(\`id\`) ON DELETE RESTRICT ON UPDATE NO ACTION`);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const [t, n] of [['daily_stats', 'daily_stats'], ['rep_targets', 'rep_targets'], ['rep_target_history', 'rep_target_history'], ['attendance_records', 'attendance'], ['badge_overrides', 'badge_overrides']]) {
      await q.query(`ALTER TABLE \`${t}\` DROP FOREIGN KEY \`FK_${n}_company\``);
      await q.query(`DROP TABLE \`${t}\``);
    }
  }
}
