import { Module } from '@nestjs/common';
import { AppReleaseController } from './app-release.controller';
import { AppReleaseCiController } from './app-release-ci.controller';
import { AppReleaseService } from './app-release.service';

@Module({ controllers: [AppReleaseController, AppReleaseCiController], providers: [AppReleaseService], exports: [AppReleaseService] })
export class AppReleaseModule {}
