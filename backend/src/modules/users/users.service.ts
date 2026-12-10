import { assertNotCompanyOwner } from '../../common/tenant/company-owner';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as argon2 from 'argon2';
import { verifyPassword } from '../../common/password/verify-password';
import { User, UserStatus } from './entities/user.entity';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { CompanyMembership, MembershipStatus } from '../company-memberships/entities/company-membership.entity';
import { LIVE_STATUSES, assertPhoneFree, phoneFields, rethrowPhoneConflict } from '../../common/phone/user-phone';
import { PLATFORM_ADMIN, TenantPrincipal, hasPermission, isPlatformAdmin, tenantScope } from '../../common/tenant/tenant-scope';
import { RbacService } from '../rbac/rbac.service';
import { PlanLimitsService } from '../subscriptions/plan-limits.service';

/** Profile fields a user may change on themselves (their password has its own change-password route). */
const PROFILE_FIELDS = ['name', 'phone', 'address', 'social_links', 'whatsapp_phone'];
/** What a company's account manager (CRM Admin) may change on another member: everything except role, company and status. */
const MEMBER_FIELDS = [...PROFILE_FIELDS, 'email', 'password'];

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User) private repo: Repository<User>,
    @InjectRepository(CompanyMembership) private memberships: Repository<CompanyMembership>,
    private readonly rbac: RbacService,
    private readonly limits: PlanLimitsService,
  ) {}

  /**
   * Platform admins create anyone; a company member with accounts.manage creates members of their own
   * company only, never with a platform role, and only with a role they are allowed to hand out
   * (see RbacService.assertCanAssign; default sales).
   */
  async create(dto: CreateUserDto, actor?: TenantPrincipal) {
    const exists = await this.repo.findOne({ where: { email: dto.email } });
    if (exists) throw new ConflictException('Email already exists');
    const { password, role, ...rest } = dto as any;

    let company_id: string | undefined = rest.company_id;
    if (actor && !isPlatformAdmin(actor)) {
      if (rest.platform_role) throw new ForbiddenException('platform_role cannot be set');
      if (rest.status && rest.status !== UserStatus.ACTIVE && rest.status !== UserStatus.PENDING) {
        throw new ForbiddenException('status cannot be set');
      }
      company_id = tenantScope(actor);
      await this.rbac.assertCanAssign(actor, company_id as string, role || 'sales');
    } else {
      if (rest.platform_role && rest.platform_role !== PLATFORM_ADMIN) {
        throw new ForbiddenException(`platform_role must be '${PLATFORM_ADMIN}'`);
      }
      if (company_id && role) await this.rbac.assertCanAssign(actor, company_id, role);
    }

    if (company_id) await this.rbac.assertMediaBuyerFree(company_id, role || 'sales');
    const password_hash = await argon2.hash(password);
    const phone = rest.phone ? phoneFields(rest.phone) : {};
    const status = dto.status || UserStatus.ACTIVE;
    if ((phone as any).phone_key && LIVE_STATUSES.includes(status)) await assertPhoneFree(this.repo, (phone as any).phone_key);
    // A new live account takes one of the plan's seats (max_users); a stopped one takes none until it is turned on.
    if (company_id && LIVE_STATUSES.includes(status)) await this.limits.assertRoom(company_id, 'users', actor);
    const user = await this.repo
      // an account an admin creates is vouched for by that admin: only self sign-ups confirm their address first
      .save(this.repo.create({ ...rest, ...phone, company_id, password_hash, status, email_verified_at: new Date() }) as any)
      .catch(rethrowPhoneConflict) as unknown as User;
    if (company_id) {
      await this.memberships.save(this.memberships.create({ company_id, user_id: user.id, role: role || 'sales' }));
    }
    return user;
  }

  /** `companyId` undefined = platform admin. */
  findAll(companyId?: string) {
    if (companyId) {
      return this.repo.find({ where: { company_id: companyId } });
    }
    return this.repo.find();
  }

  async findOne(id: string, companyId?: string) {
    const user = await this.repo.findOne({ where: companyId ? { id, company_id: companyId } : { id } });
    if (!user) throw new NotFoundException(`User ${id} not found`);
    return user;
  }

  /** Read access: platform admin, the user themselves, or a member of the same company holding accounts.view. */
  async findOneFor(id: string, actor: TenantPrincipal) {
    if (isPlatformAdmin(actor) || actor.id === id) return this.findOne(id);
    if (!hasPermission(actor, 'accounts.view')) throw new NotFoundException(`User ${id} not found`);
    return this.findOne(id, tenantScope(actor));
  }

  /**
   * Unties a Setter's app account from its phone and ends its sessions, so it can sign in on another phone (a new
   * phone, a lost one). The company's own accounts only; the platform admin any.
   */
  async resetMobileDevice(id: string, actor: TenantPrincipal) {
    const user = await this.findOne(id, isPlatformAdmin(actor) ? undefined : (tenantScope(actor) as string));
    await this.repo.update(user.id, { mobile_device_id: null, mobile_device_name: null, mobile_device_bound_at: null });
    await this.repo.increment({ id: user.id }, 'token_version', 1);
    return { ok: true };
  }

  async findByEmail(email: string) {
    return this.repo.findOne({ where: { email } });
  }

  async update(id: string, dto: UpdateUserDto, actor: TenantPrincipal) {
    const { password, current_password: currentPassword, role: _role, ...rest } = dto as any;
    let target: User;

    if (isPlatformAdmin(actor)) {
      target = await this.findOne(id);
      if (rest.platform_role && rest.platform_role !== PLATFORM_ADMIN) {
        throw new ForbiddenException(`platform_role must be '${PLATFORM_ADMIN}'`);
      }
    } else {
      const isSelf = actor.id === id;
      const managesAccounts = hasPermission(actor, 'accounts.manage');
      if (!isSelf && !managesAccounts) throw new NotFoundException(`User ${id} not found`);
      target = isSelf ? await this.findOne(id) : await this.findOne(id, tenantScope(actor));
      if (target.platform_role === PLATFORM_ADMIN && !isSelf) throw new NotFoundException(`User ${id} not found`);
      if (!isSelf) {
        // Nobody manages an account whose role sits above what they may hand out.
        const membership = await this.memberships.findOne({ where: { company_id: tenantScope(actor), user_id: id } });
        await this.rbac.assertCanAssign(actor, tenantScope(actor) as string, membership?.role ?? 'sales', { mustExist: false });
      }

      // Role, tenant and status never change here (they have their own routes). A manager may also reset another
      // member's email and password; on themselves a user changes the profile only (the password has its own route).
      const allowed = isSelf ? PROFILE_FIELDS : MEMBER_FIELDS;
      const forbidden = [...Object.keys(rest), ...(password ? ['password'] : [])].filter(
        (k) => (k === 'password' || rest[k] !== undefined) && !allowed.includes(k),
      );
      if (forbidden.length) {
        throw new ForbiddenException(`Not allowed to change: ${[...new Set(forbidden)].join(', ')}`);
      }
      // A company's CRM Admin sets an employee's new password only with the employee's current one.
      if (password && !isSelf) {
        if (!currentPassword) throw new BadRequestException({ message: 'أدخل كلمة المرور الحالية للموظف لتغييرها', code: 'CURRENT_PASSWORD_REQUIRED' });
        if (!(await verifyPassword(target.password_hash, currentPassword))) {
          throw new BadRequestException({ message: 'كلمة المرور الحالية للموظف غير صحيحة', code: 'CURRENT_PASSWORD_WRONG' });
        }
      }
    }

    const updates: any = { ...rest };
    if (rest.email !== undefined) {
      const email = String(rest.email).trim();
      if (!email) throw new BadRequestException('البريد الإلكتروني مطلوب');
      const taken = await this.repo.findOne({ where: { email } });
      if (taken && taken.id !== id) throw new ConflictException('هذا البريد مستخدم في حساب آخر');
      updates.email = email;
    }
    if (password) {
      updates.password_hash = await argon2.hash(password);
    }
    if (rest.phone !== undefined) {
      if (rest.phone) {
        Object.assign(updates, phoneFields(rest.phone));
        if (LIVE_STATUSES.includes(target.status)) await assertPhoneFree(this.repo, updates.phone_key, id);
      } else {
        updates.phone = null;
        updates.phone_key = null;
      }
    }
    await this.repo.update(id, updates).catch(rethrowPhoneConflict);
    return this.findOne(id);
  }

  async remove(id: string) {
    await this.findOne(id);
    await assertNotCompanyOwner(this.repo.manager, id);
    await this.repo.delete(id);
    return { message: 'User deleted' };
  }

  async changeStatus(id: string, status: UserStatus, actor: TenantPrincipal) {
    if (!Object.values(UserStatus).includes(status)) throw new BadRequestException('Invalid status');
    const target = isPlatformAdmin(actor) ? await this.findOne(id) : await this.findOne(id, tenantScope(actor));
    if (!isPlatformAdmin(actor) && (target.platform_role === PLATFORM_ADMIN || target.id === actor.id)) {
      throw new ForbiddenException('Not allowed to change this account status');
    }
    // Re-activating must not create a second active user with the same phone.
    if (LIVE_STATUSES.includes(status) && target.phone_key) await assertPhoneFree(this.repo, target.phone_key, id);
    // A stopped employee frees their seat; turning them back on needs a free seat in the plan again.
    if (LIVE_STATUSES.includes(status) && !LIVE_STATUSES.includes(target.status)) {
      const companyIds = (await this.memberships.find({ where: { user_id: id, status: MembershipStatus.ACTIVE } })).map((m) => m.company_id);
      for (const companyId of companyIds) await this.limits.assertRoom(companyId, 'users', actor);
    }
    await this.repo.update(id, { status }).catch(rethrowPhoneConflict);
    return this.findOne(id);
  }
}
