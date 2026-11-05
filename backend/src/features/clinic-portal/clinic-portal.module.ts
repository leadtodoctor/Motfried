import { Module } from '@nestjs/common';
import { AuthModule } from '../../modules/auth/auth.module';
import { ClinicPortalAdminController, ClinicPortalPublicController } from './clinic-portal.controller';
import { ClinicPortalService } from './clinic-portal.service';

@Module({ imports: [AuthModule], controllers: [ClinicPortalAdminController, ClinicPortalPublicController], providers: [ClinicPortalService] })
export class ClinicPortalModule {}
