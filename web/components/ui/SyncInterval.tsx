'use client';

import { useState } from 'react';
import { SYNC_MAX, SYNC_MIN, SYNC_PRESETS, validSync } from '../../lib/sheet-sync';
import { Select } from './Select';

const CUSTOM = 'custom';

/** Picks how often a sheet is checked: a ready choice, or "مدة أخرى" for any number of minutes between 10 and 1440. */
export function SyncInterval({ value, onChange, disabled, label = 'مدة المزامنة' }: { value: number; onChange: (minutes: number) => void; disabled?: boolean; label?: string }) {
  const [custom, setCustom] = useState(!SYNC_PRESETS.some((p) => p.minutes === value));
  return (
    <span className="sync-int">
      <Select
        aria-label={label}
        value={custom ? CUSTOM : String(value)}
        disabled={disabled}
        onChange={(e) => {
          if (e.target.value === CUSTOM) { setCustom(true); return; }
          setCustom(false);
          onChange(Number(e.target.value));
        }}
      >
        {SYNC_PRESETS.map((p) => <option key={p.minutes} value={p.minutes}>{p.label}</option>)}
        <option value={CUSTOM}>مدة أخرى…</option>
      </Select>
      {custom && (
        <label className="sync-custom">
          <input type="number" inputMode="numeric" min={SYNC_MIN} max={SYNC_MAX} step={1} value={Number.isFinite(value) && value > 0 ? value : ''} disabled={disabled} aria-label="عدد الدقايق" aria-invalid={!validSync(value)} onChange={(e) => onChange(Number(e.target.value))} />
          <span className="hint">دقيقة ({SYNC_MIN}–{SYNC_MAX})</span>
        </label>
      )}
    </span>
  );
}
