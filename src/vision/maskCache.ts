/**
 * In-memory caches for decoded brush/SAM PNG masks and per-frame AI Auto-Human alpha mattes.
 * Keeps `renderFrame()` 100% synchronous while supporting both real-time preview and deterministic export.
 */

const brushMaskImageCache = new Map<string, HTMLImageElement>();
const brushMaskLoading = new Map<string, Promise<HTMLImageElement | null>>();

const autoHumanMaskCache = new Map<string, HTMLCanvasElement>();
const autoHumanMaskInflight = new Map<string, Promise<HTMLCanvasElement | null>>();
const autoHumanSubscribers = new Set<() => void>();

const MAX_AUTO_HUMAN_FRAMES = 3000;

export function quantizeMaskTimeMs(timeSec: number, fps = 15): number {
  return Math.max(0, Math.round(timeSec * fps));
}

export function buildAutoHumanMaskKey(
  clipId: string,
  timeBucket: number,
  threshold = 0.5,
  aspectKey = '16:9',
  variantTag = 'human',
): string {
  return `${clipId}|${timeBucket}|${threshold.toFixed(2)}|${aspectKey}|${variantTag}`;
}

export function subscribeMaskCacheReady(cb: () => void): () => void {
  autoHumanSubscribers.add(cb);
  return () => {
    autoHumanSubscribers.delete(cb);
  };
}

export function notifyMaskCacheReady(): void {
  for (const cb of autoHumanSubscribers) {
    try {
      cb();
    } catch {
      // ignore subscriber errors
    }
  }
}

/**
 * Synchronously resolves a previously loaded brush/AI-subject PNG mask image; triggers background decode on first miss.
 */
export function getOrLoadBrushMaskImage(dataUrl: string): HTMLImageElement | null {
  if (!dataUrl || typeof Image === 'undefined') return null;
  const cached = brushMaskImageCache.get(dataUrl);
  if (cached && cached.complete && cached.naturalWidth > 0) return cached;

  if (!brushMaskLoading.has(dataUrl)) {
    const p = new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        brushMaskImageCache.set(dataUrl, img);
        brushMaskLoading.delete(dataUrl);
        notifyMaskCacheReady();
        resolve(img);
      };
      img.onerror = () => {
        brushMaskLoading.delete(dataUrl);
        resolve(null);
      };
      img.src = dataUrl;
    });
    brushMaskLoading.set(dataUrl, p);
  }
  return cached ?? null;
}

export async function preloadBrushMaskImage(dataUrl: string): Promise<HTMLImageElement | null> {
  const sync = getOrLoadBrushMaskImage(dataUrl);
  if (sync) return sync;
  return brushMaskLoading.get(dataUrl) ?? null;
}

export function getCachedAutoHumanMask(key: string): HTMLCanvasElement | null {
  const hit = autoHumanMaskCache.get(key);
  if (hit) {
    // LRU touch
    autoHumanMaskCache.delete(key);
    autoHumanMaskCache.set(key, hit);
  }
  return hit ?? null;
}

/**
 * Falls back to the temporally nearest cached frame for the same clip while scrubbing fast.
 */
export function getNearestCachedAutoHumanMask(
  clipId: string,
  targetBucket: number,
  maxBucketDistance = 45,
  variantTag = 'human',
): HTMLCanvasElement | null {
  const prefix = `${clipId}|`;
  let bestDist = Infinity;
  let bestCanvas: HTMLCanvasElement | null = null;
  for (const [key, canvas] of autoHumanMaskCache.entries()) {
    if (!key.startsWith(prefix)) continue;
    const parts = key.split('|');
    const keyTag = parts[4] || 'human';
    if (keyTag !== variantTag) continue;
    const bucket = Number(parts[1]);
    if (!Number.isFinite(bucket)) continue;
    const dist = Math.abs(bucket - targetBucket);
    if (dist <= maxBucketDistance && dist < bestDist) {
      bestDist = dist;
      bestCanvas = canvas;
    }
  }
  return bestCanvas;
}

export function putCachedAutoHumanMask(key: string, canvas: HTMLCanvasElement): void {
  if (autoHumanMaskCache.has(key)) {
    autoHumanMaskCache.delete(key);
  } else if (autoHumanMaskCache.size >= MAX_AUTO_HUMAN_FRAMES) {
    const oldestKey = autoHumanMaskCache.keys().next().value;
    if (oldestKey !== undefined) {
      autoHumanMaskCache.delete(oldestKey);
    }
  }
  autoHumanMaskCache.set(key, canvas);
}

export function getAutoHumanInflight(key: string): Promise<HTMLCanvasElement | null> | undefined {
  return autoHumanMaskInflight.get(key);
}

export function setAutoHumanInflight(
  key: string,
  promise: Promise<HTMLCanvasElement | null> | null,
): void {
  if (!promise) {
    autoHumanMaskInflight.delete(key);
  } else {
    autoHumanMaskInflight.set(key, promise);
  }
}

export function clearAutoHumanMasksForClip(clipId?: string): void {
  if (!clipId) {
    autoHumanMaskCache.clear();
    return;
  }
  const prefix = `${clipId}|`;
  for (const key of Array.from(autoHumanMaskCache.keys())) {
    if (key.startsWith(prefix)) {
      autoHumanMaskCache.delete(key);
    }
  }
}
