import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from './entities/user.entity';
import { CompanyMembership } from '../company-memberships/entities/company-membership.entity';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { RbacModule } from '../rbac/rbac.module';
import { MailModule } from '../../common/mail/mail.module';
import { AppReleaseModule } from '../../features/app-release/app-release.module';
import { AppInviteService } from './app-invite.service';

@Module({
  imports: [TypeOrmModule.forFeature([User, CompanyMembership]), RbacModule, MailModule, AppReleaseModule],
  providers: [UsersService, AppInviteService],
  controllers: [UsersController],
  exports: [UsersService, AppInviteService],
})
export class UsersModule {}
