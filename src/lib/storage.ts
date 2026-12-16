import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  ApiKeysState,
  InstalledBibleVersion,
  Project,
  WaveformPeaksData,
} from '../types/project';
import { withUsedCustomThemes } from './customThemes';

export interface StoredMediaRecord {
  id: string;
  blob: Blob;
  name: string;
  mimeType: string;
  createdAt: number;
}

interface StoredLlmCacheRecord {
  key: string;
  value: unknown;
  createdAt: number;
}

interface SermonCutterDB extends DBSchema {
  projects: {
    key: string;
    value: Project;
    indexes: { 'by-updated': number };
  };
  mediaBlobs: {
    key: string;
    value: StoredMediaRecord;
  };
  waveforms: {
    key: string;
    value: WaveformPeaksData;
  };
  llmCache: {
    key: string;
    value: StoredLlmCacheRecord;
  };
  settings: {
    key: string;
    value: unknown;
  };
}

const DB_NAME = 'sermoncutter-db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<SermonCutterDB> | null> | null = null;
let idbCooldownUntil = 0;
const syncedMediaIds = new Set<string>();

// Bounded in-memory blob cache so freshly imported/hydrated media never fails mid-session if IDB hits quota
const MAX_MEM_MEDIA_ENTRIES = 8;
const MAX_MEM_MEDIA_BYTES = 450 * 1024 * 1024;
const memoryMediaCache = new Map<string, StoredMediaRecord>();
const memoryProjectCache = new Map<string, Project>();

function putMemoryMediaCache(rec: StoredMediaRecord): void {
  if (!(rec.blob instanceof Blob) || rec.blob.size <= 0) return;
  if (rec.blob.size > MAX_MEM_MEDIA_BYTES) return;
  if (memoryMediaCache.has(rec.id)) {
    memoryMediaCache.delete(rec.id);
  }
  memoryMediaCache.set(rec.id, rec);

  let totalBytes = 0;
  for (const item of memoryMediaCache.values()) {
    totalBytes += item.blob.size;
  }
  while (
    memoryMediaCache.size > MAX_MEM_MEDIA_ENTRIES ||
    (totalBytes > MAX_MEM_MEDIA_BYTES && memoryMediaCache.size > 1)
  ) {
    const oldestKey = memoryMediaCache.keys().next().value;
    if (!oldestKey) break;
    const evicted = memoryMediaCache.get(oldestKey);
    memoryMediaCache.delete(oldestKey);
    if (evicted) totalBytes -= evicted.blob.size;
  }
}

async function idbOpWithTimeout<T>(
  op: () => Promise<T>,
  timeoutMs = 2800,
): Promise<T | undefined> {
  try {
    return await Promise.race([
      op(),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), timeoutMs)),
    ]);
  } catch {
    return undefined;
  }
}

function isLocalServerEnabled(): boolean {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return false;
  if (!window.location.protocol.startsWith('http')) return false;
  if ((import.meta as { env?: { VITEST?: unknown } }).env?.VITEST) return false;
  return true;
}

