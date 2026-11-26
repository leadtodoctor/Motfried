'use client';

import { useMemo } from 'react';
import { Select } from '../ui/Select';

/** POST /api/campaigns/:id/upload: a file or sheet read once, its headers and a few sample rows. */
export interface RawSheet { rawToken: string; headers: string[]; totalRows: number; sampleRows: Record<string, unknown>[] | unknown[][]; sheetWarning: string | null }
/** POST /api/campaigns/:id/upload/:rawToken/columns: what adding the rows would do. */
export interface SheetPreview { batchToken: string; columnsUsed: Record<string, string>; totalRows: number; validCount: number; duplicateCount: number; invalidCount: number; linkedRepCount: number; noLinkedReps: boolean; warning: string | null }

export const UPLOAD_FIELDS: { key: string; label: string; required: boolean; icon: string }[] = [
  { key: 'phone', label: 'الجوال', required: true, icon: 'call' },
  { key: 'name', label: 'الاسم', required: false, icon: 'person' },
  { key: 'phoneBackup', label: 'جوال آخر', required: false, icon: 'phone_forwarded' },
  { key: 'nameBackup', label: 'اسم آخر', required: false, icon: 'badge' },
  { key: 'whatsapp', label: 'واتساب', required: false, icon: 'chat' },
];

/** The first guess for the phone and name columns, from their headers. */
export function guessUploadMap(headers: string[]): Record<string, string> {
  const guess = (re: RegExp) => headers.find((h) => re.test(h)) ?? '';
  return { phone: guess(/phone|mobile|موبايل|تليفون|هاتف|جوال|رقم/i), name: guess(/^name$|full.?name|الاسم|اسم/i) };
}

/** The first few values of one column, whatever shape the API sent the sample rows in. */
function samples(raw: RawSheet, header: string): string[] {
  const i = raw.headers.indexOf(header);
  return (raw.sampleRows as unknown[])
    .map((r) => (Array.isArray(r) ? r[i] : (r as Record<string, unknown>)?.[header]))
    .map((v) => (v === null || v === undefined ? '' : String(v).trim()))
    .filter(Boolean)
    .slice(0, 3);
}

/** The column-matching table of «رفع الشيتات»: each field, the sheet column chosen for it, and sample values. */
export function ColumnMapTable({ raw, map, onChange }: { raw: RawSheet; map: Record<string, string>; onChange: (m: Record<string, string>) => void }) {
  const used = useMemo(() => new Set(Object.values(map).filter(Boolean)), [map]);
  return (
    <div className="up-map" role="table" aria-label="ربط الأعمدة">
      <div className="up-map-row up-map-th" role="row">
        <span role="columnheader">الخانة</span><span role="columnheader">العمود في الشيت</span><span role="columnheader">أمثلة من الشيت</span>
      </div>
      {UPLOAD_FIELDS.map((f) => {
        const v = map[f.key] ?? '';
        const ex = v ? samples(raw, v) : [];
        return (
          <div key={f.key} className={`up-map-row${v ? ' set' : ''}`} role="row">
            <span className="up-map-name" role="cell">
              <span className="material-symbols-outlined" aria-hidden="true">{f.icon}</span>
              {f.label}{f.required && <b className="up-req" aria-label="مطلوب">*</b>}
            </span>
            <span role="cell">
              <Select aria-label={`عمود ${f.label}`} value={v} onChange={(e) => onChange({ ...map, [f.key]: e.target.value })} className={f.required && !v ? 'missing' : undefined}>
                <option value="">{f.required ? 'اختر العمود…' : 'غير موجود'}</option>
                {raw.headers.map((h) => <option key={h} value={h} disabled={used.has(h) && h !== v}>{h}</option>)}
              </Select>
            </span>
            <span className="up-ex" role="cell">
              {ex.length ? ex.map((x, i) => <bdi key={i} className="up-ex-val" title={x}>{x}</bdi>) : <span className="hint">—</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** The three numbers of «راجع وأكّد»: rows that will be added, duplicates, and invalid numbers. */
export function PreviewTiles({ preview }: { preview: Pick<SheetPreview, 'validCount' | 'duplicateCount' | 'invalidCount'> }) {
  return (
    <div className="tiles">
      <div className="tile"><span className="bar" style={{ background: 'var(--good)' }} /><div className="label">سيُضاف</div><div className="value">{preview.validCount}</div></div>
      <div className="tile"><span className="bar" style={{ background: 'var(--warning)' }} /><div className="label">مكرر</div><div className="value">{preview.duplicateCount}</div></div>
      <div className="tile"><span className="bar" style={{ background: 'var(--critical)' }} /><div className="label">رقم غير صحيح</div><div className="value">{preview.invalidCount}</div></div>
    </div>
  );
}

/** Only the filled columns, as the API takes them. */
export const columnsBody = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).filter(([, v]) => v)) as Record<string, string>;
