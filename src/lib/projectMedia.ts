import type { Project } from '../types/project';

/** Stored files a project points at: media copies (by blob ref) and cached waveforms (by id). */
export interface ProjectMediaRefs {
  blobRefs: Set<string>;
  waveformIds: Set<string>;
}

const BLOB_REF_KEY = /blobref$/i;

/**
 * Collects every stored file a project uses: any `…BlobRef` / `blobRef` value anywhere in it
 * (sermon audio, speaker video, library items, B-roll shots, speaker photos, subprojects…) and
 * the waveform cache of each library item.
 */
export function collectProjectMediaRefs(project: Project): ProjectMediaRefs {
  const blobRefs = new Set<string>();
  const waveformIds = new Set<string>();
  const seen = new WeakSet<object>();

  const walk = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const v of value) walk(v);
      return;
    }
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (BLOB_REF_KEY.test(key)) {
        if (typeof v === 'string' && v.trim()) blobRefs.add(v);
      } else {
        walk(v);
      }
    }
  };
  walk(project);

  for (const item of project.mediaLibrary ?? []) {
    if (item?.id) waveformIds.add(`media-${item.id}`);
  }
  return { blobRefs, waveformIds };
}

/**
 * The stored files that only the deleted project used, so they can be removed with it. Anything
 * another project still points at is kept.
 */
export function mediaOnlyUsedBy(deleted: Project, others: Project[]): ProjectMediaRefs {
  const mine = collectProjectMediaRefs(deleted);
  for (const other of others) {
    if (!other || other.id === deleted.id) continue;
    const theirs = collectProjectMediaRefs(other);
    for (const r of theirs.blobRefs) mine.blobRefs.delete(r);
    for (const w of theirs.waveformIds) mine.waveformIds.delete(w);
  }
  return mine;
}
