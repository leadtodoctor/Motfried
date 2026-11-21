import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as argon2 from 'argon2';
import { Repository } from 'typeorm';
import { PLATFORM_ADMIN } from '../common/tenant/tenant-scope';
import { User, UserStatus } from '../modules/users/entities/user.entity';

export const MIN_ADMIN_PASSWORD = 12;

type Env = Record<string, string | undefined>;

/**
 * The first platform administrator of a fresh deployment. A production database starts empty and the demo seed
 * never runs there, so without this nobody could open /platform to add plans or review payments.
 *
 * Set PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD (and optionally PLATFORM_ADMIN_NAME) on the first deploy. The
 * account is created once, only while no platform administrator exists, and an existing account is never changed
 * (or promoted): after that the variables can be deleted. Nothing about the password is ever logged.
 */
@Injectable()
export class PlatformAdminBootstrap implements OnModuleInit {
  private readonly logger = new Logger(PlatformAdminBootstrap.name);

  constructor(@InjectRepository(User) private readonly users: Repository<User>) {}

  async onModuleInit() {
    await this.run(process.env);
  }

  /** What happened, for the tests and the log: created, skipped (with why), or nothing asked. */
  async run(env: Env): Promise<'created' | 'exists' | 'not_configured' | 'invalid' | 'email_taken'> {
    const email = env.PLATFORM_ADMIN_EMAIL?.trim().toLowerCase();
    const password = env.PLATFORM_ADMIN_PASSWORD ?? '';
    if (!email && !password) return 'not_configured';

    if (await this.users.count({ where: { platform_role: PLATFORM_ADMIN } })) {
      this.logger.log('A platform administrator already exists; PLATFORM_ADMIN_* is ignored (it can be removed).');
      return 'exists';
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < MIN_ADMIN_PASSWORD) {
      this.logger.error(`PLATFORM_ADMIN_EMAIL must be an email and PLATFORM_ADMIN_PASSWORD at least ${MIN_ADMIN_PASSWORD} characters; no administrator was created.`);
      return 'invalid';
    }
    if (await this.users.count({ where: { email } })) {
      // promoting an existing account from an environment variable would hand the platform to whoever owns it
      this.logger.error('PLATFORM_ADMIN_EMAIL belongs to an existing account; choose another email. No administrator was created.');
      return 'email_taken';
    }
    await this.users.save(
      this.users.create({
        name: env.PLATFORM_ADMIN_NAME?.trim() || 'Platform Admin',
        email,
        password_hash: await argon2.hash(password),
        platform_role: PLATFORM_ADMIN,
        status: UserStatus.ACTIVE,
        must_change_password: false,
        email_verified_at: new Date(),
      }),
    );
    this.logger.log(`Platform administrator created for ${email}.`);
    return 'created';
  }
}
