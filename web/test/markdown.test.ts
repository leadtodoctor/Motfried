import { describe, expect, it } from 'vitest';
import { parseBlocks } from '../components/chat/Markdown';

describe('assistant markdown', () => {
  it('reads headings, tables and lists the way the model writes them', () => {
    const b = parseBlocks('### 📋 تقرير الشركة\n\n| الفئة | التفاصيل |\n|---|---|\n| تاريخ اليوم | 16-12-2026 |\n| **إجمالي المكالمات** | 40 |\n\n- أول\n- ثاني\n\n1. خطوة\n2. خطوة');
    expect(b.map((x) => x.kind)).toEqual(['h', 'table', 'ul', 'ol']);
    const t = b[1] as Extract<typeof b[number], { kind: 'table' }>;
    expect(t.head).toEqual(['الفئة', 'التفاصيل']);
    expect(t.rows).toEqual([['تاريخ اليوم', '16-12-2026'], ['**إجمالي المكالمات**', '40']]);
  });

  it('keeps code as text and a lone rule as a rule', () => {
    expect(parseBlocks('```\n<script>x</script>\n```\n---\nنص').map((x) => x.kind)).toEqual(['code', 'hr', 'p']);
  });
});
