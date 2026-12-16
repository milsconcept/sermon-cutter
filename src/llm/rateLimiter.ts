import type { ProjectSettings, WordToken } from '../types/project';

export class RateLimitError extends Error {
  readonly retryAfterMs: number;
  readonly isDailyQuota: boolean;

  constructor(message: string, retryAfterMs = 15000, isDailyQuota = false) {
    super(message);
    this.name = 'RateLimitError';
    this.retryAfterMs = retryAfterMs;
    this.isDailyQuota = isDailyQuota;
  }
}

export interface TokenBucketOptions {
  rpmLimit: number;
  tpmLimit?: number;
  onStatus?: (msg: string) => void;
}

/**
 * Sliding-window RPM + TPM pacer protecting Gemini Free Tier keys from 429 bursts.
 */
export class LlmRateLimiter {
  private rpmLimit: number;
  private tpmLimit: number;
  private requestTimestamps: number[] = [];
  private tokenLog: Array<{ ts: number; tokens: number }> = [];
  private onStatus?: (msg: string) => void;

  constructor(options: TokenBucketOptions) {
    this.rpmLimit = Math.max(1, options.rpmLimit);
    this.tpmLimit = options.tpmLimit ?? 200_000;
    this.onStatus = options.onStatus;
  }

  async acquire(estimatedTokens: number, signal?: AbortSignal): Promise<void> {
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const now = Date.now();
      const windowStart = now - 61_000;
      this.requestTimestamps = this.requestTimestamps.filter((t) => t > windowStart);
      this.tokenLog = this.tokenLog.filter((e) => e.ts > windowStart);

      const usedTokens = this.tokenLog.reduce((s, e) => s + e.tokens, 0);
      const minSpacingMs = Math.ceil(60_000 / this.rpmLimit);
      const lastReq = this.requestTimestamps.at(-1) ?? 0;
      const spacingWait = lastReq > 0 ? Math.max(0, lastReq + minSpacingMs - now) : 0;

      let windowWait = 0;
      if (this.requestTimestamps.length >= this.rpmLimit) {
        windowWait = Math.max(windowWait, this.requestTimestamps[0] + 61_000 - now);
      }
      if (usedTokens + estimatedTokens > this.tpmLimit && this.tokenLog.length > 0) {
        windowWait = Math.max(windowWait, this.tokenLog[0].ts + 61_000 - now);
      }

      const waitMs = Math.max(spacingWait, windowWait);
      if (waitMs <= 15) {
        this.requestTimestamps.push(Date.now());
        this.tokenLog.push({ ts: Date.now(), tokens: estimatedTokens });
        return;
      }

      this.onStatus?.(
        `Free-tier rate guard: pacing next request in ${Math.ceil(waitMs / 1000)}s (${this.rpmLimit} RPM cap)…`,
      );
      await sleepAbortable(Math.min(waitMs, 5000), signal);
    }
  }
}

export async function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function parseGeminiRetryDelayMs(errBody: string, retryAfterHeader: string | null): number {
  if (retryAfterHeader) {
    const secs = Number(retryAfterHeader);
    if (Number.isFinite(secs) && secs > 0) return Math.ceil(secs * 1000);
  }
  const match = errBody.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (match) return Math.ceil(Number(match[1]) * 1000) + 500;
  return 20_000;
}

export function isDailyQuotaMessage(errBody: string): boolean {
  return /PerDay|daily|RPD|GenerateRequestsPerDay/i.test(errBody);
}

export interface TranscriptWindow {
  index: number;
  startSec: number;
  endSec: number;
  startWord: number;
  endWord: number;
  estimatedTokens: number;
}

/**
 * Splits clipRange words into windows (~6 min with 30s overlap in Standard mode,
 * or ~16 min with 45s overlap in Free-Tier Safe mode).
 */
export function buildTranscriptWindows(
  words: WordToken[],
  clipRange: { start: number; end: number },
  freeTierSafe: boolean,
): TranscriptWindow[] {
  const windowSec = freeTierSafe ? 960 : 360;
  const overlapSec = freeTierSafe ? 45 : 30;
  const stepSec = windowSec - overlapSec;

  const inRange = words.filter(
    (w) => w.end >= clipRange.start && w.start <= clipRange.end,
  );
  if (inRange.length === 0) return [];

  const firstTime = inRange[0].start;
  const lastTime = inRange[inRange.length - 1].end;
  const windows: TranscriptWindow[] = [];

  let cursor = firstTime;
  while (cursor <= lastTime) {
    const winEnd = Math.min(lastTime, cursor + windowSec);
    const slice = inRange.filter((w) => w.end >= cursor && w.start <= winEnd);
    if (slice.length > 0) {
      windows.push({
        index: windows.length,
        startSec: slice[0].start,
        endSec: slice[slice.length - 1].end,
        startWord: slice[0].index,
        endWord: slice[slice.length - 1].index,
        estimatedTokens: Math.ceil(slice.length * 2.2) + 450,
      });
    }
    if (winEnd >= lastTime - 1) break;
    cursor += stepSec;
  }

  return windows;
}

export interface BudgetEstimate {
  windowsCount: number;
  totalRequests: number;
  estimatedTokens: number;
  estimatedMinutes: number;
}

export function estimateLlmBudget(
  words: WordToken[],
  clipRange: { start: number; end: number },
  settings: ProjectSettings,
  passes: string[],
): BudgetEstimate {
  const windows = buildTranscriptWindows(words, clipRange, settings.geminiFreeTierSafe);
  const windowPasses = passes.filter((p) => p !== 'startEnd');
  const startEndCalls = passes.includes('startEnd') ? 1 : 0;
  const totalRequests = windows.length * windowPasses.length + startEndCalls;
  const windowTokens = windows.reduce((s, w) => s + w.estimatedTokens, 0);
  const estimatedTokens = windowTokens * windowPasses.length + startEndCalls * 2500;
  const estimatedMinutes = Number(
    (totalRequests / Math.max(1, settings.rpmLimit)).toFixed(1),
  );
  return {
    windowsCount: windows.length,
    totalRequests,
    estimatedTokens,
    estimatedMinutes,
  };
}
