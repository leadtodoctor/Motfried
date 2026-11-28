import { Module } from '@nestjs/common';
import { CallLogController } from './call-log.controller';
import { CallLogService } from './call-log.service';
import { CallLogRetentionJob } from './call-log-retention.job';

@Module({ controllers: [CallLogController], providers: [CallLogService, CallLogRetentionJob] })
export class CallLogModule {}