async function serverFetch(
  path: string,
  init?: RequestInit,
  timeoutMs = 4500,
): Promise<Response | null> {
  if (!isLocalServerEnabled()) return null;
  const ac = !init?.signal && timeoutMs > 0 ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
  try {
    return await fetch(path, {
      ...init,
      ...(ac ? { signal: ac.signal } : {}),
    });
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function tryGetDb(): Promise<IDBPDatabase<SermonCutterDB> | null> {
  if (typeof indexedDB === 'undefined') return null;
  if (Date.now() < idbCooldownUntil) return null;
  if (!dbPromise) {
    const openAttempt = Promise.resolve()
      .then(() =>
        openDB<SermonCutterDB>(DB_NAME, DB_VERSION, {
          upgrade(db) {
            if (!db.objectStoreNames.contains('projects')) {
              const store = db.createObjectStore('projects', { keyPath: 'id' });
              store.createIndex('by-updated', 'updatedAt');
            }
            if (!db.objectStoreNames.contains('mediaBlobs')) {
              db.createObjectStore('mediaBlobs', { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains('waveforms')) {
              db.createObjectStore('waveforms', { keyPath: 'projectId' });
            }
            if (!db.objectStoreNames.contains('llmCache')) {
              db.createObjectStore('llmCache', { keyPath: 'key' });
            }
            if (!db.objectStoreNames.contains('settings')) {
              db.createObjectStore('settings');
            }
          },
          blocked() {
            console.warn(
              '[SermonCutter] IndexedDB open blocked by another tab/connection; falling back if slow.',
            );
          },
        }),
      )
      .catch((err) => {
        console.warn('[SermonCutter] IndexedDB unavailable:', err);
        dbPromise = null;
        idbCooldownUntil = Date.now() + 15_000;
        return null;
      });

    // Never hang indefinitely if Chrome IndexedDB connection is wedged across tabs
    dbPromise = Promise.race([
      openAttempt,
      new Promise<null>((resolve) =>
        setTimeout(() => {
          console.warn('[SermonCutter] IndexedDB open timed out; using local-store disk fallback.');
          dbPromise = null;
          idbCooldownUntil = Date.now() + 15_000;
          resolve(null);
        }, 2500),
      ),
    ]);
  }
  return dbPromise;
}

export async function saveProject(project: Project): Promise<void> {
  // Imported themes the project uses travel with it
  const stamped = { ...withUsedCustomThemes(project), updatedAt: Date.now() };
  memoryProjectCache.set(project.id, stamped);
  try {
    const db = await tryGetDb();
    if (db) await idbOpWithTimeout(() => db.put('projects', stamped), 1800);
  } catch (err) {
    console.warn('[SermonCutter] IDB saveProject skipped:', err);
  }
  await serverFetch(`/api/local-store/projects/${encodeURIComponent(project.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(stamped),
  });
}

export async function loadProject(id: string): Promise<Project | undefined> {
  let idbProj: Project | undefined;
  try {
    const db = await tryGetDb();
    if (db) idbProj = await idbOpWithTimeout(() => db.get('projects', id), 1800);
  } catch {
    idbProj = undefined;
  }

  const res = await serverFetch(`/api/local-store/projects/${encodeURIComponent(id)}`);
  if (res?.ok) {
    try {
      const diskProj = (await res.json()) as Project;
      memoryProjectCache.set(id, diskProj);
      if (!idbProj || (diskProj.updatedAt ?? 0) > (idbProj.updatedAt ?? 0)) {
        void tryGetDb()
          .then((db) => (db ? idbOpWithTimeout(() => db.put('projects', diskProj), 1800) : undefined))
          .catch(() => undefined);
        return diskProj;
      }
    } catch {
      // Ignore malformed disk response
    }
  }
  return idbProj ?? memoryProjectCache.get(id);
}

export async function listProjects(): Promise<Project[]> {
  let idbList: Project[] = [];
  try {
    const db = await tryGetDb();
    if (db) idbList = (await idbOpWithTimeout(() => db.getAllFromIndex('projects', 'by-updated'), 1800)) ?? [];
  } catch (err) {
    console.warn('[SermonCutter] IDB listProjects skipped:', err);
    idbList = [];
  }
  const merged = new Map<string, Project>();

  for (const p of idbList) {
    merged.set(p.id, p);
  }

  const res = await serverFetch('/api/local-store/projects');
  const diskIds = new Map<string, number>();
  if (res?.ok) {
    try {
      const diskList = (await res.json()) as Project[];
      for (const dp of diskList) {
        if (!dp?.id) continue;
        diskIds.set(dp.id, dp.updatedAt ?? 0);
        const existing = merged.get(dp.id);
        if (!existing || (dp.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
          merged.set(dp.id, dp);
          try {
            const db = await tryGetDb();
            if (db) await db.put('projects', dp);
          } catch {
            // Ignore IDB quota/mirror errors
          }
        }
      }
    } catch {
      // Ignore disk parse error
    }
  }

  // Backfill any newer IDB-only projects onto disk so future port changes keep them
  for (const p of idbList) {
    const diskUpdated = diskIds.get(p.id);
    if (diskUpdated === undefined || (p.updatedAt ?? 0) > diskUpdated + 500) {
      void serverFetch(`/api/local-store/projects/${encodeURIComponent(p.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p),
      });
    }
  }

  return Array.from(merged.values()).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

export async function deleteProject(id: string): Promise<void> {
  memoryProjectCache.delete(id);
  try {
    const db = await tryGetDb();
    if (db) {
      await db.delete('projects', id);
      await db.delete('waveforms', id);
    }
  } catch {
    // Ignore IDB delete error
  }
  await serverFetch(`/api/local-store/projects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

/** Why the last disk save of each media id failed (shown to the user) */
const lastDiskSaveError = new Map<string, string>();

async function uploadMediaToServer(id: string, blob: Blob, name: string): Promise<boolean> {
  // Allow at least 2 minutes, plus a second per 4 MB so multi-GB sermon videos finish uploading
  const timeoutMs = Math.max(120_000, Math.ceil(blob.size / (4 * 1024 * 1024)) * 1000 + 60_000);
  const res = await serverFetch(
    `/api/local-store/media/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': blob.type || 'application/octet-stream',
        'X-Media-Mime': blob.type || 'application/octet-stream',
        'X-Media-Name': encodeURIComponent(name),
      },
      body: blob,
    },
    timeoutMs,
  );
  if (res?.ok) {
    syncedMediaIds.add(id);
    lastDiskSaveError.delete(id);
    return true;
  }
  if (res) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (body?.error) lastDiskSaveError.set(id, body.error);
  }
  if (isLocalServerEnabled()) {
    console.warn(
      `[SermonCutter] Could not save "${name}" (${(blob.size / 1024 / 1024).toFixed(0)} MB) to the local store` +
        (res ? ` (HTTP ${res.status})` : ' (no response)'),
    );
  }
  return false;
}

