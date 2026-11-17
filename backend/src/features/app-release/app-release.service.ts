import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readApkVersion } from './apk-version';

/** The app's package name; a build of anything else is not published as the app. */
export const APP_PACKAGE_NAME = 'com.motfried.sales';
/** The app's id today, plus the id the earlier Lead to Doctor build shipped under (phones that have it can still update). */
export const ACCEPTED_PACKAGE_NAMES = [APP_PACKAGE_NAME, 'com.leadtodoctor.sales'];

/** The address phones download from: API_BASE_URL (the API's own public address) when the deployment names one, else the address the request came in on. */
export const baseUrlOf = (req: any): string =>
  String(process.env.API_BASE_URL || '').replace(/\/+$/, '') || `${req.protocol}://${req.get('host')}`;

export interface ReleaseManifest { versionCode: number; versionName: string; url: string; notes: string | null }

/**
 * The Android app is sideloaded, so the platform itself publishes the build: the APK and its version.json live on the
 * persistent disk (env RELEASE_DIR, default ./releases), uploaded once through POST /api/app-release and then simply served.
 * The version is read from the APK itself, never typed, so the phones are only ever told the truth.
 */
@Injectable()
export class AppReleaseService {
  private dir() { return resolve(process.env.RELEASE_DIR || join(process.cwd(), 'releases')); }
  apkPath() { return join(this.dir(), 'app-latest.apk'); }
  private manifestPath() { return join(this.dir(), 'version.json'); }

  private stored(): { versionCode: number; versionName: string; notes: string | null } | null {
    try { return JSON.parse(readFileSync(this.manifestPath(), 'utf8')); } catch { return null; }
  }

  /** The manifest the phones read, with the url answering on the host it was asked on (the app installs only from its own host). */
  manifest(baseUrl: string): ReleaseManifest {
    const m = this.stored();
    // a version file with no binary behind it is worse than none: every rep gets an update prompt and a 404 on accepting it
    if (!m || !existsSync(this.apkPath())) throw new NotFoundException('مفيش نسخة منشورة');
    return { versionCode: Number(m.versionCode), versionName: String(m.versionName), url: `${baseUrl}/api/mobile/downloads/app-latest.apk`, notes: m.notes ?? null };
  }

  current() {
    const m = this.stored();
    return m && existsSync(this.apkPath()) ? { versionCode: Number(m.versionCode), versionName: m.versionName, notes: m.notes ?? null } : null;
  }

  publish(file: { buffer: Buffer } | undefined, body: { versionCode?: unknown; versionName?: unknown; notes?: unknown; force?: unknown }, baseUrl: string) {
    if (!file?.buffer?.length) throw new BadRequestException('لازم ترفع ملف الـAPK');
    const built = readApkVersion(file.buffer);
    if (!built) throw new BadRequestException('الملف ده مش APK صالح - مفيش فيه AndroidManifest برقم نسخة');
    if (built.packageName && !ACCEPTED_PACKAGE_NAMES.some((p) => built.packageName!.startsWith(p))) {
      throw new BadRequestException(`الملف ده تطبيق تاني (${built.packageName}) مش التطبيق ده`);
    }
    const versionCode = built.versionCode;
    const versionName = built.versionName || String(versionCode);
    const typedCode = String(body?.versionCode ?? '').trim();
    const typedName = String(body?.versionName ?? '').trim();
    if ((typedCode && Number(typedCode) !== versionCode) || (typedName && typedName !== versionName)) {
      throw new BadRequestException(`الملف نفسه رقمه ${versionCode} واسمه ${versionName} - سيب الخانتين فاضيتين أو اكتبهم زي ما هما في الملف`);
    }
    // a build no newer than the published one is invisible to the phones and quietly makes "latest" older than they are
    const current = this.stored();
    if (current && !['1', 'true'].includes(String(body?.force ?? '')) && Number(current.versionCode) >= versionCode) {
      throw new ConflictException(`المنشور دلوقتي رقمه ${current.versionCode} (${current.versionName}) والملف ده رقمه ${versionCode} (${versionName}) - التحديث مابيوصلش لحد غير لما الرقم يكبر`);
    }
    const notes = String(body?.notes ?? '').trim().slice(0, 500) || null;
    const manifest = { versionCode, versionName, notes };
    // written to temporary names and renamed into place: a phone may be downloading the previous build right now
    mkdirSync(this.dir(), { recursive: true });
    const apk = this.apkPath(); const man = this.manifestPath();
    writeFileSync(`${apk}.tmp`, file.buffer);
    writeFileSync(`${man}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
    renameSync(`${apk}.tmp`, apk);
    renameSync(`${man}.tmp`, man);
    return { ok: true, versionCode, versionName, url: `${baseUrl}/api/mobile/downloads/app-latest.apk`, notes };
  }
}
