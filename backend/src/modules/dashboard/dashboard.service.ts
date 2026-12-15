import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { cairoDay, cairoDayRange } from '../../common/clock/cairo-clock';
import { Company } from '../companies/entities/company.entity';
import { User } from '../users/entities/user.entity';
import { Lead } from '../leads/entities/lead.entity';
import { LeadContact } from '../lead-contacts/entities/lead-contact.entity';
import { Call } from '../calls/entities/call.entity';
import { Subscription } from '../subscriptions/entities/subscription.entity';
import { Payment, PaymentStatus } from '../payments/entities/payment.entity';
import { PlanSales } from '../plan-sales/entities/plan-sales.entity';

@Injectable()
export class DashboardService {
  constructor(
    @InjectRepository(Company) private companyRepo: Repository<Company>,
    @InjectRepository(User) private userRepo: Repository<User>,
    @InjectRepository(Lead) private leadRepo: Repository<Lead>,
    @InjectRepository(LeadContact) private contactRepo: Repository<LeadContact>,
    @InjectRepository(Call) private callRepo: Repository<Call>,
    @InjectRepository(Subscription) private subRepo: Repository<Subscription>,
    @InjectRepository(Payment) private payRepo: Repository<Payment>,
    @InjectRepository(PlanSales) private planSalesRepo: Repository<PlanSales>,
    private readonly ds: DataSource,
  ) {}

  async getAdminStats() {
    const totalCompanies = await this.companyRepo.count();
    const totalUsers = await this.userRepo.count();
    const totalSubscriptions = await this.subRepo.count();
    const activeSubscriptions = await this.subRepo.count({ where: { status: 'active' as any } });

    const payments = await this.payRepo.find({ where: { status: PaymentStatus.SUCCEEDED } });
    const totalRevenue = payments.reduce((acc, p) => acc + Number(p.amount || 0), 0);

    return {
      totalCompanies,
      totalUsers,
      totalSubscriptions,
      activeSubscriptions,
      totalRevenue,
    };
  }

  /**
   * The overview's numbers, read from the live tables (leads, lead_phones, the phones' call log): every lead the company
   * has, the ones that came in today (Cairo day), the numbers on record, and the outgoing calls with how many connected.
   */
  async getCompanyStats(companyId: string) {
    const today = cairoDayRange(cairoDay());
    const one = async (sql: string, params: unknown[]) => Number((await this.ds.query(sql, params))[0]?.n ?? 0);
    const [totalLeads, newLeadsToday, totalContacts, totalCalls, answeredCalls, callsToday, answeredToday, totalTasks] = await Promise.all([
      one('SELECT COUNT(*) AS n FROM leads WHERE company_id = ?', [companyId]),
      one('SELECT COUNT(*) AS n FROM leads WHERE company_id = ? AND created_at >= ? AND created_at < ?', [companyId, today.start, today.end]),
      one('SELECT COUNT(*) AS n FROM lead_phones WHERE company_id = ?', [companyId]),
      one("SELECT COUNT(*) AS n FROM call_log_entries WHERE company_id = ? AND lead_id IS NOT NULL AND direction = 'outbound'", [companyId]),
      one("SELECT COUNT(*) AS n FROM call_log_entries WHERE company_id = ? AND lead_id IS NOT NULL AND direction = 'outbound' AND duration_seconds > 0", [companyId]),
      one("SELECT COUNT(*) AS n FROM call_log_entries WHERE company_id = ? AND lead_id IS NOT NULL AND direction = 'outbound' AND occurred_at >= ? AND occurred_at < ?", [companyId, today.start.getTime(), today.end.getTime()]),
      one("SELECT COUNT(*) AS n FROM call_log_entries WHERE company_id = ? AND lead_id IS NOT NULL AND direction = 'outbound' AND duration_seconds > 0 AND occurred_at >= ? AND occurred_at < ?", [companyId, today.start.getTime(), today.end.getTime()]),
      this.planSalesRepo.count({ where: { company_id: companyId } }),
    ]);
    return { totalLeads, newLeadsToday, totalContacts, totalCalls, answeredCalls, callsToday, answeredToday, totalTasks };
  }

  /** A Call Center member's own outgoing calls, from their phone's call log. */
  async getCallCenterStats(companyId: string, userId: string) {
    const [row] = await this.ds.query(
      "SELECT COUNT(*) AS total, SUM(duration_seconds > 0) AS answered FROM call_log_entries WHERE company_id = ? AND lead_id IS NOT NULL AND user_id = ? AND direction = 'outbound'",
      [companyId, userId],
    );
    return { totalCalls: Number(row?.total ?? 0), answeredCalls: Number(row?.answered ?? 0) };
  }
}