/**
 * Returns a same-origin URL that streams the media straight from the local disk store (with HTTP
 * range support), or undefined when the server doesn't have it. Used for large videos so a
 * multi-GB file is never pulled into memory just to play it.
 */
export async function getStreamableMediaUrl(id: string): Promise<string | undefined> {
  const url = `/api/local-store/media/${encodeURIComponent(id)}`;
  const head = await serverFetch(url, { method: 'HEAD' });
  if (head?.ok) {
    syncedMediaIds.add(id);
    return url;
  }
  return undefined;
}

/** Whether a media blob can be found anywhere (memory, IndexedDB or the disk store). */
export async function hasStoredMedia(id: string): Promise<boolean> {
  if (memoryMediaCache.has(id)) return true;
  if (await getStreamableMediaUrl(id)) return true;
  try {
    const db = await tryGetDb();
    if (db) {
      const key = await idbOpWithTimeout(() => db.getKey('mediaBlobs', id), 2000);
      return key !== undefined;
    }
  } catch {
    // ignore
  }
  return false;
}

type DesktopBridgeResult = { ok: true; size: number } | { ok: false; error: string };

/** Bridge the desktop (Electron) app exposes; undefined in a normal browser. */
interface SermonDesktopBridge {
  importMediaFile(file: File, id: string, name: string, mimeType: string): Promise<DesktopBridgeResult>;
  extractAudio(srcId: string, dstId: string, name: string): Promise<DesktopBridgeResult>;
}

function desktopBridge(): SermonDesktopBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { sermonDesktop?: SermonDesktopBridge }).sermonDesktop;
}

/** Above this size a copy in IndexedDB costs more than it's worth when the disk store has the file */
const LARGE_MEDIA_BYTES = 256 * 1024 * 1024;

