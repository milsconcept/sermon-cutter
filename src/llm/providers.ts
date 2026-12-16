import type { z } from 'zod';
import {
  isDailyQuotaMessage,
  type LlmRateLimiter,
  parseGeminiRetryDelayMs,
  RateLimitError,
  sleepAbortable,
} from './rateLimiter';

export interface LlmCallParams {
  provider: 'gemini' | 'claude';
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  estimatedTokens: number;
  limiter: LlmRateLimiter;
  signal?: AbortSignal;
  onStatus?: (msg: string) => void;
}

/**
 * Returns the first complete top-level JSON object/array in `text` (string- and escape-aware),
 * or null when none closes.
 */
function firstBalancedJson(text: string): string | null {
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']');
    else if (ch === '}' || ch === ']') {
      if (stack.pop() !== ch) return null;
      if (stack.length === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * Pulls the JSON payload out of a model reply. Tolerates markdown fences, leading prose and,
 * importantly, trailing junk after a complete object (e.g. a stray `}` or a second repeated object),
 * which otherwise fails with "Unexpected non-whitespace character after JSON".
 */
export function extractJsonPayload(raw: string): string {
  let text = raw.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced && fenced[1].trim().length > 0) text = fenced[1].trim();

  try {
    JSON.parse(text);
    return text;
  } catch {
    // fall through to structural extraction
  }

  const balanced = firstBalancedJson(text);
  if (balanced) return balanced;

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return text.slice(firstBrace, lastBrace + 1);
  }
  return text;
}

async function rawProviderFetch(
  params: LlmCallParams,
  extraCorrection?: string,
): Promise<string> {
  const promptText = extraCorrection
    ? `${params.userPrompt}\n\nIMPORTANT CORRECTION FROM PREVIOUS ATTEMPT:\n${extraCorrection}\nReturn valid JSON only.`
    : params.userPrompt;

  await params.limiter.acquire(params.estimatedTokens, params.signal);

  if (params.provider === 'gemini') {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      params.model,
    )}:generateContent?key=${encodeURIComponent(params.apiKey.trim())}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      signal: params.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: params.systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.15,
        },
      }),
    });

    if (res.status === 429 || res.status === 503) {
      const bodyText = await res.text();
      const delayMs = parseGeminiRetryDelayMs(
        bodyText,
        res.headers.get('Retry-After'),
      );
      const isDaily = isDailyQuotaMessage(bodyText);
      throw new RateLimitError(
        isDaily
          ? 'Gemini daily free-tier RPD quota reached. Completed windows are saved—switch to gemini-3.5-flash-lite or resume later.'
          : `Gemini rate limit (429): pausing ${Math.ceil(delayMs / 1000)}s before retry.`,
        delayMs,
        isDaily,
      );
    }

    if (!res.ok) {
      const bodyText = await res.text();
      throw new Error(`Gemini API ${res.status}: ${bodyText.slice(0, 260)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    // Long replies can arrive split across several parts; join them all
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .map((p) => p.text ?? '')
      .join('');
    if (!text) throw new Error('Empty response from Gemini API');
    return text;
  }

  // Anthropic Claude browser-direct fetch
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: params.signal,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': params.apiKey.trim(),
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: params.model,
      max_tokens: 4096,
      temperature: 0.15,
      system: params.systemPrompt,
      messages: [{ role: 'user', content: promptText }],
    }),
  });

  if (res.status === 429 || res.status === 529) {
    const retryAfter = Number(res.headers.get('retry-after') || 20) * 1000;
    throw new RateLimitError(
      `Claude rate limit (${res.status}): waiting ${Math.ceil(retryAfter / 1000)}s…`,
      retryAfter,
      false,
    );
  }

  if (!res.ok) {
    const bodyText = await res.text();
    throw new Error(`Claude API ${res.status}: ${bodyText.slice(0, 260)}`);
  }

  const data = (await res.json()) as {
    content?: Array<{ type: string; text?: string }>;
  };
  const text = data.content?.find((c) => c.type === 'text')?.text;
  if (!text) throw new Error('Empty response from Claude API');
  return text;
}

/**
 * Calls the configured LLM provider with automatic 429 backoff and strict Zod validation + JSON repair retries.
 */
export async function callStructuredLlm<T>(
  params: LlmCallParams,
  schema: z.ZodType<T>,
  maxSchemaRetries = 2,
): Promise<T> {
  let correction: string | undefined;

  for (let attempt = 0; attempt <= maxSchemaRetries; attempt++) {
    let rawText = '';
    for (let rateAttempt = 0; rateAttempt <= 3; rateAttempt++) {
      try {
        rawText = await rawProviderFetch(params, correction);
        break;
      } catch (err) {
        if (err instanceof RateLimitError) {
          if (err.isDailyQuota || rateAttempt === 3) throw err;
          params.onStatus?.(err.message);
          await sleepAbortable(err.retryAfterMs, params.signal);
          continue;
        }
        throw err;
      }
    }

    try {
      const parsedJson = JSON.parse(extractJsonPayload(rawText));
      const validated = schema.safeParse(parsedJson);
      if (validated.success) {
        return validated.data;
      }
      correction = `JSON failed schema validation: ${validated.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`;
    } catch (jsonErr) {
      correction = `Invalid JSON syntax (${(jsonErr as Error).message}).`;
    }
  }

  throw new Error(`Model failed to return valid schema-compliant JSON after retries: ${correction}`);
}
