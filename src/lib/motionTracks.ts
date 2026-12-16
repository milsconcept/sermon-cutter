import type {
  ElementTransformAndFx,
  MotionTrackData,
  Project,
} from '../types/project';

export interface ProjectMotionTrackOption {
  sourceClipId: string;
  sourceKind: 'media' | 'clip';
  sourceName: string;
  track: MotionTrackData;
}

/**
 * Returns all deduplicated named tracks stored on an element (`motionTracks` + legacy `motionTrack`).
 */
export function getElementMotionTracks(
  el?: ElementTransformAndFx | null,
): MotionTrackData[] {
  if (!el) return [];
  const list = [...(el.motionTracks ?? [])];
  if (el.motionTrack && !list.some((t) => t.id === el.motionTrack!.id)) {
    list.unshift(el.motionTrack);
  }
  return list;
}

/**
 * Resolves the requested track (`trackId`) or currently active track on an element.
 */
export function getActiveMotionTrack(
  el?: ElementTransformAndFx | null,
  preferredTrackId?: string | null,
): MotionTrackData | undefined {
  const all = getElementMotionTracks(el);
  if (all.length === 0) return undefined;
  if (preferredTrackId) {
    const exact = all.find((t) => t.id === preferredTrackId);
    if (exact) return exact;
  }
  if (el?.activeMotionTrackId) {
    const active = all.find((t) => t.id === el.activeMotionTrackId);
    if (active) return active;
  }
  return el?.motionTrack ?? all[0];
}

/**
 * Adds or updates a named track on an element without erasing sibling tracks, keeping legacy `motionTrack` synced.
 */
export function upsertMotionTrackOnElement<T extends ElementTransformAndFx>(
  el: T,
  track: MotionTrackData,
): T {
  const existing = getElementMotionTracks(el);
  const idx = existing.findIndex((t) => t.id === track.id);
  const nextTracks =
    idx >= 0
      ? existing.map((t, i) => (i === idx ? track : t))
      : [...existing, track];
  return {
    ...el,
    motionTracks: nextTracks,
    activeMotionTrackId: track.id,
    motionTrack: track,
  };
}

/**
 * Renames a specific track cleanly by ID across `motionTracks` and active `motionTrack`.
 */
export function renameMotionTrackOnElement<T extends ElementTransformAndFx>(
  el: T,
  trackId: string,
  nextName: string,
): T {
  const trimmed = nextName.trim();
  if (!trimmed) return el;
  const existing = getElementMotionTracks(el);
  const nextTracks = existing.map((t) =>
    t.id === trackId ? { ...t, name: trimmed } : t,
  );
  const active =
    nextTracks.find((t) => t.id === (el.activeMotionTrackId ?? el.motionTrack?.id)) ??
    nextTracks[0];
  return {
    ...el,
    motionTracks: nextTracks,
    ...(active ? { motionTrack: active } : {}),
  };
}

/**
 * Deletes a track by ID and cleanly promotes the next available track if present.
 */
export function deleteMotionTrackFromElement<T extends ElementTransformAndFx>(
  el: T,
  trackId: string,
): T {
  const nextTracks = getElementMotionTracks(el).filter((t) => t.id !== trackId);
  const nextActive =
    el.activeMotionTrackId === trackId
      ? nextTracks[0]
      : nextTracks.find((t) => t.id === el.activeMotionTrackId) ?? nextTracks[0];
  return {
    ...el,
    motionTracks: nextTracks.length > 0 ? nextTracks : undefined,
    activeMotionTrackId: nextActive?.id,
    motionTrack: nextActive,
  };
}

/**
 * Lists every named track across all placed media clips and overlay clips in `project`
 * so any timeline element can pick and follow any track cleanly.
 */
export function listAllProjectMotionTracks(
  project: Project,
  excludeElementId?: string,
): ProjectMotionTrackOption[] {
  const options: ProjectMotionTrackOption[] = [];
  for (const mc of project.mediaClips ?? []) {
    if (mc.kind === 'audio' || mc.id === excludeElementId) continue;
    for (const track of getElementMotionTracks(mc)) {
      options.push({
        sourceClipId: mc.id,
        sourceKind: 'media',
        sourceName: mc.name,
        track,
      });
    }
  }
  for (const clip of project.clips) {
    if (clip.status === 'rejected' || clip.id === excludeElementId) continue;
    const label =
      clip.payload.type === 'text'
        ? clip.payload.data.text.slice(0, 20)
        : clip.payload.type === 'shape'
          ? clip.payload.data.label || clip.payload.data.shapeKind
          : clip.track;
    for (const track of getElementMotionTracks(clip)) {
      options.push({
        sourceClipId: clip.id,
        sourceKind: 'clip',
        sourceName: label,
        track,
      });
    }
  }
  return options;
}
