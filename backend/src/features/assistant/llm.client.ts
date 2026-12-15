import { Injectable, Logger } from '@nestjs/common';

/** One message of an OpenAI-style chat (the format OpenRouter and NVIDIA build both take). */
export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: LlmToolCall[];
  tool_call_id?: string;
}
export interface LlmToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export interface LlmTool { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }
export interface LlmReply { message: LlmMessage; tokens: number; provider: string; model: string }

interface Provider { name: string; baseUrl: string; key: string; models: string[]; headers: Record<string, string> }

const list = (v: string | undefined, fallback: string[]) => {
  const out = (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return out.length ? out : fallback;
};

/** How long one model may take to answer before the next one is tried (strong models think longer). */
const TIMEOUT_MS = { fast: Number(process.env.ASSISTANT_CALL_TIMEOUT_MS) || 30_000, strong: Number(process.env.ASSISTANT_STRONG_TIMEOUT_MS) || 90_000 };
/** The longest answer one call may write (a strong model's reasoning counts too). */
const MAX_OUTPUT_TOKENS = { fast: Number(process.env.ASSISTANT_MAX_OUTPUT_TOKENS) || 1200, strong: Number(process.env.ASSISTANT_STRONG_MAX_OUTPUT_TOKENS) || 4000 };

/** Which models answer: quick ones for conversation and reports, strong ones for carrying out a task. */
export type LlmTier = 'fast' | 'strong';

/**
 * The models behind «المساعد الذكي»: OpenAI-compatible chat completions from OpenRouter and NVIDIA build. There are two
 * tiers. «fast» answers questions and reports quickly; «strong» takes over when the member asks for a task (gathering
 * its details and preparing it). Each tier has its own order of providers and its own models per provider. A provider
 * without a key is skipped; a model that fails (busy, out of free quota, timed out, no tool support, a broken answer)
 * hands the turn to the next one, and when every strong model fails the fast ones are tried last, so a free model going
 * away never stops the assistant.
 *
 * Environment (every list comma-separated, every default replaceable without a code change):
 *   OPENROUTER_API_KEY, NVIDIA_API_KEY
 *   fast:   ASSISTANT_PROVIDERS (openrouter,nvidia), ASSISTANT_OPENROUTER_MODELS (openrouter/free),
 *           ASSISTANT_NVIDIA_MODELS (meta/llama-3.3-70b-instruct)
 *   strong: ASSISTANT_STRONG_PROVIDERS (nvidia,openrouter), ASSISTANT_OPENROUTER_STRONG_MODELS (openrouter/free),
 *           ASSISTANT_NVIDIA_STRONG_MODELS (nvidia/nemotron-3-super-120b-a12b)
 */
@Injectable()
export class LlmClient {
  private readonly log = new Logger('Assistant');

  private providers(tier: LlmTier): Provider[] {
    const strong = tier === 'strong';
    const all: Record<string, Provider> = {
      openrouter: {
        name: 'openrouter', baseUrl: (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, ''),
        key: process.env.OPENROUTER_API_KEY ?? '',
        models: strong ? list(process.env.ASSISTANT_OPENROUTER_STRONG_MODELS, ['openrouter/free']) : list(process.env.ASSISTANT_OPENROUTER_MODELS, ['openrouter/free']),
        headers: { 'X-Title': 'Motafared CRM', ...(process.env.PUBLIC_BASE_URL ? { 'HTTP-Referer': process.env.PUBLIC_BASE_URL } : {}) },
      },
      nvidia: {
        name: 'nvidia', baseUrl: (process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1').replace(/\/+$/, ''),
        key: process.env.NVIDIA_API_KEY ?? '',
        models: strong ? list(process.env.ASSISTANT_NVIDIA_STRONG_MODELS, ['nvidia/nemotron-3-super-120b-a12b']) : list(process.env.ASSISTANT_NVIDIA_MODELS, ['meta/llama-3.3-70b-instruct']),
        headers: {},
      },
    };
    const order = strong ? list(process.env.ASSISTANT_STRONG_PROVIDERS, ['nvidia', 'openrouter']) : list(process.env.ASSISTANT_PROVIDERS, ['openrouter', 'nvidia']);
    return order.map((n) => all[n]).filter((p): p is Provider => !!p && !!p.key);
  }

  /** True when at least one provider has a key. */
  get enabled() {
    return this.providers('fast').length > 0;
  }

  async chat(messages: LlmMessage[], tools: LlmTool[], tier: LlmTier = 'fast'): Promise<LlmReply & { tier: LlmTier }> {
    const failures: string[] = [];
    const tried = new Set<string>();
    const rounds: LlmTier[] = tier === 'strong' ? ['strong', 'fast'] : ['fast'];
    for (const t of rounds) {
      for (const p of this.providers(t)) {
        for (const model of p.models) {
          const key = `${p.name}/${model}`;
          if (tried.has(key)) continue;
          tried.add(key);
          try {
            return { ...(await this.once(p, model, messages, tools, t)), tier: t };
          } catch (e: any) {
            failures.push(`${key}: ${e?.message ?? e}`);
          }
        }
      }
    }
    this.log.warn(`no model answered: ${failures.join(' | ')}`);
    throw new Error('NO_MODEL');
  }

  private async once(p: Provider, model: string, messages: LlmMessage[], tools: LlmTool[], tier: LlmTier): Promise<LlmReply> {
    const res = await fetch(`${p.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key}`, ...p.headers },
      body: JSON.stringify({ model, messages, ...(tools.length ? { tools, tool_choice: 'auto' } : {}), temperature: 0.2, max_tokens: MAX_OUTPUT_TOKENS[tier] }),
      signal: AbortSignal.timeout(TIMEOUT_MS[tier]),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status} ${text.slice(0, 200)}`);
    let body: any;
    try { body = JSON.parse(text); } catch { throw new Error('not JSON'); }
    if (body?.error) throw new Error(String(body.error?.message ?? 'error').slice(0, 200));
    const m = body?.choices?.[0]?.message;
    if (!m) throw new Error('no choice');
    const calls: LlmToolCall[] = Array.isArray(m.tool_calls)
      ? m.tool_calls
          .filter((c: any) => c?.function?.name)
          .map((c: any, i: number) => ({ id: String(c.id || `call_${i}`), type: 'function', function: { name: String(c.function.name), arguments: typeof c.function.arguments === 'string' ? c.function.arguments : JSON.stringify(c.function.arguments ?? {}) } }))
      : [];
    const content = typeof m.content === 'string' ? m.content : null;
    if (!calls.length && !content?.trim()) throw new Error('empty answer');
    const used = Number(body?.usage?.total_tokens);
    const tokens = Number.isFinite(used) && used > 0 ? used : Math.ceil((JSON.stringify(messages).length + (content?.length ?? 0)) / 3);
    return { message: { role: 'assistant', content, ...(calls.length ? { tool_calls: calls } : {}) }, tokens, provider: p.name, model: String(body?.model ?? model) };
  }
}
