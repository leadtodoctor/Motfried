import { BadRequestException, Injectable } from '@nestjs/common';
import { createSign } from 'crypto';
import { parseSheetUrl } from '../../common/sheet/google-sheet';

/** Letters of a 0-based column: 0 → A, 25 → Z, 26 → AA. */
export function columnLetter(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export interface SheetCell { column: number; row: number; value: string }

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const TIMEOUT_MS = 20000;

/**
 * Writes into a company's Google Sheet as the platform's service account (the company shares its sheet with that account
 * as an editor). A class of its own so tests can stand in for Google. Only googleapis.com is ever contacted.
 * The credentials come from GOOGLE_SHEETS_SA_JSON (the service account's key file, as JSON).
 */
@Injectable()
export class SheetWriter {
  private token: { value: string; expiresAt: number } | null = null;
  private tabs = new Map<string, { spreadsheetId: string; title: string }>();

  private credentials(): { client_email: string; private_key: string } | null {
    const raw = process.env.GOOGLE_SHEETS_SA_JSON;
    if (!raw) return null;
    try {
      const j = JSON.parse(raw);
      if (!j.client_email || !j.private_key) return null;
      return { client_email: String(j.client_email), private_key: String(j.private_key).replace(/\\n/g, '\n') };
    } catch {
      return null;
    }
  }

  configured() { return this.credentials() !== null; }
  /** The address a company must share its sheet with. */
  email() { return this.credentials()?.client_email ?? null; }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60000) return this.token.value;
    const c = this.credentials();
    if (!c) throw new BadRequestException('الكتابة في الشيتات مش متفعّلة على المنصة');
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: c.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(c.private_key, 'base64url');
    const res = await this.call('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }).toString(),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) throw new BadRequestException('جوجل رفضت بيانات حساب الخدمة');
    this.token = { value: j.access_token, expiresAt: Date.now() + Number(j.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }

  private async call(url: string, init: RequestInit): Promise<Response> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      return await fetch(url, { ...init, signal: ctl.signal });
    } catch {
      throw new BadRequestException('مش قادر أوصل لجوجل - جرّب تاني');
    } finally {
      clearTimeout(timer);
    }
  }

  private async api(method: 'GET' | 'POST', url: string, body?: unknown): Promise<any> {
    const res = await this.call(url, {
      method, headers: { Authorization: `Bearer ${await this.accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) this.token = null;
    if (res.status === 403 || res.status === 404) throw new BadRequestException(`مش قادر أكتب في الشيت - شاركه مع ${this.email()} كـ Editor`);
    if (!res.ok) throw new BadRequestException(`جوجل رجّعت خطأ ${res.status}`);
    return res.json();
  }

  /** The tab a sheet link points at: its spreadsheet id and title. */
  private async tab(url: string) {
    const parsed = parseSheetUrl(url);
    if (!parsed) throw new BadRequestException('اللينك ده مش لينك Google Sheets صحيح');
    const key = `${parsed.id}#${parsed.gid ?? ''}`;
    const hit = this.tabs.get(key);
    if (hit) return hit;
    const meta = await this.api('GET', `https://sheets.googleapis.com/v4/spreadsheets/${parsed.id}?fields=sheets.properties(sheetId,title)`);
    const sheets: any[] = meta.sheets ?? [];
    const found = parsed.gid === null ? sheets[0] : sheets.find((s) => String(s.properties?.sheetId) === parsed.gid);
    if (!found) throw new BadRequestException('التاب ده مش موجود في الشيت');
    const out = { spreadsheetId: parsed.id, title: String(found.properties.title) };
    this.tabs.set(key, out);
    return out;
  }

  private a1(title: string, range: string) { return `'${title.replace(/'/g, "''")}'!${range}`; }

  /** Reads one column from `fromRow` down, as text; entry 0 is `fromRow`. */
  async readColumn(url: string, column: number, fromRow: number): Promise<string[]> {
    const t = await this.tab(url);
    const letter = columnLetter(column);
    const range = encodeURIComponent(this.a1(t.title, `${letter}${fromRow}:${letter}`));
    const j = await this.api('GET', `https://sheets.googleapis.com/v4/spreadsheets/${t.spreadsheetId}/values/${range}?majorDimension=COLUMNS&valueRenderOption=FORMATTED_VALUE`);
    return ((j.values?.[0] as unknown[]) ?? []).map((v) => String(v ?? ''));
  }

  /** Writes single cells (text, as typed). */
  async writeCells(url: string, cells: SheetCell[]): Promise<void> {
    if (!cells.length) return;
    const t = await this.tab(url);
    for (let i = 0; i < cells.length; i += 500) {
      await this.api('POST', `https://sheets.googleapis.com/v4/spreadsheets/${t.spreadsheetId}/values:batchUpdate`, {
        valueInputOption: 'RAW',
        data: cells.slice(i, i + 500).map((c) => ({ range: this.a1(t.title, `${columnLetter(c.column)}${c.row}`), values: [[c.value]] })),
      });
    }
  }
}
