import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { callStructuredLlm, extractJsonPayload } from '../providers';
import { LlmRateLimiter } from '../rateLimiter';

describe('LLM JSON extraction', () => {
  const obj = { items: [{ text: 'He said "stand {firm}" today', n: 1 }] };
  const json = JSON.stringify(obj, null, 2);

  it('accepts clean JSON and fenced JSON', () => {
    expect(JSON.parse(extractJsonPayload(json))).toEqual(obj);
    expect(JSON.parse(extractJsonPayload('```json\n' + json + '\n```'))).toEqual(obj);
    expect(JSON.parse(extractJsonPayload('Here you go:\n' + json))).toEqual(obj);
  });

  it('ignores trailing junk after a complete object (the "non-whitespace after JSON" failure)', () => {
    expect(JSON.parse(extractJsonPayload(json + '\n}'))).toEqual(obj);
    expect(JSON.parse(extractJsonPayload(json + '\n' + json))).toEqual(obj);
    expect(JSON.parse(extractJsonPayload(json + '\n\nNote: I found 1 item.'))).toEqual(obj);
  });

  it('does not get confused by braces inside strings', () => {
    const tricky = '{"a":"}{]["}  trailing }';
    expect(JSON.parse(extractJsonPayload(tricky))).toEqual({ a: '}{][' });
  });

  it('parses a Gemini reply split across parts with trailing junk on the first try', async () => {
    let calls = 0;
    const origFetch = globalThis.fetch;
    const full = JSON.stringify({ items: [{ displayText: 'God is faithful' }] });
    globalThis.fetch = vi.fn(async () => {
      calls++;
      return new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: full.slice(0, 10) }, { text: full.slice(10) + '\n}' }] } },
          ],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    try {
      const res = await callStructuredLlm(
        {
          provider: 'gemini',
          apiKey: 'k',
          model: 'gemini-3.5-flash-lite',
          systemPrompt: 's',
          userPrompt: 'u',
          estimatedTokens: 10,
          limiter: new LlmRateLimiter({ rpmLimit: 600 }),
        },
        z.object({ items: z.array(z.object({ displayText: z.string() })) }),
      );
      expect(calls).toBe(1);
      expect(res.items[0].displayText).toBe('God is faithful');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