async function putMediaInIdb(record: StoredMediaRecord): Promise<void> {
  try {
    const db = await tryGetDb();
    if (db) {
      await idbOpWithTimeout(() => db.put('mediaBlobs', record), 4000);
    }
  } catch (err) {
    console.warn('[SermonCutter] IDB saveMediaBlob skipped (fallback to local server):', err);
  }
}

export async function saveMediaBlob(
  id: string,
  blob: Blob,
  name: string,
  opts?: { onDiskSaveFailed?: (reason?: string) => void },
): Promise<string> {
  const record: StoredMediaRecord = {
    id,
    blob,
    name,
    mimeType: blob.type || 'application/octet-stream',
    createdAt: Date.now(),
  };
  putMemoryMediaCache(record);
  const large = blob.size > LARGE_MEDIA_BYTES;

  // Desktop app: copy the picked file straight from disk (no page memory, no size limit)
  const bridge = desktopBridge();
  if (bridge && typeof File !== 'undefined' && blob instanceof File) {
    try {
      const res = await bridge.importMediaFile(blob, id, name, record.mimeType);
      if (res.ok) {
        syncedMediaIds.add(id);
        lastDiskSaveError.delete(id);
        if (!large) await putMediaInIdb(record);
        return id;
      }
      lastDiskSaveError.set(id, res.error);
      console.warn(`[SermonCutter] Desktop import of "${name}" failed, uploading instead:`, res.error);
    } catch (err) {
      console.warn('[SermonCutter] Desktop import failed, uploading instead:', err);
    }
  }

  // Big files: save to disk first and only fall back to IndexedDB if that fails
  if (!large) await putMediaInIdb(record);
  const ok = await uploadMediaToServer(id, blob, name);
  if (!ok && large) await putMediaInIdb(record);
  if (!ok && isLocalServerEnabled()) opts?.onDiskSaveFailed?.(lastDiskSaveError.get(id));
  return id;
}

