import { BadRequestException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { joinedAt } from '../../common/tenant/joined-at';
import { withStatusNames } from '../../common/terms/company-wording';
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

  async login(phone: string, password: string, deviceIdParam?: string, deviceNameParam?: string) {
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
    // The app is the call centre's: only the Setter accounts the company adds from its dashboard sign in here.
    if (membership.role !== 'sales') {
      throw new ForbiddenException({ message: 'هذا التطبيق لحسابات الـ Call Center التي يضيفها مسؤول الشركة من لوحة التحكم؛ ادخل من موقع متفرّد', code: 'NOT_A_SETTER' });
    }
    await this.bindDevice(user, deviceIdParam, deviceNameParam);
    // The app signs in with phone + password only (no emailed code): the Setter goes straight on to choosing the work line.
    return this.session(user, membership);
  }

  /**
   * One phone per Setter account. The first sign-in ties the account to the phone; another phone is refused until the
   * company unties it from the accounts page (which also ends the session). A build too old to send a phone id may
   * still sign in an account that is tied to no phone, so nobody is locked out by the update itself.
   */
  private async bindDevice(user: User, deviceIdParam?: string, deviceNameParam?: string) {
    const deviceId = typeof deviceIdParam === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(deviceIdParam) ? deviceIdParam : null;
    const deviceName = typeof deviceNameParam === 'string' ? deviceNameParam.trim().slice(0, 120) || null : null;
    if (!deviceId) {
      if (user.mobile_device_id) {
        throw new ForbiddenException({ message: 'حدّث التطبيق إلى آخر نسخة ثم سجّل الدخول', code: 'APP_UPDATE_REQUIRED' });
      }
      return;
    }
    if (user.mobile_device_id && user.mobile_device_id !== deviceId) {
      throw new ForbiddenException({
        message: `هذا الحساب مسجّل على هاتف آخر${user.mobile_device_name ? ` (${user.mobile_device_name})` : ''}. اطلب من مسؤول الشركة إلغاء ربط الهاتف من صفحة الحسابات.`,
        code: 'DEVICE_LOCKED',
      });
    }
    await this.users.update(user.id, {
      mobile_device_id: deviceId,
      mobile_device_name: deviceName ?? user.mobile_device_name,
      ...(user.mobile_device_id ? {} : { mobile_device_bound_at: new Date() }),
    });
  }

  private async session(user: User, membership: CompanyMembership) {
    const company = await this.companies.findOneOrFail({ where: { id: user.company_id as string } });

    const { access_token } = await this.auth.generateTokens(user);
    return {
      token: access_token,
      // the app shows and uploads only the phone's calls from this moment on (see common/tenant/joined-at.ts)
      user: { id: user.id, name: user.name, phone: user.phone, role: membership.role, joinedAt: new Date(membership.created_at).getTime() || null },
      company: {
        id: company.id,
        name: company.name,
        client_label: company.client_label,
        call_center_label: company.call_center_label,
        crm_manager_label: company.crm_manager_label,
        phone_whatsapp: company.phone_whatsapp,
        phone_telephone: company.phone_telephone,
        // The company's own words and status names, so every screen in the app reads like its dashboard.
        terms: await withStatusNames(this.companies.manager, company.id, effectiveProfile(company.industry, company.terms, company.features).terms),
      },
      must_change_password: !!user.must_change_password,
      // Login stays possible in every state so the app can explain a restriction (D6).
      entitlement: await this.entitlements.resolve(company.id, membership.role),
    };
  }

  /** The company's current words, for the app to refresh on resume (an owner may rename a status at any time). */
  async terms(companyId: string | null, userId?: string) {
    const company = companyId ? await this.companies.findOne({ where: { id: companyId } }) : null;
    const statuses = companyId ? (await this.statuses.active(companyId)).map((s) => ({ id: s.id, label: s.label, kind: s.kind, color: s.color })) : [];
    // refreshed on every resume, so a phone signed in before this field existed learns its floor too
    const joined = companyId && userId ? await joinedAt(this.companies.manager, companyId, userId) : null;
    return { terms: await withStatusNames(this.companies.manager, companyId, effectiveProfile(company?.industry, company?.terms, company?.features).terms), statuses, joinedAt: joined };
  }

  async logout(userId: string) {
    await this.auth.logout(userId);
    return { ok: true };
  }

  /**
   * The Setter frees their own account from this phone (moving to a new one): confirmed with the password so a
   * borrowed, unlocked phone cannot do it, and the session ends so the old phone is signed out at once.
   * 400 (not 401) on a wrong password, so the app does not read it as an expired session.
   */
  async unbindDevice(userId: string, password: string) {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user || !(await verifyPassword(user.password_hash, password))) {
      throw new BadRequestException({ message: 'كلمة المرور غير صحيحة', code: 'BAD_PASSWORD' });
    }
    await this.users.update(user.id, { mobile_device_id: null, mobile_device_name: null, mobile_device_bound_at: null });
    await this.auth.logout(user.id);
    return { ok: true };
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const result = await this.auth.changePassword(userId, currentPassword, newPassword);
    return { ok: true, token: result.access_token };
  }
}
