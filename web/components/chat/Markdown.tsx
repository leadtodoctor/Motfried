import Link from 'next/link';
import { Fragment, type ReactNode } from 'react';

/**
 * The assistant's answers come as Markdown (headings, tables, lists, **bold**, `code`, links). This draws them as
 * React elements, never as HTML, so nothing a model writes can become markup or script; a link goes only to a page
 * of this site (/…) or an http(s) address, which opens in a new tab.
 */

export type Block =
  | { kind: 'h'; level: number; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'ul' | 'ol'; items: string[] }
  | { kind: 'table'; head: string[]; rows: string[][]; align: ('start' | 'center' | 'end')[] }
  | { kind: 'code'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'hr' };

const BULLET = /^\s*[-*•+]\s+(.*)$/;
const NUMBERED = /^\s*[0-9٠-٩]+[.)]\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l) || (l.includes('|') && l.trim().split('|').length > 2);
const cells = (l: string) => {
  let t = l.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|')) t = t.slice(0, -1);
  return t.split('|').map((c) => c.trim());
};

/** Splits the text into blocks. */
export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: 'p', text: para.join('\n') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) body.push(lines[i]);
      out.push({ kind: 'code', text: body.join('\n') });
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const h = HEADING.exec(line);
    if (h) { flush(); out.push({ kind: 'h', level: h[1].length, text: h[2] }); continue; }
    if (RULE.test(line)) { flush(); out.push({ kind: 'hr' }); continue; }
    if (isRow(line) && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1])) {
      flush();
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'end' : 'start') as 'start' | 'center' | 'end');
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].trim() && isRow(lines[i]); i++) rows.push(cells(lines[i]));
      i--;
      out.push({ kind: 'table', head, rows, align });
      continue;
    }
    if (BULLET.test(line) || NUMBERED.test(line)) {
      flush();
      const kind = BULLET.test(line) ? 'ul' : 'ol';
      const re = kind === 'ul' ? BULLET : NUMBERED;
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const m = re.exec(lines[i]);
        if (m) items.push(m[1]);
        else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) items[items.length - 1] += `\n${lines[i].trim()}`;
        else break;
      }
      i--;
      out.push({ kind, items });
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const body: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ''));
      i--;
      out.push({ kind: 'quote', text: body.join('\n') });
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

const safeHref = (url: string) => (/^\/(?!\/)/.test(url) ? url : /^https?:\/\//i.test(url) ? url : null);

/** **bold**, *italic*, `code`, [text](url) and line breaks inside a block. */
export function Inline({ text }: { text: string }): JSX.Element {
  const parts: ReactNode[] = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*|__[^_\n]+?__)|(\[[^\]\n]+\]\([^)\s]+\))|(\*[^*\s][^*\n]*?\*)|(\n)/g;
  let last = 0;
  let k = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const t = m[0];
    if (m[1]) parts.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else if (m[2]) parts.push(<strong key={k++}><Inline text={t.slice(2, -2)} /></strong>);
    else if (m[3]) {
      const label = t.slice(1, t.indexOf(']('));
      const href = safeHref(t.slice(t.indexOf('](') + 2, -1));
      if (!href) parts.push(label);
      else if (href.startsWith('/')) parts.push(<Link key={k++} href={href}>{label}</Link>);
      else parts.push(<a key={k++} href={href} target="_blank" rel="noopener noreferrer">{label}</a>);
    } else if (m[4]) parts.push(<em key={k++}>{t.slice(1, -1)}</em>);
    else parts.push(<br key={k++} />);
    last = m.index + t.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts.map((p, i) => <Fragment key={i}>{p}</Fragment>)}</>;
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      {parseBlocks(text).map((b, i) => {
        switch (b.kind) {
          case 'h': {
            const Tag = (b.level <= 2 ? 'h3' : b.level === 3 ? 'h4' : 'h5') as 'h3' | 'h4' | 'h5';
            return <Tag key={i}><Inline text={b.text} /></Tag>;
          }
          case 'p': return <p key={i}><Inline text={b.text} /></p>;
          case 'ul': return <ul key={i}>{b.items.map((t, j) => <li key={j}><Inline text={t} /></li>)}</ul>;
          case 'ol': return <ol key={i}>{b.items.map((t, j) => <li key={j}><Inline text={t} /></li>)}</ol>;
          case 'quote': return <blockquote key={i}><Inline text={b.text} /></blockquote>;
          case 'hr': return <hr key={i} />;
          case 'code': return <pre key={i} dir="ltr"><code>{b.text}</code></pre>;
          case 'table':
            return (
              <div key={i} className="md-table">
                <table>
                  <thead><tr>{b.head.map((c, j) => <th key={j} style={{ textAlign: b.align[j] }}><Inline text={c} /></th>)}</tr></thead>
                  <tbody>{b.rows.map((r, j) => <tr key={j}>{b.head.map((_, x) => <td key={x} style={{ textAlign: b.align[x] }}><Inline text={r[x] ?? ''} /></td>)}</tr>)}</tbody>
                </table>
              </div>
            );
        }
      })}
    </div>
  );
}
