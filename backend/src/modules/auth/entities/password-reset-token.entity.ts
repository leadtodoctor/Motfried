import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/** One issued reset link. `id` is the `jti` inside the signed token; `used_at` is set the moment the link is spent. */
@Entity('password_reset_tokens')
export class PasswordResetToken {
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  @Index('IDX_password_reset_tokens_user')
  @Column({ name: 'user_id', type: 'varchar', length: 36 })
  user_id: string;

  @Column({ name: 'expires_at', type: 'datetime', precision: 3 })
  expires_at: Date;

  @Column({ name: 'used_at', type: 'datetime', precision: 3, nullable: true })
  used_at: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  created_at: Date;
}
