/**
 * The layout every system email shares. Built to read as a normal transactional message to spam filters: a complete
 * HTML document (lang, dir, charset, title), a hidden preview line, a balanced amount of text around the one button,
 * the link written out in full under the button, and a footer that says why the person received it.
 */
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface LetterOptions {
  /** Heading inside the message, and the document title. */
  title: string;
  /** One-line summary shown by mail apps next to the subject (hidden in the body). */
  preview: string;
  /** Paragraphs, already HTML-escaped where they carry user input. */
  lines: string[];
  /** A small table of facts under the paragraphs (plain text: escaped here), as on a receipt. */
  rows?: [label: string, value: string][];
  action?: { label: string; href: string };
  code?: string;
  /** Small closing note, e.g. what to do if the person did not ask for this. */
  note?: string;
  /** Why this message was sent. */
  reason: string;
}

const BRAND = 'متفرّد';
const FONT = "Tahoma,'Segoe UI',Arial,sans-serif";

export function letter(o: LetterOptions): string {
  const p = (html: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.9;color:#1a1433">${html}</p>`;
  const rows = o.rows?.length
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:6px 0 18px;border:1px solid #ede9fe;border-radius:10px">${o.rows
        .map(([label, value], i) => {
          const cell = `padding:11px 14px;font-family:${FONT};font-size:14px;line-height:1.6;text-align:right${i ? ';border-top:1px solid #ede9fe' : ''}`;
          return `<tr><td style="${cell};color:#4b4673;white-space:nowrap">${escapeHtml(label)}</td><td style="${cell};color:#1a1433;font-weight:700">${escapeHtml(value)}</td></tr>`;
        })
        .join('')}</table>`
    : '';
  const button = o.action
    ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:22px 0"><tr><td style="border-radius:10px;background:#2d1b69"><a href="${escapeHtml(o.action.href)}" target="_blank" style="display:inline-block;padding:13px 28px;font-family:${FONT};font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px">${escapeHtml(o.action.label)}</a></td></tr></table>
<p style="margin:0 0 6px;font-size:13px;color:#4b4673">إذا لم يعمل الزر، انسخ الرابط التالي وافتحه في المتصفح:</p>
<p style="margin:0 0 14px;font-size:12px;direction:ltr;text-align:left;word-break:break-all"><a href="${escapeHtml(o.action.href)}" style="color:#5b21b6">${escapeHtml(o.action.href)}</a></p>`
    : '';
  const code = o.code
    ? `<p style="margin:20px 0;padding:14px 0;font-size:32px;letter-spacing:8px;font-weight:700;color:#2d1b69;direction:ltr;text-align:center;background:#f5f3ff;border-radius:10px">${escapeHtml(o.code)}</p>`
    : '';
  const note = o.note ? `<p style="margin:16px 0 0;font-size:13px;line-height:1.8;color:#4b4673">${o.note}</p>` : '';
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(o.title)}</title>
</head>
<body style="margin:0;padding:0;background:#f7f6fb">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(o.preview)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f7f6fb">
<tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #ede9fe;border-radius:14px">
<tr><td dir="rtl" style="padding:28px;font-family:${FONT};text-align:right">
<p style="margin:0 0 18px;font-size:18px;font-weight:700;color:#2d1b69">${BRAND}</p>
<h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#2d1b69">${escapeHtml(o.title)}</h1>
${o.lines.map(p).join('\n')}
${rows}${code}${button}${note}
<p style="margin:22px 0 0;font-size:14px;color:#1a1433">مع التحية،<br>فريق ${BRAND}</p>
</td></tr>
</table>
<p dir="rtl" style="max-width:560px;margin:14px auto 0;font-family:${FONT};font-size:12px;line-height:1.7;color:#6f6a8f;text-align:center">${escapeHtml(o.reason)}<br>هذه رسالة آلية، يُرجى عدم الرد عليها.</p>
</td></tr>
</table>
</body>
</html>`;
}
