import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import * as argon2 from 'argon2';
import { assertAcceptablePassword } from '../../common/auth/password-policy';
import { toCanonicalPhone } from '../../common/phone/phone';
import { assertPhoneFree, rethrowPhoneConflict } from '../../common/phone/user-phone';
import { Service } from '../../domain/core/service.entity';
import { CompanyMembership } from '../company-memberships/entities/company-membership.entity';
import { Company, CompanyStatus } from '../companies/entities/company.entity';
import { CLINIC_SERVICES } from '../companies/industry/clinic-services';
import { PlanPrice, PriceInterval } from '../plan-prices/entities/plan-price.entity';
import { OWNER_KEY } from '../rbac/permissions.catalogue';
import { Subscription, SubscriptionStatus } from '../subscriptions/entities/subscription.entity';
import { User, UserStatus } from '../users/entities/user.entity';
import { RegisterCompanyDto } from './dto/register-company.dto';

export const DEFAULT_TRIAL_DAYS = 7;
const MAX_TRIAL_DAYS = 90;

/**
 * Company sign-up (the `registration` capability of docs/rebuild/07): in one transaction, the company with the
 * industry it chose, its owner's account and membership, a first team (the original's group A), and a free trial
 * on the cheapest active monthly price. Nothing is left half-made when any step fails.
 */
@Injectable()
export class RegistrationService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
  ) {}

  /** TRIAL_DAYS (0 turns trials off), capped so a typo cannot give away a year. */
  trialDays(): number {
    const raw = this.config.get<string>('TRIAL_DAYS');
    if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_TRIAL_DAYS;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 ? Math.min(n, MAX_TRIAL_DAYS) : DEFAULT_TRIAL_DAYS;
  }

  async register(dto: RegisterCompanyDto): Promise<User> {
    const phoneKey = toCanonicalPhone(dto.phone);
    if (!phoneKey) throw new BadRequestException({ message: 'رقم الهاتف غير صحيح، أدخله بصيغة 01xxxxxxxxx', code: 'INVALID_PHONE' });
    try {
      assertAcceptablePassword(dto.password, { phone_key: phoneKey });
    } catch {
      throw new BadRequestException({ message: 'لا يمكن أن تكون كلمة المرور رقم هاتفك', code: 'WEAK_PASSWORD' });
    }
    // The clinic type is asked of clinics, the field's own name of "مجال تاني"; the other templates keep neither.
    const specialty = dto.industry === 'clinic' ? dto.specialty ?? null : null;
    const industryLabel = dto.industry === 'general' ? dto.industry_label?.trim() || null : null;
    if (dto.industry === 'clinic' && !specialty) throw new BadRequestException({ message: 'اختر نوع العيادة', code: 'SPECIALTY_REQUIRED' });
    if (dto.industry === 'general' && !industryLabel) throw new BadRequestException({ message: 'أدخل اسم المجال', code: 'INDUSTRY_LABEL_REQUIRED' });
    const password_hash = await argon2.hash(dto.password);
    const days = this.trialDays();

    return this.dataSource.transaction(async (em) => {
      const users = em.getRepository(User);
      if (await users.findOne({ where: { email: dto.email }, select: { id: true } })) {
        throw new ConflictException({ message: 'هذا البريد مسجّل مسبقًا. سجّل الدخول أو استخدم بريدًا آخر', code: 'EMAIL_TAKEN' });
      }
      try {
        await assertPhoneFree(users, phoneKey);
      } catch {
        throw new ConflictException({ message: 'رقم الهاتف مسجّل لحساب آخر. سجّل الدخول أو استخدم رقمًا آخر', code: 'PHONE_TAKEN' });
      }

      const company = await em.getRepository(Company).save(
        em.getRepository(Company).create({ name: dto.company_name, industry: dto.industry, specialty, industry_label: industryLabel, status: CompanyStatus.ACTIVE, phone_whatsapp: dto.phone }),
      );
      const owner = (await users
        .save(users.create({ name: dto.owner_name, email: dto.email, phone: dto.phone, phone_key: phoneKey, password_hash, status: UserStatus.ACTIVE, company_id: company.id }) as any)
        .catch((e: any) => {
          if ((e?.code ?? e?.driverError?.code) === 'ER_DUP_ENTRY' && /email/i.test(String(e?.sqlMessage ?? e?.message))) {
            throw new ConflictException({ message: 'هذا البريد مسجّل مسبقًا. سجّل الدخول أو استخدم بريدًا آخر', code: 'EMAIL_TAKEN' });
          }
          try {
            rethrowPhoneConflict(e);
          } catch (mapped) {
            if (mapped instanceof ConflictException) throw new ConflictException({ message: 'رقم الهاتف مسجّل لحساب آخر. سجّل الدخول أو استخدم رقمًا آخر', code: 'PHONE_TAKEN' });
            throw mapped;
          }
        })) as User;
      await em.getRepository(Company).update({ id: company.id }, { owner_user_id: owner.id });
      await em.getRepository(CompanyMembership).save(em.getRepository(CompanyMembership).create({ company_id: company.id, user_id: owner.id, role: OWNER_KEY }));
      // A clinic starts with the services usual for its type; the owner edits the list from the services page.
      const starter = specialty ? CLINIC_SERVICES[specialty] ?? [] : [];
      if (starter.length) await em.getRepository(Service).insert(starter.map((name) => ({ company_id: company.id, name })));

      if (days > 0) {
        // «الباقة التجريبية» (plans.is_trial); before it exists, the cheapest active monthly price as before
        const price =
          (await em
            .getRepository(PlanPrice)
            .createQueryBuilder('pp')
            .innerJoin('pp.plan', 'p')
            .where('p.is_trial = :on', { on: true })
            .orderBy('pp.created_at', 'ASC')
            .getMany()
            .then((list) => list.find((pp) => pp.interval === PriceInterval.MONTH) ?? list[0] ?? null)) ??
          (await em
            .getRepository(PlanPrice)
            .createQueryBuilder('pp')
            .innerJoin('pp.plan', 'p')
            .where('pp.is_active = :on AND p.is_active = :on AND p.company_id IS NULL AND pp.interval = :month', { on: true, month: PriceInterval.MONTH })
            .orderBy('pp.amount', 'ASC')
            .getOne());
        if (price) {
          const now = new Date();
          const end = new Date(now.getTime() + days * 864e5);
          await em.getRepository(Subscription).save(
            em.getRepository(Subscription).create({
              company_id: company.id,
              plan_price_id: price.id,
              status: SubscriptionStatus.TRIALING,
              starts_at: now,
              current_period_start: now,
              current_period_end: end,
              trial_ends_at: end,
            }),
          );
        }
      }
      return owner;
    });
  }
}
