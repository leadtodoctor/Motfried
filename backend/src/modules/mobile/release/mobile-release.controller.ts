import { Body, Controller, Get, Header, HttpCode, Logger, NotFoundException, Post, Req, Res, UseFilters } from '@nestjs/common';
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
  private readonly logger = new Logger('MobileCrash');
  private readonly crashes = new Map<string, number[]>();

  constructor(private readonly releases: AppReleaseService) {}

  /** `versionCode`, `versionName`, `url`, `notes` - the keys the app's AppUpdateInfo reads. */
  @Get('downloads/version.json')
  version(@Req() req: any) {
    return this.releases.manifest(baseUrlOf(req));
  }

  /**
   * A crash or error report from the app (MotfriedApplication.kt / crash_report.dart): written to the server log, where it
   * can be read to fix the problem. Public on purpose (a crash can happen before anyone signs in); it stores nothing,
   * takes a few kilobytes at most, and a phone may send only a few a minute.
   */
  @Post('crash-report')
  @HttpCode(204)
  crashReport(@Body() body: any, @Req() req: any) {
    const ip = String(req.ip ?? '');
    const now = Date.now();
    const recent = (this.crashes.get(ip) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= 5) return;
    this.crashes.set(ip, [...recent, now]);
    if (this.crashes.size > 1000) this.crashes.clear();
    const s = (v: unknown, n: number) => String(v ?? '').slice(0, n);
    this.logger.error(
      `[app-crash] ${s(body?.kind, 20)} | app ${s(body?.app, 40)} | ${s(body?.device, 80)} | Android ${s(body?.android, 40)} | abis ${s(body?.abis, 80)} | ${s(body?.where, 300)}\n${s(body?.trace, 30000)}`,
    );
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
