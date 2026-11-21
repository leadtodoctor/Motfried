import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import { PasswordResetService } from './password-reset.service';
import { EmailCodesService } from './email-codes.service';
import { PasswordResetToken } from './entities/password-reset-token.entity';
import { MailModule } from '../../common/mail/mail.module';
import { AuthController } from './auth.controller';
import { RegistrationService } from './registration.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { User } from '../users/entities/user.entity';
import { CompanyMembership } from '../company-memberships/entities/company-membership.entity';
import { RbacModule } from '../rbac/rbac.module';
import { CompaniesModule } from '../companies/companies.module';
import { resolveJwtSecret } from '../../common/config/jwt-secret';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, CompanyMembership, PasswordResetToken]),
    PassportModule,
    MailModule,
    RbacModule,
    CompaniesModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: resolveJwtSecret(config.get<string>('JWT_SECRET')),
        signOptions: { expiresIn: config.get<string>('JWT_EXPIRES_IN', '7d') },
      }),
    }),
  ],
  providers: [AuthService, JwtStrategy, RegistrationService, PasswordResetService, EmailCodesService],
  controllers: [AuthController],
  exports: [AuthService, JwtModule, EmailCodesService],
})
export class AuthModule {}
