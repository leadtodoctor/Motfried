import { Controller, Get, Header, Req, Res, UseFilters } from '@nestjs/common';
import { Response } from 'express';
import { AppReleaseService, baseUrlOf } from '../../../features/app-release/app-release.service';
import { MobileExceptionFilter } from '../../../common/filters/mobile-exception.filter';

/**
 * The app's update check (GET /api/mobile/downloads/version.json) and the build it points at. Unauthenticated on purpose: it has to
 * work before a rep can log in with today's build. It holds no company data - one platform-wide file.
 */
@Controller('mobile')
@UseFilters(MobileExceptionFilter)
export class MobileReleaseController {
  constructor(private readonly releases: AppReleaseService) {}

  /** `versionCode`, `versionName`, `url`, `notes` - the keys the app's AppUpdateInfo reads. */
  @Get('downloads/version.json')
  version(@Req() req: any) {
    return this.releases.manifest(baseUrlOf(req));
  }

  @Get('downloads/app-latest.apk')
  @Header('Content-Type', 'application/vnd.android.package-archive')
  apk(@Res() res: Response) {
    this.releases.manifest('x'); // 404 when nothing is published
    return res.sendFile(this.releases.apkPath());
  }
}
