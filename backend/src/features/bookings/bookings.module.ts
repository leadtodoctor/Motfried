import { Module } from '@nestjs/common';
import { BookingsController } from './bookings.controller';
import { LegacyVisitTimesJob } from './legacy-visit-times.job';
import { BookingsService } from './bookings.service';

@Module({
  controllers: [BookingsController],
  providers: [BookingsService, LegacyVisitTimesJob],
})
export class BookingsModule {}
