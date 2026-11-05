import { Module } from '@nestjs/common';
import { CallLogController } from './call-log.controller';
import { CallLogService } from './call-log.service';

@Module({ controllers: [CallLogController], providers: [CallLogService] })
export class CallLogModule {}
