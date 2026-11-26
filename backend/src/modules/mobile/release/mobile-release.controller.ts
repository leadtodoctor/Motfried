import { Controller, Get, Header, NotFoundException, Req, Res, UseFilters } from '@nestjs/common';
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
  async apk(@Res() res: Response) {
    const where = await this.releases.download();
    if (!where) throw new NotFoundException('لا توجد نسخة منشورة');
    // in the bucket: the phone follows a short-lived link straight to the file, which never loads this server
    if ('redirect' in where) return res.redirect(302, where.redirect);
    return res.sendFile(where.path);
  }
}
