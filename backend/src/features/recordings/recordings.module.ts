import { Module } from '@nestjs/common';
import { MobileRecordingsController, RecordingsController } from './recordings.controller';
import { RecordingsService } from './recordings.service';

@Module({ controllers: [MobileRecordingsController, RecordingsController], providers: [RecordingsService] })
export class RecordingsModule {}
