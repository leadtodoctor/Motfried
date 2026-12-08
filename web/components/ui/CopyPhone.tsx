'use client';

import { useState } from 'react';

/** Copies text to the clipboard, falling back to a hidden textarea where the Clipboard API is not allowed. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the old way */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** A phone number with a copy button beside it: one click puts the number on the clipboard. */
export function CopyPhone({ phone }: { phone: string | null | undefined }) {
  const [state, setState] = useState<'' | 'done' | 'fail'>('');
  if (!phone) return null;
  const onCopy = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const ok = await copyText(phone.trim());
    setState(ok ? 'done' : 'fail');
    setTimeout(() => setState(''), 1600);
  };
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
      <span dir="ltr" style={{ userSelect: 'all' }}>{phone}</span>
      <button
        type="button"
        onClick={onCopy}
        title="نسخ الرقم"
        aria-label={`نسخ الرقم ${phone}`}
        style={{
          border: '1px solid var(--border, #d0d5dd)',
          background: 'transparent',
          borderRadius: 6,
          padding: '1px 6px',
          fontSize: 12,
          lineHeight: 1.6,
          cursor: 'pointer',
          color: state === 'fail' ? 'var(--danger, #c0392b)' : 'inherit',
        }}
      >
        {state === 'done' ? '✓ تم النسخ' : state === 'fail' ? 'تعذّر النسخ' : '📋 نسخ'}
      </button>
    </span>
  );
}
