'use client';

import { useId, useRef, useState } from 'react';

const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/**
 * A drop zone in place of the browser's own "Choose file" input: drag a file onto it or click anywhere on it. The real
 * input stays in the page (visually hidden) so keyboard and screen-reader use work; once a file is picked the zone shows
 * its name and size with a button to change it, and a bar while it uploads.
 */
export function FileDrop({
  file, onFile, accept, title, hint, icon = 'cloud_upload', fileIcon = 'draft', disabled, progress,
}: {
  file: File | null;
  onFile: (f: File | null) => void;
  accept: string;
  title: string;
  hint?: string;
  icon?: string;
  fileIcon?: string;
  disabled?: boolean;
  /** 0–100 while uploading; leave undefined otherwise. */
  progress?: number;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const pick = (f?: File | null) => { if (f) onFile(f); };

  return (
    <label
      htmlFor={id}
      className={`dropzone${drag ? ' is-drag' : ''}${file ? ' has-file' : ''}${disabled ? ' is-disabled' : ''}`}
      onDragOver={(e) => { e.preventDefault(); if (!disabled) setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); if (!disabled) pick(e.dataTransfer.files?.[0]); }}
      onClick={(e) => { if (file) e.preventDefault(); }}
    >
      <input id={id} ref={input} className="dz-input" type="file" accept={accept} disabled={disabled} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      {file ? (
        <>
          <div className="dz-file">
            <span className="dz-badge"><span className="material-symbols-outlined" aria-hidden="true">{fileIcon}</span></span>
            <span className="dz-meta">
              <span className="dz-name" dir="ltr" title={file.name}>{file.name}</span>
              <span className="hint"><bdi>{size(file.size)}</bdi></span>
            </span>
            <button type="button" disabled={disabled} onClick={() => input.current?.click()}>تغيير الملف</button>
            <button type="button" className="icon-only" aria-label="إزالة الملف" disabled={disabled} onClick={() => onFile(null)}>
              <span className="material-symbols-outlined" aria-hidden="true">close</span>
            </button>
          </div>
          {progress !== undefined && (
            <div className="dz-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)} aria-label="تقدّم الرفع">
              <span style={{ transform: `scaleX(${Math.min(Math.max(progress, 0), 100) / 100})` }} />
            </div>
          )}
        </>
      ) : (
        <>
          <span className="material-symbols-outlined dz-icon" aria-hidden="true">{icon}</span>
          <span className="dz-title">{title} <u>أو اضغط للاختيار</u></span>
          {hint && <span className="hint">{hint}</span>}
        </>
      )}
    </label>
  );
}
