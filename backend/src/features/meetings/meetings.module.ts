import { Module } from '@nestjs/common';
import { MeetingsController, PlatformMeetingsController } from './meetings.controller';
import { MeetingsService } from './meetings.service';

@Module({ controllers: [MeetingsController, PlatformMeetingsController], providers: [MeetingsService] })
export class MeetingsModule {}