/** Reads the duration of a PCM WAV from its header chunks (undefined if it isn't one). */
async function wavDurationSec(blob: Blob): Promise<number | undefined> {
  const head = new DataView(await blob.slice(0, Math.min(blob.size, 64 * 1024)).arrayBuffer());
  const tag = (o: number) => String.fromCharCode(head.getUint8(o), head.getUint8(o + 1), head.getUint8(o + 2), head.getUint8(o + 3));
  if (head.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return undefined;
  let byteRate = 0;
  let off = 12;
  while (off + 8 <= head.byteLength) {
    const id = tag(off);
    const size = head.getUint32(off + 4, true);
    if (id === 'fmt ' && off + 20 <= head.byteLength) byteRate = head.getUint32(off + 16, true);
    if (id === 'data') {
      if (!byteRate) return undefined;
      return Math.max(0, blob.size - (off + 8)) / byteRate;
    }
    off += 8 + size + (size % 2);
  }
  return undefined;
}

/**
 * Desktop app only: extracts the audio of an already-stored video with ffmpeg into the media store
 * under `dstId` and returns it. Undefined when not in the desktop app or extraction failed, so the
 * caller falls back to in-page decoding.
 */
export async function extractAudioViaDesktop(
  srcId: string,
  dstId: string,
  name: string,
): Promise<{ audioBlob: Blob; duration: number } | undefined> {
  const bridge = desktopBridge();
  if (!bridge || !syncedMediaIds.has(srcId)) return undefined;
  try {
    const res = await bridge.extractAudio(srcId, dstId, name);
    if (!res.ok) {
      console.warn('[SermonCutter] ffmpeg audio extraction failed, decoding in the page instead:', res.error);
      return undefined;
    }
    syncedMediaIds.add(dstId);
    const fetched = await serverFetch(`/api/local-store/media/${encodeURIComponent(dstId)}`, undefined, 120_000);
    if (!fetched?.ok) return undefined;
    const raw = await fetched.blob();
    const audioBlob = raw.type === 'audio/wav' ? raw : new Blob([raw], { type: 'audio/wav' });
    const duration = await wavDurationSec(audioBlob);
    if (!duration) return undefined;
    return { audioBlob, duration };
  } catch (err) {
    console.warn('[SermonCutter] ffmpeg audio extraction failed:', err);
    return undefined;
  }
}

export async function loadMediaBlob(id: string): Promise<StoredMediaRecord | undefined> {
  const mem = memoryMediaCache.get(id);
  if (mem && mem.blob instanceof Blob && mem.blob.size > 0) {
    return mem;
  }

  let existing: StoredMediaRecord | undefined;
  try {
    const db = await tryGetDb();
    if (db) {
      existing = await idbOpWithTimeout(() => db.get('mediaBlobs', id), 3000);
    }
  } catch {
    existing = undefined;
  }
  if (existing && existing.blob instanceof Blob && existing.blob.size > 0) {
    putMemoryMediaCache(existing);
    // Ensure legacy IDB-only blobs get mirrored once to disk for cross-port reuse
    if (!syncedMediaIds.has(id) && isLocalServerEnabled()) {
      void (async () => {
        const head = await serverFetch(`/api/local-store/media/${encodeURIComponent(id)}`, {
          method: 'HEAD',
        });
        if (head && head.status === 404) {
          await uploadMediaToServer(id, existing!.blob, existing!.name);
        } else if (head?.ok) {
          syncedMediaIds.add(id);
        }
      })();
    }
    return existing;
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await serverFetch(
      `/api/local-store/media/${encodeURIComponent(id)}`,
      undefined,
      120_000,
    );
    if (!res?.ok) {
      if (attempt === 0 && isLocalServerEnabled()) {
        await new Promise((r) => setTimeout(r, 150));
        continue;
      }
      return undefined;
    }

    try {
      const blob = await res.blob();
      if (!(blob instanceof Blob) || blob.size <= 0) {
        return undefined;
      }
      const rawName = res.headers.get('X-Media-Name');
      let name = `${id}.bin`;
      if (rawName) {
        try {
          name = decodeURIComponent(rawName);
        } catch {
          name = rawName;
        }
      }
      const record: StoredMediaRecord = {
        id,
        blob,
        name,
        mimeType: blob.type || res.headers.get('Content-Type') || 'application/octet-stream',
        createdAt: Date.now(),
      };
      syncedMediaIds.add(id);
      putMemoryMediaCache(record);
      void tryGetDb()
        .then((db) => (db ? idbOpWithTimeout(() => db.put('mediaBlobs', record), 2500) : undefined))
        .catch(() => undefined);
      return record;
    } catch {
      if (attempt === 0) continue;
      return undefined;
    }
  }
  return undefined;
}

/**
 * Resolves a media blob across multiple candidate refs (`[audioBlobRef, blobRef]`) and falls back
 * to live in-memory `blob:` / HTTP URLs (`objectUrls[ref]`) if IndexedDB & disk store both miss.
 */
export async function resolveMediaBlobRecord(
  candidateRefs: Array<string | undefined>,
  opts?: {
    objectUrls?: Record<string, string>;
    fallbackName?: string;
    rePersist?: boolean;
    loadFn?: (id: string) => Promise<StoredMediaRecord | undefined>;
    saveFn?: (id: string, blob: Blob, name: string) => Promise<string>;
  },
): Promise<{ record: StoredMediaRecord; usedRef: string } | undefined> {
  const uniqueRefs = candidateRefs.filter(
    (r, idx, arr): r is string => Boolean(r) && arr.indexOf(r) === idx,
  );
  const loader = opts?.loadFn ?? loadMediaBlob;
  const saver = opts?.saveFn ?? saveMediaBlob;

  for (const ref of uniqueRefs) {
    const rec = await loader(ref);
    if (rec && rec.blob instanceof Blob && rec.blob.size > 0) {
      return { record: rec, usedRef: ref };
    }
  }

  if (opts?.objectUrls && typeof fetch === 'function') {
    for (const ref of uniqueRefs) {
      const url = opts.objectUrls[ref];
      if (!url) continue;
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const blob = await res.blob();
        if (!(blob instanceof Blob) || blob.size <= 0) continue;
        const rec: StoredMediaRecord = {
          id: ref,
          blob,
          name: opts.fallbackName || `${ref}.bin`,
          mimeType: blob.type || 'application/octet-stream',
          createdAt: Date.now(),
        };
        putMemoryMediaCache(rec);
        if (opts.rePersist !== false) {
          void saver(ref, blob, rec.name);
        }
        return { record: rec, usedRef: ref };
      } catch {
        // Try next candidate URL
      }
    }
  }

  return undefined;
}

