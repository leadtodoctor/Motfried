import { Module } from '@nestjs/common';
import { ClinicRevenueController } from './clinic-revenue.controller';
import { ClinicRevenueService } from './clinic-revenue.service';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';

@Module({ controllers: [FinanceController, ClinicRevenueController], providers: [FinanceService, ClinicRevenueService], exports: [FinanceService] })
export class FinanceModule {}
