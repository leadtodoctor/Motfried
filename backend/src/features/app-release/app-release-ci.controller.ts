import { Body, Controller, Headers, HttpCode, Post, Req, UnauthorizedException, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { AppReleaseService, baseUrlOf } from './app-release.service';

/** Equal-length digests, so the comparison takes the same time whatever the guess. */
const sameToken = (given: string, expected: string): boolean => {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
};

/**
 * The build pipeline publishes each new APK here, right after it is built (see .github/workflows/mobile-apk.yml), so no one
 * has to upload it by hand. It is not a user login: it takes one shared secret, APP_RELEASE_TOKEN, which only the server
 * environment and the repository's build secrets hold. With no token configured the route refuses everything.
 */
@Controller('app-release/ci')
export class AppReleaseCiController {
  constructor(private readonly service: AppReleaseService) {}

  @Post() @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 150 * 1024 * 1024, files: 1 } }))
  publish(
    @UploadedFile() file: { buffer: Buffer } | undefined,
    @Body() body: Record<string, any>,
    @Req() req: any,
    @Headers('x-release-token') token?: string,
  ) {
    const expected = process.env.APP_RELEASE_TOKEN || '';
    if (!expected || !token || !sameToken(token, expected)) throw new UnauthorizedException('رمز النشر غير صحيح');
    return this.service.publish(file, body, baseUrlOf(req));
  }
}
