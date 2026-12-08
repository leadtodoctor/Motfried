import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { extractPhone, latinDigits, toCanonicalPhone } from '../phone/phone';
import { decodeUploadedText, SourceEncoding } from '../text/decode-text';
import { parseCsv } from './csv';

export const MAX_UPLOAD_ROWS = 50000;
export const MAX_UPLOAD_COLUMNS = 200;
export const UNREADABLE_FILE = 'تعذر قراءة الملف - لازم يكون Excel (xlsx) أو CSV';

export interface ParsedSheet {
  headers: string[];
  rows: Record<string, string>[];
  /** The 1-based row of each entry of `rows` in the sheet as it is (blank rows count), so a row can be found again. */
  rowNumbers: number[];
  /** The 1-based row the headers are in. */
  headerRow: number;
  /** The 0-based column of each header in the sheet. */
  columnIndexes: Record<string, number>;
  /** How many columns the header row spans (the next free column is this + 1). */
  width: number;
  sourceEncoding: SourceEncoding | null;
}

const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    const o = v as any;
    if (Array.isArray(o.richText)) return o.richText.map((r: any) => r.text).join('');
    if (o.result !== undefined) return cellText(o.result);
    if (o.text !== undefined) return String(o.text);
    if (o.hyperlink) return String(o.hyperlink);
    return '';
  }
  // Excel keeps phone numbers typed as numbers: 1012345678 (leading zero lost) must not become 1.012345678e9.
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  return String(v);
};

/** Header names from the first non-empty row; blanks are skipped and repeated names get a " (2)" suffix. */
function shape(grid: string[][], encoding: SourceEncoding | null): ParsedSheet {
  const first = grid.findIndex((r) => r.some((c) => String(c).trim() !== ''));
  if (first === -1) return { headers: [], rows: [], rowNumbers: [], headerRow: 1, columnIndexes: {}, width: 0, sourceEncoding: encoding };
  const head = grid[first];
  if (head.length > MAX_UPLOAD_COLUMNS) throw new PayloadTooLargeException(`عدد الأعمدة في الملف كبير (الحد ${MAX_UPLOAD_COLUMNS})`);
  const seen = new Map<string, number>();
  const cols: { idx: number; name: string }[] = [];
  head.forEach((raw, idx) => {
    const base = String(raw ?? '').trim();
    if (!base) return;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    cols.push({ idx, name: n === 1 ? base : `${base} (${n})` });
  });
  const rows: Record<string, string>[] = [];
  const rowNumbers: number[] = [];
  for (let i = first + 1; i < grid.length; i++) {
    const rec: Record<string, string> = {};
    let any = false;
    for (const c of cols) {
      const v = String(grid[i][c.idx] ?? '').trim();
      rec[c.name] = v;
      if (v) any = true;
    }
    if (!any) continue;
    rows.push(rec);
    rowNumbers.push(i + 1);
    if (rows.length > MAX_UPLOAD_ROWS) throw new PayloadTooLargeException(`الملف كبير (الحد ${MAX_UPLOAD_ROWS} صف)`);
  }
  return {
    headers: cols.map((c) => c.name), rows, rowNumbers, headerRow: first + 1, width: head.length, sourceEncoding: encoding,
    columnIndexes: Object.fromEntries(cols.map((c) => [c.name, c.idx])),
  };
}

export const isXlsx = (buf: Buffer) => buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b;

/**
 * Reads the first sheet of an xlsx workbook or a CSV file. Old binary .xls is not supported.
 * `csvDelimiter` is for CSV whose delimiter is known (Google's export is always a comma); otherwise it is guessed.
 */
export async function parseLeadSheet(buf: Buffer, csvDelimiter?: string): Promise<ParsedSheet & { tabCount: number }> {
  try {
    if (isXlsx(buf)) {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf as any);
      const ws = wb.worksheets[0];
      if (!ws) return { headers: [], rows: [], rowNumbers: [], headerRow: 1, columnIndexes: {}, width: 0, sourceEncoding: null, tabCount: 0 };
      const grid: string[][] = [];
      ws.eachRow({ includeEmpty: false }, (row, n) => {
        const out: string[] = [];
        row.eachCell({ includeEmpty: true }, (cell, col) => { out[col - 1] = cellText(cell.value); });
        grid[n - 1] = Array.from(out, (v) => v ?? '');
      });
      return { ...shape(Array.from(grid, (r) => r ?? []), null), tabCount: wb.worksheets.length };
    }
    if (buf.length > 8 && buf[0] === 0xd0 && buf[1] === 0xcf) throw new BadRequestException(UNREADABLE_FILE);
    const { text, encoding } = decodeUploadedText(buf);
    return { ...shape(csvDelimiter ? parseCsv(text, csvDelimiter) : parseCsv(text), encoding), tabCount: 1 };
  } catch (e) {
    if (e instanceof BadRequestException || e instanceof PayloadTooLargeException) throw e;
    throw new BadRequestException(UNREADABLE_FILE);
  }
}

/** A person's name from a cell: digits and plus signs (a number typed into the name column) are dropped. */
export function cleanName(value: unknown): string {
  return latinDigits(value).replace(/[\d+]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

export const readColumn = (row: Record<string, string>, column?: string | null) => (column ? row[column] ?? '' : '');

export interface ColumnMap {
  phone: string;
  name?: string | null;
  nameBackup?: string | null;
  phoneBackup?: string | null;
  whatsapp?: string | null;
  whatsappBackup?: string | null;
}

export interface CleanLead { name: string; phone: string; whatsapp: string | null; row: number }
export interface Rejected { row: number; name: string; phone: string; reason: 'رقم غير صحيح' | 'مكرر' }

/**
 * Applies a column mapping to the parsed rows. `isKnown` tells which numbers already exist in the company.
 * A bad or missing WhatsApp number never rejects a lead; the backup phone is read only when the primary is unusable.
 */
export function cleanLeadRows(rows: Record<string, string>[], map: ColumnMap, isKnown: (key: string) => boolean, rowNumbers?: number[]) {
  const valid: CleanLead[] = [];
  const rejected: Rejected[] = [];
  let duplicateCount = 0;
  let invalidCount = 0;
  const inFile = new Set<string>();
  rows.forEach((r, i) => {
    const rowNo = rowNumbers?.[i] ?? i + 2;
    const name = cleanName(readColumn(r, map.name)) || cleanName(readColumn(r, map.nameBackup)) || 'بدون اسم';
    const rawPhone = readColumn(r, map.phone);
    const phone = extractPhone(rawPhone) ?? extractPhone(readColumn(r, map.phoneBackup));
    if (!phone) {
      invalidCount++;
      rejected.push({ row: rowNo, name, phone: String(rawPhone).slice(0, 50), reason: 'رقم غير صحيح' });
      return;
    }
    if (inFile.has(phone) || isKnown(phone)) {
      duplicateCount++;
      rejected.push({ row: rowNo, name, phone, reason: 'مكرر' });
      return;
    }
    inFile.add(phone);
    const wa = toCanonicalPhone(readColumn(r, map.whatsapp)) ?? toCanonicalPhone(readColumn(r, map.whatsappBackup));
    valid.push({ name, phone, whatsapp: wa && wa !== phone ? wa : null, row: rowNo });
  });
  return { valid, rejected, duplicateCount, invalidCount };
}
