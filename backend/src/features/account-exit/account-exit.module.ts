import { Module } from '@nestjs/common';
import { AccountExitController } from './account-exit.controller';
import { AccountExitService } from './account-exit.service';

@Module({ controllers: [AccountExitController], providers: [AccountExitService] })
export class AccountExitModule {}