export async function deleteMediaBlob(id: string): Promise<void> {
  memoryMediaCache.delete(id);
  try {
    const db = await tryGetDb();
    if (db) await idbOpWithTimeout(() => db.delete('mediaBlobs', id), 2500);
  } catch {
    // Ignore IDB error
  }
  syncedMediaIds.delete(id);
  await serverFetch(`/api/local-store/media/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function saveWaveformPeaks(peaks: WaveformPeaksData): Promise<void> {
  try {
    const db = await tryGetDb();
    if (db) await idbOpWithTimeout(() => db.put('waveforms', peaks), 1500);
  } catch {
    // Ignore IDB quota error
  }
  void serverFetch(`/api/local-store/waveforms/${encodeURIComponent(peaks.projectId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      projectId: peaks.projectId,
      peaksPerSecond: peaks.peaksPerSecond,
      duration: peaks.duration,
      min: Array.from(peaks.min),
      max: Array.from(peaks.max),
    }),
  });
}

export async function loadWaveformPeaks(
  projectId: string,
): Promise<WaveformPeaksData | undefined> {
  let idbPeaks: WaveformPeaksData | undefined;
  try {
    const db = await tryGetDb();
    if (db) idbPeaks = await idbOpWithTimeout(() => db.get('waveforms', projectId), 1500);
  } catch {
    idbPeaks = undefined;
  }
  if (idbPeaks) return idbPeaks;

  const res = await serverFetch(`/api/local-store/waveforms/${encodeURIComponent(projectId)}`);
  if (!res?.ok) return undefined;
  try {
    const raw = (await res.json()) as {
      projectId: string;
      peaksPerSecond: number;
      duration: number;
      min: number[];
      max: number[];
    };
    const hydrated: WaveformPeaksData = {
      projectId: raw.projectId,
      peaksPerSecond: raw.peaksPerSecond,
      duration: raw.duration,
      min: new Float32Array(raw.min),
      max: new Float32Array(raw.max),
    };
    void tryGetDb()
      .then((db) => (db ? idbOpWithTimeout(() => db.put('waveforms', hydrated), 1500) : undefined))
      .catch(() => undefined);
    return hydrated;
  } catch {
    return undefined;
  }
}

export async function deleteWaveformPeaks(projectId: string): Promise<void> {
  try {
    const db = await tryGetDb();
    if (db) await db.delete('waveforms', projectId);
  } catch {
    // Ignore IDB error
  }
  // Also remove the copy on disk (it used to be left behind)
  await serverFetch(`/api/local-store/waveforms/${encodeURIComponent(projectId)}`, {
    method: 'DELETE',
  });
}

export async function getCachedLlmResult<T>(cacheKey: string): Promise<T | undefined> {
  try {
    const db = await tryGetDb();
    const rec = db ? await db.get('llmCache', cacheKey) : undefined;
    return rec ? (rec.value as T) : undefined;
  } catch {
    return undefined;
  }
}

