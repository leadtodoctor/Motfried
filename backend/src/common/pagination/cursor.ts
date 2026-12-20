/**
 * Keyset ("cursor") pages for the app's long lists: a page is asked for with the cursor the previous page returned, and
 * the next rows come from strictly after it in the list's order (time, then id). No OFFSET and no count of everything:
 * each page costs the same however far the rep scrolls, and a row added meanwhile never shifts or repeats a page.
 *
 * The cursor is opaque to the app: the last row's time (ms) and id, base64url.
 */
export interface Cursor {
  at: number;
  id: number;
}

export function encodeCursor(at: Date | string | number | null | undefined, id: number | string): string {
  const ms = at instanceof Date ? at.getTime() : typeof at === 'number' ? at : at ? new Date(at).getTime() : 0;
  return Buffer.from(`${Number.isFinite(ms) ? ms : 0}_${Number(id)}`, 'utf8').toString('base64url');
}

/** Null for a missing or malformed cursor: the first page. */
export function decodeCursor(raw: unknown): Cursor | null {
  if (typeof raw !== 'string' || !raw || raw.length > 64) return null;
  try {
    const [at, id] = Buffer.from(raw, 'base64url').toString('utf8').split('_').map(Number);
    if (!Number.isFinite(at) || !Number.isFinite(id) || at < 0 || id < 0) return null;
    return { at, id };
  } catch {
    return null;
  }
}
