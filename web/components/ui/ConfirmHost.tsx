'use client';

import { useEffect } from 'react';
import { useDialogs } from './useDialogs';

type Ask = (title: string, opts?: { sub?: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
type Show = (title: string, value: string) => Promise<void>;

let ask: Ask | null = null;
let show: Show | null = null;

/**
 * The app's own confirmation window in place of the browser's confirm(): `if (!(await askConfirm('…'))) return;` from
 * any component, with no hook to wire. Rendered once by <ConfirmHost /> in the root layout.
 */
export function askConfirm(title: string, opts: { sub?: string; confirmLabel?: string; danger?: boolean } = {}): Promise<boolean> {
  return ask ? ask(title, opts) : Promise.resolve(false);
}

/** A window that shows a value to copy by hand (a link the clipboard refused), in place of the browser's prompt(). */
export function showToCopy(title: string, value: string): Promise<void> {
  return show ? show(title, value) : Promise.resolve();
}

export function ConfirmHost() {
  const { confirmDialog, openDialog, dialog } = useDialogs();
  useEffect(() => {
    ask = (title, opts = {}) => confirmDialog(title, { confirmLabel: 'تأكيد', danger: true, ...opts });
    show = async (title, value) => {
      await openDialog({ title, sub: 'حدّد الرابط وانسخه يدويًا.', fields: [{ name: 'value', label: 'الرابط', value }], confirmLabel: 'تم', cancelLabel: 'إغلاق' });
    };
    return () => { ask = null; show = null; };
  }, [confirmDialog, openDialog]);
  return dialog;
}
