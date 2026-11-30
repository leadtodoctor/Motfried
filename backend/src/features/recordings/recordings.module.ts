import { Module } from '@nestjs/common';
import { MobileRecordingsController, RecordingsController } from './recordings.controller';
import { RecordingsService } from './recordings.service';
import { RecordingFeedbackService } from './recording-feedback.service';
import { RecordingAlertsJob } from './recording-alerts.job';

@Module({ controllers: [MobileRecordingsController, RecordingsController], providers: [RecordingsService, RecordingFeedbackService, RecordingAlertsJob] })
export class RecordingsModule {}
