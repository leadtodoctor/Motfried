import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CompanyCache } from '../../common/cache/company-cache.service';
import { BucketConfig, bucketConfig, headObject, presign } from '../recordings/bucket';
import { readApkVersion } from './apk-version';

/** The app's package name; a build of anything else is not published as the app. */
export const APP_PACKAGE_NAME = 'com.motfried.sales';
/** The app's id today, plus the id the earlier Lead to Doctor build shipped under (phones that have it can still update). */
export const ACCEPTED_PACKAGE_NAMES = [APP_PACKAGE_NAME, 'com.leadtodoctor.sales'];

/** The address phones download from: API_BASE_URL (the API's own public address) when the deployment names one, else the address the request came in on. */
export const baseUrlOf = (req: any): string => publicOrigin(process.env.API_BASE_URL) || `${req.protocol}://${req.get('host')}`;

/**
 * An address from the environment as a full origin: «api.example.com» (as Railway's domain variables give it) becomes
 * «https://api.example.com». Without the scheme the phone's update button opened nothing and the update never came.
 */
export function publicOrigin(raw: string | undefined): string {
  const v = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!v) return '';
  return /^https?:\/\//i.test(v) ? v : `https://${v.replace(/^\/+/, '')}`;
}

/** `mandatory`: every phone on an older build is stopped at the update dialog until it installs this one. */
export interface ReleaseManifest { versionCode: number; versionName: string; url: string; notes: string | null; mandatory: boolean }
interface Stored { versionCode: number; versionName: string; notes: string | null; mandatory?: boolean }

/** Where the build lives in the bucket. */
const APK_KEY = 'releases/app-latest.apk';
const MANIFEST_KEY = 'releases/version.json';
/** How long a download link the phone is sent to stays valid. */
const DOWNLOAD_LINK_SECONDS = 60 * 60;

/**
 * The Android app is sideloaded, so the platform itself publishes the build: the APK and its version.json, uploaded once
 * through POST /api/app-release and then served. They live in the private bucket when one is configured (the same one the
 * call recordings use: the server's disk may not be writable by the app's user), otherwise on disk (env RELEASE_DIR,
 * default ./releases). The version is read from the APK itself, never typed, so the phones are only ever told the truth.
 */
@Injectable()
export class AppReleaseService {
  constructor(@Optional() private readonly cache?: CompanyCache) {}

  private bucket(): BucketConfig | null { return bucketConfig(); }
  private dir() { return resolve(process.env.RELEASE_DIR || join(process.cwd(), 'releases')); }
  apkPath() { return join(this.dir(), 'app-latest.apk'); }
  private manifestPath() { return join(this.dir(), 'version.json'); }

  /** The published version, or null when nothing (or only half of a release) is there. */
  private async stored(): Promise<Stored | null> {
    const cfg = this.bucket();
    if (cfg) {
      const res = await fetch(presign(cfg, 'GET', MANIFEST_KEY, { expires: 60 })).catch(() => null);
      if (!res?.ok) return null;
      const m = (await res.json().catch(() => null)) as Stored | null;
      // a version file with no binary behind it is worse than none: every rep would get an update prompt and a 404
      return m && (await headObject(cfg, APK_KEY).catch(() => null)) ? m : null;
    }
    try {
      const m = JSON.parse(readFileSync(this.manifestPath(), 'utf8'));
      return existsSync(this.apkPath()) ? m : null;
    } catch {
      return null;
    }
  }

  /** The manifest the phones read, with the url answering on the host it was asked on (the app installs only from its own host). */
  async manifest(baseUrl: string): Promise<ReleaseManifest> {
    // every phone asks for the same file, and each asking was two trips to the bucket; publishing a build outdates it at once
    const m = this.cache ? await this.cache.read('platform', 'AppRelease', 'version', 60, () => this.stored()) : await this.stored();
    if (!m) throw new NotFoundException('لا توجد نسخة منشورة');
    return { versionCode: Number(m.versionCode), versionName: String(m.versionName), url: `${baseUrl}/api/mobile/downloads/app-latest.apk`, notes: m.notes ?? null, mandatory: m.mandatory === true };
  }

  async current() {
    const m = await this.stored();
    return m ? { versionCode: Number(m.versionCode), versionName: m.versionName, notes: m.notes ?? null, mandatory: m.mandatory === true } : null;
  }

  /** Where the phone gets the file: a short-lived link into the bucket, or the file on disk. Null when nothing is published. */
  async download(): Promise<{ redirect: string } | { path: string } | null> {
    if (!(await this.stored())) return null;
    const cfg = this.bucket();
    if (cfg) {
      return {
        redirect: presign(cfg, 'GET', APK_KEY, {
          expires: DOWNLOAD_LINK_SECONDS,
          query: { 'response-content-type': 'application/vnd.android.package-archive', 'response-content-disposition': 'attachment; filename="app-latest.apk"' },
        }),
      };
    }
    return { path: this.apkPath() };
  }

