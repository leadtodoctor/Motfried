import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { Plan } from './entities/plan.entity';
import { CreatePlanDto } from './dto/create-plan.dto';
import { UpdatePlanDto } from './dto/update-plan.dto';

@Injectable()
export class PlansService {
  constructor(
    @InjectRepository(Plan)
    private readonly repo: Repository<Plan>,
  ) {}

  async create(dto: CreatePlanDto) {
    const plan = this.repo.create(dto);
    return this.repo.save(plan);
  }

  /** The public catalogue: plans every company can buy (a plan made for one company is left out). */
  async findAll() {
    return this.repo.find({
      where: { company_id: IsNull() },
      relations: ['plan_prices'],
      order: { created_at: 'ASC' },
    });
  }

  /**
   * The plans a signed-in caller may see: the public ones and, for a company, the plans made for it. The platform
   * admin (outside the company view) sees every plan.
   */
  async findAvailable(companyId: string | null, everything: boolean) {
    if (everything) return this.repo.find({ relations: ['plan_prices'], order: { created_at: 'ASC' } });
    return this.repo.find({
      where: companyId ? [{ company_id: IsNull() }, { company_id: companyId }] : { company_id: IsNull() },
      relations: ['plan_prices'],
      order: { created_at: 'ASC' },
    });
  }

  async findOne(id: string) {
    const plan = await this.repo.findOne({
      where: { id },
      relations: ['plan_prices'],
    });
    if (!plan) throw new NotFoundException(`Plan ${id} not found`);
    return plan;
  }

  async update(id: string, dto: UpdatePlanDto) {
    const plan = await this.findOne(id);
    // the trial plan is what sign-up gives every new company: it cannot be switched off
    if (plan.is_trial && (dto as any).is_active === false) throw new BadRequestException({ message: 'الباقة التجريبية لا تُوقف: كل شركة جديدة تبدأ بها', code: 'TRIAL_PLAN_LOCKED' });
    await this.repo.update(id, dto);
    return this.findOne(id);
  }

  /**
   * Deletes a plan with its prices, only while no company's subscription or payment points at it (those keep the plan
   * they paid for; switch the plan off instead). The trial plan is never deleted.
   */
  async remove(id: string) {
    const plan = await this.findOne(id);
    if (plan.is_trial) throw new BadRequestException({ message: 'الباقة التجريبية لا تُحذف: كل شركة جديدة تبدأ بها', code: 'TRIAL_PLAN_LOCKED' });
    const [{ n }] = await this.repo.query(
      `SELECT (SELECT COUNT(*) FROM subscriptions s JOIN plan_prices pp ON pp.id = s.plan_price_id WHERE pp.plan_id = ?) AS n`,
      [id],
    );
    if (Number(n) > 0) {
      throw new BadRequestException({ message: `لا يمكن حذف «${plan.name}»: ${n} اشتراك مرتبط بها. أوقفها بدلًا من الحذف.`, code: 'PLAN_IN_USE' });
    }
    try {
      await this.repo.delete(id);
    } catch (e: any) {
      if (/ER_ROW_IS_REFERENCED/.test(String(e?.code ?? e?.driverError?.code ?? ''))) {
        throw new BadRequestException({ message: `لا يمكن حذف «${plan.name}»: عليها مدفوعات أو طلبات دفع مسجّلة. أوقفها بدلًا من الحذف.`, code: 'PLAN_IN_USE' });
      }
      throw e;
    }
    return { message: 'Plan deleted' };
  }

  /** The trial plan's monthly price, for sign-up; null when there is none. */
  async trialPrice(): Promise<string | null> {
    const [row] = await this.repo.query(
      "SELECT pp.id FROM plan_prices pp JOIN plans p ON p.id = pp.plan_id WHERE p.is_trial = 1 ORDER BY pp.interval = 'month' DESC, pp.created_at ASC LIMIT 1",
    );
    return row?.id ?? null;
  }
}
