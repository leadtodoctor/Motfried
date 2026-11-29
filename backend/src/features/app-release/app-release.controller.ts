import { Body, Controller, Get, HttpCode, Post, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AppReleaseService, baseUrlOf } from './app-release.service';

/** Publishing the Android build: platform admins only (it reaches every company's phones). */
@Controller('app-release')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('platform_admin')
export class AppReleaseController {
  constructor(private readonly service: AppReleaseService) {}

  @Get()
  async current() { return { current: await this.service.current() }; }

  /** An app build can be tens of megabytes, so it gets its own limit. */
  @Post() @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 150 * 1024 * 1024, files: 1 } }))
  publish(@UploadedFile() file: { buffer: Buffer } | undefined, @Body() body: Record<string, any>, @Req() req: any) {
    return this.service.publish(file, body, baseUrlOf(req));
  }

  /** Turns the forced update on or off for the build already published (no re-upload). */
  @Post('mandatory') @HttpCode(200)
  setMandatory(@Body() body: Record<string, any>) {
    const on = body?.mandatory === true || ['1', 'true'].includes(String(body?.mandatory ?? ''));
    return this.service.setMandatory(on);
  }
}
