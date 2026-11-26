import { Module } from '@nestjs/common';
import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';
import { TourController } from './tour.controller';
import { TourService } from './tour.service';

@Module({ controllers: [OnboardingController, TourController], providers: [OnboardingService, TourService] })
export class OnboardingModule {}
