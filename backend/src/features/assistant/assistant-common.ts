import { BadRequestException, HttpException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import type { TenantPrincipal } from '../../common/tenant/tenant-scope';
import type { Terms } from '../../modules/companies/industry/industries';

/**
 * Everything a tool knows about who is asking. It is built by the server from the signed-in principal (the JWT, resolved
 * against the database on every request); no tool takes a company, a user or a permission from the model's arguments.
 */
export interface ToolCtx {
  user: TenantPrincipal;
  companyId: string;
  terms: Terms;
  /** Called by a proposing tool: stores the action for the member to confirm and returns its id. */
  propose: (kind: string, payload: unknown, summary: ActionSummary) => Promise<number>;
  /** Offers a file with the answer (a download button under it); the file is made on download. */
  offer?: (spec: { id: string; kind: string; args: Record<string, unknown>; name: string }) => void;
}

export interface ActionSummary { title: string; rows: { label: string; value: string }[]; warnings: string[] }
export type Args = Record<string, unknown>;

export interface Tool {
  name: string;
  /** Every permission listed is needed for the tool to be offered and run. */
  needs: string[];
  /** A tool that prepares a change (offered only to members who may change things, never in the read-only company view). */
  write?: boolean;
  description: (t: Terms) => string;
  parameters: Record<string, unknown>;
  run: (ctx: ToolCtx, args: Args) => Promise<unknown>;
}

/** What a confirmed action did: lines for the conversation, a page to open, and lines only the card shows (a password). */
export interface Outcome { lines: string[]; link?: string; secret?: string[] }

/**
 * A change the assistant prepares and the member confirms. `prepare` checks every detail against the company and
 * builds the card; `execute` runs after «تأكيد», with the principal of that request, through the dashboard's services.
 */
export interface Task {
  name: string;
  kind: string;
  needs: string[];
  description: (t: Terms) => string;
  parameters: Record<string, unknown>;
  prepare: (ctx: ToolCtx, args: Args) => Promise<{ payload: unknown; summary: ActionSummary } | Refusal>;
  execute: (user: TenantPrincipal, terms: Terms, payload: any, env?: { baseUrl: string }) => Promise<Outcome>;
}

export interface Refusal { ok: false; message: string; [k: string]: unknown }
export const isRefusal = (x: unknown): x is Refusal => !!x && typeof x === 'object' && (x as any).ok === false;

export const MAX_LIST = 40;
export const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const posInt = (v: unknown): number | null => (Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) < 2 ** 31 && v !== '' && v !== null && typeof v !== 'boolean' ? Number(v) : null);
export const str = (v: unknown, max = 255): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
export const ids = (v: unknown): number[] => (Array.isArray(v) ? [...new Set(v.map(posInt).filter((x): x is number => x !== null))].slice(0, 200) : []);
export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const uuids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter(isUuid))].slice(0, 200) : []);
export const marks = (a: unknown[]) => a.map(() => '?').join(',');
export const al = (w: string) => (w.startsWith('ال') || /\s/.test(w) ? w : `ال${w}`);
/** A refusal the model reads and explains: missing details, a wrong id, a plan limit. */
export const fail = (message: string, extra: Record<string, unknown> = {}): Refusal => ({ ok: false, message, ...extra });

export const errText = (e: unknown) => {
  if (e instanceof HttpException) {
    const r: any = e.getResponse();
    const m = typeof r === 'string' ? r : Array.isArray(r?.message) ? r.message.join('، ') : r?.message;
    return String(m ?? e.message);
  }
  return 'تعذّر تنفيذ الطلب';
};

/** A phone number as the model sees it: enough to tell two people apart, never the whole number. */
export const maskPhone = (v: unknown) => {
  const s = String(v ?? '').replace(/\s+/g, '');
  return s.length > 6 ? `${s.slice(0, 3)}****${s.slice(-3)}` : s ? '****' : null;
};

const messagesOf = (errors: ValidationError[]): string[] =>
  errors.flatMap((e) => [...Object.values(e.constraints ?? {}), ...messagesOf(e.children ?? [])]);

/**
 * The same checks the page's request goes through (the DTO the controller validates), for a payload the assistant
 * builds before it calls a service directly.
 */
export async function checkDto<T extends object>(cls: new () => T, plain: object): Promise<T> {
  const inst = plainToInstance(cls, plain);
  const errors = await validate(inst, { whitelist: true, forbidNonWhitelisted: true });
  if (errors.length) throw new BadRequestException(messagesOf(errors).join('، ') || 'بيانات غير صحيحة');
  return inst;
}

/** Wall time in Cairo 'YYYY-MM-DDTHH:MM' from what the model wrote ('2026-12-20 14:30', '2026-12-20T14:30'). */
export const wallTime = (v: unknown): string | null => {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}):(\d{2})/.exec(String(v ?? '').trim());
  return m ? `${m[1]}T${m[2].padStart(2, '0')}:${m[3]}` : null;
};
