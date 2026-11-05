import { Injectable } from '@nestjs/common';

const AI_TIMEOUT_MS = 25_000;
const AI_MAX_NOTES = 400;

export type AiSummary =
  | { status: 'ok'; provider: 'anthropic' | 'gemini'; summary: string }
  | { status: 'too_few' | 'no_key' | 'skipped' | 'bad_key' | 'no_credit' | 'error'; provider?: string; detail?: string; tried?: unknown[] };

/**
 * The AI summary of a doctor's notes: Anthropic first, Gemini second (env ANTHROPIC_API_KEY, GEMINI_API_KEY), and a plain
 * answer about why not otherwise. It sees the notes only - no names, no numbers. An injectable so tests stub `summarise`.
 */
@Injectable()
export class ReportAi {
  async summarise(unitName: string, period: { from: string; to: string }, notes: string[]): Promise<AiSummary> {
    if (notes.length < 3) return { status: 'too_few' };
    const anthropicKey = String(process.env.ANTHROPIC_API_KEY || '').trim();
    const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
    if (!anthropicKey && !geminiKey) return { status: 'no_key' };
    const prompt = this.prompt(unitName, period, notes.slice(0, AI_MAX_NOTES));
    const tried: any[] = [];
    for (const [name, key, fn] of [
      ['anthropic', anthropicKey, (k: string, p: string) => this.anthropic(k, p)],
      ['gemini', geminiKey, (k: string, p: string) => this.gemini(k, p)],
    ] as const) {
      if (!key) continue;
      try {
        const out = await fn(key, prompt);
        if (out.status === 'ok') return out;
        tried.push({ provider: name, ...out });
      } catch (err: any) {
        tried.push({ provider: name, status: 'error', detail: String(err?.message ?? err).slice(0, 200) });
      }
    }
    return { ...tried[0], tried };
  }

  private prompt(unitName: string, period: { from: string; to: string }, notes: string[]) {
    return (
      `دي ملاحظات كتبها موظفو مبيعات عن عملاء محتملين لـ "${unitName}" في الفترة من ${period.from} لـ ${period.to}. ` +
      `اكتب ملخص بالعربية المصرية البسيطة في 6 لـ 10 نقط قصيرة: إيه أكتر الأسباب اللي بتخلي العملاء ما يحجزوش أو ما يكملوش، ` +
      `إيه اللي بيسأل عليه العملاء أكتر، وإيه النصايح العملية. من غير أسماء ولا أرقام. الملاحظات:\n\n` +
      notes.map((n, i) => `${i + 1}. ${n}`).join('\n')
    );
  }

  private async withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), AI_TIMEOUT_MS);
    try { return await fn(ctl.signal); } finally { clearTimeout(t); }
  }

  private anthropic(key: string, prompt: string): Promise<AiSummary> {
    return this.withTimeout(async (signal) => {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal,
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: 900, messages: [{ role: 'user', content: prompt }] }),
      });
      const j: any = await r.json().catch(() => ({}));
      if (r.status === 401) return { status: 'bad_key' } as AiSummary;
      if (r.status === 400 && /credit/i.test(String(j.error?.message || ''))) return { status: 'no_credit' } as AiSummary;
      if (!r.ok) return { status: 'error', detail: String(j.error?.message || r.status).slice(0, 200) } as AiSummary;
      const text = (j.content || []).map((c: any) => c.text || '').join('\n').trim();
      return text ? { status: 'ok', provider: 'anthropic', summary: text } : { status: 'error', detail: 'empty' };
    });
  }

  private gemini(key: string, prompt: string): Promise<AiSummary> {
    return this.withTimeout(async (signal) => {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST', signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      });
      const j: any = await r.json().catch(() => ({}));
      if (r.status === 400 || r.status === 403) return { status: 'bad_key', detail: String(j.error?.message || '').slice(0, 200) } as AiSummary;
      if (r.status === 429) return { status: 'no_credit', detail: 'quota' } as AiSummary;
      if (!r.ok) return { status: 'error', detail: String(j.error?.message || r.status).slice(0, 200) } as AiSummary;
      const text = (((j.candidates || [])[0] || {}).content?.parts || []).map((p: any) => p.text || '').join('\n').trim();
      return text ? { status: 'ok', provider: 'gemini', summary: text } : { status: 'error', detail: 'empty' };
    });
  }
}
