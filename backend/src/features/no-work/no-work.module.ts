import { Module } from '@nestjs/common';
import { NoWorkBell } from './no-work-bell';
import { NoWorkController } from './no-work.controller';
import { NoWorkService } from './no-work.service';

@Module({ controllers: [NoWorkController], providers: [NoWorkBell, NoWorkService], exports: [NoWorkBell] })
export class NoWorkModule {}