export async function setCachedLlmResult(
  cacheKey: string,
  value: unknown,
): Promise<void> {
  try {
    const db = await tryGetDb();
    if (db) {
      await db.put('llmCache', {
        key: cacheKey,
        value,
        createdAt: Date.now(),
      });
    }
  } catch {
    // Ignore IDB quota
  }
}

export async function clearLlmCache(): Promise<void> {
  try {
    const db = await tryGetDb();
    if (db) await db.clear('llmCache');
  } catch {
    // Ignore
  }
}

const API_KEYS_KEY = 'apiKeys';
const API_KEYS_LS_KEY = 'sermoncutter-api-keys-v1';
const DEEPGRAM_GLOBAL_KEY = 'deepgramEnabled';
const DEEPGRAM_GLOBAL_LS_KEY = 'sermoncutter-deepgram-enabled-v1';
const LAST_PROJECT_ID_KEY = 'lastProjectId';
const BIBLE_VERSIONS_KEY = 'installedBibles';

function readLocalJson<T>(key: string): T | undefined {
  if (typeof localStorage === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function writeLocalJson(key: string, value: unknown): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

async function readSettingFromServer<T>(key: string): Promise<T | undefined> {
  const res = await serverFetch(`/api/local-store/settings/${encodeURIComponent(key)}`);
  if (!res?.ok) return undefined;
  try {
    return (await res.json()) as T;
  } catch {
    return undefined;
  }
}

function writeSettingToServer(key: string, value: unknown): void {
  void serverFetch(`/api/local-store/settings/${encodeURIComponent(key)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
}

export async function saveApiKeys(keys: ApiKeysState): Promise<void> {
  writeLocalJson(API_KEYS_LS_KEY, keys);
  writeSettingToServer(API_KEYS_KEY, keys);
  try {
    const db = await tryGetDb();
    if (db) await db.put('settings', keys, API_KEYS_KEY);
  } catch {
    // Ignore IDB write error
  }
}

export async function loadApiKeys(): Promise<ApiKeysState> {
  const fromLs = readLocalJson<Partial<ApiKeysState>>(API_KEYS_LS_KEY);
  let fromIdb: Partial<ApiKeysState> | undefined;
  try {
    const db = await tryGetDb();
    if (db) fromIdb = (await db.get('settings', API_KEYS_KEY)) as Partial<ApiKeysState> | undefined;
  } catch {
    fromIdb = undefined;
  }
  const fromDisk = await readSettingFromServer<Partial<ApiKeysState>>(API_KEYS_KEY);

  const merged: ApiKeysState = {
    geminiKey: fromIdb?.geminiKey || fromLs?.geminiKey || fromDisk?.geminiKey || '',
    claudeKey: fromIdb?.claudeKey || fromLs?.claudeKey || fromDisk?.claudeKey || '',
    deepgramKey: fromIdb?.deepgramKey || fromLs?.deepgramKey || fromDisk?.deepgramKey || '',
  };
  if (merged.geminiKey || merged.claudeKey || merged.deepgramKey) {
    writeLocalJson(API_KEYS_LS_KEY, merged);
    if (!fromDisk?.geminiKey && !fromDisk?.claudeKey && !fromDisk?.deepgramKey) {
      writeSettingToServer(API_KEYS_KEY, merged);
    }
  }
  return merged;
}

export async function saveGlobalDeepgramEnabled(enabled: boolean): Promise<void> {
  writeLocalJson(DEEPGRAM_GLOBAL_LS_KEY, enabled);
  writeSettingToServer(DEEPGRAM_GLOBAL_KEY, enabled);
  try {
    const db = await tryGetDb();
    if (db) await db.put('settings', enabled, DEEPGRAM_GLOBAL_KEY);
  } catch {
    // Ignore
  }
}

export async function loadGlobalDeepgramEnabled(): Promise<boolean> {
  const fromLs = readLocalJson<boolean>(DEEPGRAM_GLOBAL_LS_KEY);
  let fromIdb: boolean | undefined;
  try {
    const db = await tryGetDb();
    if (db) fromIdb = (await db.get('settings', DEEPGRAM_GLOBAL_KEY)) as boolean | undefined;
  } catch {
    fromIdb = undefined;
  }
  const fromDisk = await readSettingFromServer<boolean>(DEEPGRAM_GLOBAL_KEY);
  return Boolean(fromIdb ?? fromLs ?? fromDisk ?? false);
}

export async function saveLastProjectId(id: string): Promise<void> {
  writeSettingToServer(LAST_PROJECT_ID_KEY, id);
  try {
    const db = await tryGetDb();
    if (db) await db.put('settings', id, LAST_PROJECT_ID_KEY);
  } catch {
    // Ignore
  }
}

export async function loadLastProjectId(): Promise<string | undefined> {
  try {
    const db = await tryGetDb();
    const idbVal = db ? ((await db.get('settings', LAST_PROJECT_ID_KEY)) as string | undefined) : undefined;
    if (idbVal) return idbVal;
  } catch {
    // Fall back to server disk store
  }
  return readSettingFromServer<string>(LAST_PROJECT_ID_KEY);
}

/**
 * Bibles are stored one per key (`bible-<ID>`, ~4–6 MB each) plus a small index of IDs,
 * so installing a version never rewrites the others and each stays under the server's
 * per-setting size limit. The legacy single-blob key is still read for migration.
 */
const BIBLE_INDEX_KEY = 'installedBibleIds';

function bibleKey(id: string): string {
  return `bible-${id.toUpperCase().replace(/[^A-Z0-9_-]/g, '_')}`;
}

async function readSetting<T>(key: string): Promise<T | undefined> {
  try {
    const db = await tryGetDb();
    const val = db ? ((await db.get('settings', key)) as T | undefined) : undefined;
    if (val !== undefined) return val;
  } catch {
    // Fall back to server disk store
  }
  return readSettingFromServer<T>(key);
}

async function writeSetting(key: string, value: unknown): Promise<void> {
  writeSettingToServer(key, value);
  try {
    const db = await tryGetDb();
    if (db) await db.put('settings', value, key);
  } catch {
    // Ignore
  }
}

async function deleteSetting(key: string): Promise<void> {
  void serverFetch(`/api/local-store/settings/${encodeURIComponent(key)}`, { method: 'DELETE' });
  try {
    const db = await tryGetDb();
    if (db) await db.delete('settings', key);
  } catch {
    // Ignore
  }
}

export async function loadInstalledBibles(): Promise<InstalledBibleVersion[]> {
  const ids = await readSetting<string[]>(BIBLE_INDEX_KEY);
  if (Array.isArray(ids)) {
    const loaded = await Promise.all(ids.map((id) => readSetting<InstalledBibleVersion>(bibleKey(id))));
    return loaded.filter((b): b is InstalledBibleVersion => Boolean(b?.dataset?.books));
  }
  // Migrate the legacy single-blob store.
  const legacy = await readSetting<InstalledBibleVersion[]>(BIBLE_VERSIONS_KEY);
  if (Array.isArray(legacy) && legacy.length > 0) {
    for (const b of legacy) await writeSetting(bibleKey(b.id), b);
    await writeSetting(BIBLE_INDEX_KEY, legacy.map((b) => b.id));
    await deleteSetting(BIBLE_VERSIONS_KEY);
    return legacy;
  }
  return [];
}

export async function saveBibleVersion(
  bible: InstalledBibleVersion,
  allIds: string[],
): Promise<void> {
  await writeSetting(bibleKey(bible.id), bible);
  await writeSetting(BIBLE_INDEX_KEY, allIds);
}

export async function deleteBibleVersion(id: string, remainingIds: string[]): Promise<void> {
  await writeSetting(BIBLE_INDEX_KEY, remainingIds);
  await deleteSetting(bibleKey(id));
}