  private async put(cfg: BucketConfig, key: string, body: Buffer, type: string) {
    const res = await fetch(presign(cfg, 'PUT', key, { expires: 600 }), { method: 'PUT', body: new Uint8Array(body), headers: { 'Content-Type': type } }).catch(() => null);
    if (!res?.ok) throw new ServiceUnavailableException('تعذّر حفظ الملف، حاول مرة أخرى بعد قليل');
  }

  async publish(file: { buffer: Buffer } | undefined, body: { versionCode?: unknown; versionName?: unknown; notes?: unknown; force?: unknown; mandatory?: unknown }, baseUrl: string) {
    if (!file?.buffer?.length) throw new BadRequestException('لازم ترفع ملف الـAPK');
    const built = readApkVersion(file.buffer);
    if (!built) throw new BadRequestException('الملف ليس APK صالحًا: لا يحتوي على AndroidManifest برقم نسخة');
    if (built.packageName && !ACCEPTED_PACKAGE_NAMES.some((p) => built.packageName!.startsWith(p))) {
      throw new BadRequestException(`هذا الملف لتطبيق آخر (${built.packageName})`);
    }
    const versionCode = built.versionCode;
    const versionName = built.versionName || String(versionCode);
    const typedCode = String(body?.versionCode ?? '').trim();
    const typedName = String(body?.versionName ?? '').trim();
    if ((typedCode && Number(typedCode) !== versionCode) || (typedName && typedName !== versionName)) {
      throw new BadRequestException(`رقم الملف ${versionCode} واسمه ${versionName}؛ اترك الحقلين فارغين أو اكتبهما كما في الملف`);
    }
    // a build no newer than the published one is invisible to the phones and quietly makes "latest" older than they are
    const current = await this.stored();
    if (current && !['1', 'true'].includes(String(body?.force ?? '')) && Number(current.versionCode) >= versionCode) {
      throw new ConflictException(`النسخة المنشورة رقمها ${current.versionCode} (${current.versionName}) ورقم هذا الملف ${versionCode} (${versionName})؛ يجب أن يكون الرقم الجديد أكبر`);
    }
    const notes = String(body?.notes ?? '').trim().slice(0, 500) || null;
    const mandatory = ['1', 'true'].includes(String(body?.mandatory ?? ''));
    const manifest = { versionCode, versionName, notes, mandatory };
    const json = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);

    const cfg = this.bucket();
    if (cfg) {
      // the build first, then the version: a phone is never told about a version whose file is not there yet
      await this.put(cfg, APK_KEY, file.buffer, 'application/vnd.android.package-archive');
      await this.put(cfg, MANIFEST_KEY, json, 'application/json');
    } else {
      // written to temporary names and renamed into place: a phone may be downloading the previous build right now
      try {
        mkdirSync(this.dir(), { recursive: true });
        const apk = this.apkPath();
        writeFileSync(`${apk}.tmp`, file.buffer);
        renameSync(`${apk}.tmp`, apk);
      } catch (e: any) {
        if (e?.code === 'EACCES' || e?.code === 'EROFS') throw new ServiceUnavailableException('تعذّر على الخادم حفظ ملف التطبيق؛ اربط التخزين (Bucket) بالخادم');
        throw e;
      }
      await this.writeManifestLocal(json);
    }
    return { ok: true, versionCode, versionName, url: `${baseUrl}/api/mobile/downloads/app-latest.apk`, notes, mandatory };
  }

  /** Turns the forced update on or off for the build that is published now, without uploading it again. */
  async setMandatory(mandatory: boolean) {
    const m = await this.stored();
    if (!m) throw new NotFoundException('لا توجد نسخة منشورة');
    const json = Buffer.from(`${JSON.stringify({ versionCode: Number(m.versionCode), versionName: m.versionName, notes: m.notes ?? null, mandatory }, null, 2)}\n`);
    const cfg = this.bucket();
    if (cfg) await this.put(cfg, MANIFEST_KEY, json, 'application/json');
    else await this.writeManifestLocal(json);
    return { ok: true, mandatory };
  }

  private async writeManifestLocal(json: Buffer) {
    try {
      mkdirSync(this.dir(), { recursive: true });
      const man = this.manifestPath();
      writeFileSync(`${man}.tmp`, json);
      renameSync(`${man}.tmp`, man);
    } catch (e: any) {
      if (e?.code === 'EACCES' || e?.code === 'EROFS') throw new ServiceUnavailableException('تعذّر على الخادم حفظ ملف التطبيق؛ اربط التخزين (Bucket) بالخادم');
      throw e;
    }
  }
}
