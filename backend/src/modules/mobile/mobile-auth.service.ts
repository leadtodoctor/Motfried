import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import * as argon2 from 'argon2';
import { isBcryptHash, verifyPassword } from '../../common/password/verify-password';
import { User } from '../users/entities/user.entity';
import { Company } from '../companies/entities/company.entity';
import { CompanyMembership, MembershipStatus } from '../company-memberships/entities/company-membership.entity';
import { AuthService } from '../auth/auth.service';
import { EntitlementService } from '../subscriptions/entitlement.service';
import { toCanonicalPhone } from '../../common/phone/phone';
import { LIVE_STATUSES } from '../../common/phone/user-phone';
import { effectiveProfile } from '../companies/industry/industries';
import { LeadStatusesService } from '../../features/lead-statuses/lead-statuses.service';

/**
 * Mobile sign-in, keeping the contract the Android app already speaks (`{token, user:{name}}`)
 * and adding the company and the entitlement the SaaS rules need.
 */
@Injectable()
export class MobileAuthService {
  // Verified when the phone is unknown, so response time does not reveal which numbers have accounts.
  private dummyHash?: Promise<string>;

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Company) private readonly companies: Repository<Company>,
    @InjectRepository(CompanyMembership) private readonly memberships: Repository<CompanyMembership>,
    private readonly auth: AuthService,
    private readonly entitlements: EntitlementService,
    private readonly statuses: LeadStatusesService,
  ) {}

  async login(phone: string, password: string) {
    const key = toCanonicalPhone(phone);
    const user = key ? await this.users.findOne({ where: { phone_key: key, status: In(LIVE_STATUSES) } }) : null;
    this.dummyHash ??= argon2.hash('not-a-real-password');
    const matches = await verifyPassword(user ? user.password_hash : await this.dummyHash, password);
    if (!user || !matches) throw new UnauthorizedException('Invalid phone or password');
    if (isBcryptHash(user.password_hash)) await this.users.update(user.id, { password_hash: await argon2.hash(password) });

    const membership = user.company_id
      ? await this.memberships.findOne({ where: { user_id: user.id, company_id: user.company_id, status: MembershipStatus.ACTIVE } })
      : null;
    if (!user.company_id || !membership) {
      throw new ForbiddenException({ message: 'This account is not assigned to a company', code: 'NO_COMPANY' });
    }
    // The app signs in with phone + password only (no emailed code): the Setter goes straight on to choosing the work line.
    return this.session(user, membership);
  }

  private async session(user: User, membership: CompanyMembership) {
    const company = await this.companies.findOneOrFail({ where: { id: user.company_id as string } });

    const { access_token } = await this.auth.generateTokens(user);
    return {
      token: access_token,
      user: { id: user.id, name: user.name, phone: user.phone, role: membership.role },
      company: {
        id: company.id,
        name: company.name,
        client_label: company.client_label,
        call_center_label: company.call_center_label,
        crm_manager_label: company.crm_manager_label,
        phone_whatsapp: company.phone_whatsapp,
        phone_telephone: company.phone_telephone,
        // The company's own words and status names, so every screen in the app reads like its dashboard.
        terms: effectiveProfile(company.industry, company.terms, company.features).terms,
      },
      must_change_password: !!user.must_change_password,
      // Login stays possible in every state so the app can explain a restriction (D6).
      entitlement: await this.entitlements.resolve(company.id, membership.role),
    };
  }

  /** The company's current words, for the app to refresh on resume (an owner may rename a status at any time). */
  async terms(companyId: string | null) {
    const company = companyId ? await this.companies.findOne({ where: { id: companyId } }) : null;
    const statuses = companyId ? (await this.statuses.active(companyId)).map((s) => ({ id: s.id, label: s.label, kind: s.kind, color: s.color })) : [];
    return { terms: effectiveProfile(company?.industry, company?.terms, company?.features).terms, statuses };
  }

  async logout(userId: string) {
    await this.auth.logout(userId);
    return { ok: true };
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const result = await this.auth.changePassword(userId, currentPassword, newPassword);
    return { ok: true, token: result.access_token };
  }
}
