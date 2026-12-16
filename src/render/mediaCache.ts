import { useEffect, useState } from 'react';
import { integrateSpeedRamp, evaluateElementTransformAndFx } from '../lib/keyframes';
import { resolveSubprojectAtOffset } from '../lib/subprojects';
import type { OverlayBackground, Project } from '../types/project';
import { getDesignDefaults } from './overlayDesign';
import { getMediaClipEnd } from '../lib/videoTimeline';
import type { ResolvedMediaAsset } from './types';

interface CachedAssetEntry {
  url: string;
  asset: ResolvedMediaAsset;
}

const assetCache = new Map<string, CachedAssetEntry>();

function loadAsset(url: string, kind: 'image' | 'video'): Promise<ResolvedMediaAsset | null> {
  const existing = assetCache.get(url);
  if (existing) return Promise.resolve(existing.asset);

  if (kind === 'image') {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const asset: ResolvedMediaAsset = {
          kind: 'image',
          source: img,
          width: img.naturalWidth || 1280,
          height: img.naturalHeight || 720,
        };
        assetCache.set(url, { url, asset });
        resolve(asset);
      };
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onloadeddata = () => {
      const asset: ResolvedMediaAsset = {
        kind: 'video',
        source: video,
        width: video.videoWidth || 1280,
        height: video.videoHeight || 720,
      };
      assetCache.set(url, { url, asset });
      resolve(asset);
    };
    video.onerror = () => resolve(null);
    video.src = url;
  });
}

/**
 * React hook keeping HTMLImageElement / HTMLVideoElement assets hydrated for renderFrame().
 */
export function useResolvedMediaAssets(
  project: Project,
  mediaObjectUrls: Record<string, string>,
): Record<string, ResolvedMediaAsset> {
  const [assets, setAssets] = useState<Record<string, ResolvedMediaAsset>>({});

  useEffect(() => {
    let cancelled = false;
    const refs: Array<{ ref: string; kind: 'image' | 'video'; url: string }> = [];

    const sp = project.meta.speakerMedia;
    if (sp?.blobRef && mediaObjectUrls[sp.blobRef]) {
      refs.push({
        ref: sp.blobRef,
        kind: sp.mediaType,
        url: mediaObjectUrls[sp.blobRef],
      });
    }

    for (const item of project.mediaLibrary ?? []) {
      if ((item.kind === 'video' || item.kind === 'image') && mediaObjectUrls[item.blobRef]) {
        if (!refs.some((r) => r.ref === item.blobRef)) {
          refs.push({
            ref: item.blobRef,
            kind: item.kind,
            url: mediaObjectUrls[item.blobRef],
          });
        }
      }
    }

    const photoRef = project.settings.speakerPhotoBlobRef;
    if (photoRef && mediaObjectUrls[photoRef] && !refs.some((r) => r.ref === photoRef)) {
      refs.push({ ref: photoRef, kind: 'image', url: mediaObjectUrls[photoRef] });
    }

    for (const clip of project.clips) {
      if (clip.payload.type !== 'broll') continue;
      const d = clip.payload.data;
      if (d.mediaBlobRef && mediaObjectUrls[d.mediaBlobRef]) {
        refs.push({
          ref: d.mediaBlobRef,
          kind: d.mediaType || 'image',
          url: mediaObjectUrls[d.mediaBlobRef],
        });
      }
      for (const sh of d.shots) {
        if (sh.mediaBlobRef && mediaObjectUrls[sh.mediaBlobRef]) {
          refs.push({
            ref: sh.mediaBlobRef,
            kind: sh.mediaType || 'image',
            url: mediaObjectUrls[sh.mediaBlobRef],
          });
        }
      }
    }

    void (async () => {
      const next: Record<string, ResolvedMediaAsset> = {};
      await Promise.all(
        refs.map(async (item) => {
          const loaded = await loadAsset(item.url, item.kind);
          if (loaded) next[item.ref] = loaded;
        }),
      );
      if (!cancelled) setAssets(next);
    })();

    return () => {
      cancelled = true;
    };
  }, [project.meta.speakerMedia, project.mediaLibrary, project.clips, project.settings.speakerPhotoBlobRef, mediaObjectUrls]);

  return assets;
}

/**
 * Keeps live HTMLVideoElement playback synced during preview without restarting in-flight keyframe seeks.
 * Never sets `currentTime` while `vid.seeking` is true so hardware decode finishes cleanly without freeze frames.
 */
export function syncLiveVideoElement(
  vid: HTMLVideoElement,
  localTimeSec: number,
  playing: boolean,
  playbackRate = 1,
  loop = true,
): void {
  const safeRate = Math.max(0.25, Math.min(4, playbackRate || 1));
  if (Math.abs(vid.playbackRate - safeRate) > 0.02) {
    vid.playbackRate = safeRate;
  }

  if (playing && vid.paused) {
    void vid.play().catch(() => undefined);
  } else if (!playing && !vid.paused) {
    vid.pause();
  }

  if (!Number.isFinite(vid.duration) || vid.duration <= 0) return;
  const target = loop
    ? ((localTimeSec % vid.duration) + vid.duration) % vid.duration
    : Math.min(vid.duration - 0.02, Math.max(0, localTimeSec));

  // CRITICAL: Do not clobber currentTime while Chrome is already decoding a keyframe seek!
  if (vid.seeking) return;

  const maxAllowedDrift = playing ? 0.32 : 0.03;
  if (Math.abs(vid.currentTime - target) > maxAllowedDrift) {
    vid.currentTime = target;
  }
}

/**
 * Deterministically positions video elements to match timeSeconds before canvas draw during export.
 */
export async function syncVideoAssetToTime(
  video: HTMLVideoElement,
  localTimeSec: number,
  loop = true,
): Promise<void> {
  if (!Number.isFinite(video.duration) || video.duration <= 0) return;
  if (!video.paused) video.pause();
  const target = loop
    ? ((localTimeSec % video.duration) + video.duration) % video.duration
    : Math.min(video.duration - 0.02, Math.max(0, localTimeSec));

  if (Math.abs(video.currentTime - target) < 0.012 && video.readyState >= 2 && !video.seeking) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const isLargeJump = Math.abs(video.currentTime - target) > 0.5;
    const done = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, isLargeJump ? 900 : 450);
    video.addEventListener('seeked', done, { once: true });
    video.currentTime = target;
  });
}

/**
 * Videos picked as scripture/quote backgrounds (while their clip is on screen) or as the base backdrop.
 * They loop from the start of their clip, independent of the timeline's own video clips.
 */
export function getActiveBackgroundVideoTargets(
  timeSeconds: number,
  project: Project,
): Map<string, { localSrc: number; speed: number; loop: boolean }> {
  const targets = new Map<string, { localSrc: number; speed: number; loop: boolean }>();
  const base = project.settings.baseBackground;
  if (base?.kind === 'video' && base.mediaBlobRef) {
    targets.set(base.mediaBlobRef, { localSrc: Math.max(0, timeSeconds), speed: 1, loop: true });
  }
  for (const clip of project.clips) {
    if (clip.status === 'rejected') continue;
    if (timeSeconds < clip.start - 0.15 || timeSeconds > clip.end + 0.05) continue;
    let bg: OverlayBackground | undefined;
    if (clip.payload.type === 'scripture' && clip.payload.data.styleTheme !== 'polarity-flip') {
      bg = clip.payload.data.design?.background ?? getDesignDefaults('scripture', project.settings).background;
    } else if (clip.payload.type === 'punchline' && clip.payload.data.variant !== 'polarity-flip') {
      bg = clip.payload.data.design?.background ?? getDesignDefaults('quote', project.settings).background;
    } else if (clip.payload.type === 'title') {
      bg = clip.payload.data.design?.background ?? getDesignDefaults('title', project.settings).background;
    } else if (clip.payload.type === 'nowMinistering') {
      bg = clip.payload.data.design?.background ?? getDesignDefaults('nowMinistering', project.settings).background;
    } else if (clip.payload.type === 'points') {
      bg = clip.payload.data.design?.background ?? getDesignDefaults('points', project.settings).background;
    }
    if (bg?.kind === 'video' && bg.mediaBlobRef) {
      targets.set(bg.mediaBlobRef, {
        localSrc: Math.max(0, timeSeconds - clip.start),
        speed: 1,
        loop: true,
      });
    }
  }
  return targets;
}

/** Live-preview sync for background videos; returns the blob refs it took care of. */
export function syncBackgroundVideoElements(
  timeSeconds: number,
  project: Project,
  mediaAssets: Record<string, ResolvedMediaAsset>,
  playing: boolean,
  playbackRate = 1,
): Set<string> {
  const targets = getActiveBackgroundVideoTargets(timeSeconds, project);
  for (const [ref, t] of targets) {
    const asset = mediaAssets[ref];
    if (asset?.kind === 'video') {
      syncLiveVideoElement(asset.source as HTMLVideoElement, t.localSrc, playing, playbackRate, true);
    }
  }
  return new Set(targets.keys());
}

/** Export-time sync for background videos; returns the blob refs it took care of. */
export async function syncBackgroundVideoAssetsToTime(
  timeSeconds: number,
  project: Project,
  mediaAssets: Record<string, ResolvedMediaAsset>,
): Promise<Set<string>> {
  const targets = getActiveBackgroundVideoTargets(timeSeconds, project);
  for (const [ref, t] of targets) {
    const asset = mediaAssets[ref];
    if (asset?.kind === 'video') {
      await syncVideoAssetToTime(asset.source as HTMLVideoElement, t.localSrc, true);
    }
  }
  return new Set(targets.keys());
}

function getActiveVideoSourceTargets(
  timeSeconds: number,
  project: Project,
): Map<string, { localSrc: number; speed: number; loop?: boolean }> {
  const targets = new Map<string, { localSrc: number; speed: number; loop?: boolean }>(
    getActiveBackgroundVideoTargets(timeSeconds, project),
  );
  const libMap = new Map((project.mediaLibrary ?? []).map((m) => [m.id, m]));
  for (const clip of project.mediaClips ?? []) {
    if (clip.kind !== 'video' && clip.kind !== 'subproject') continue;
    const item = libMap.get(clip.mediaId);
    if (!item?.blobRef) continue;
    const end = getMediaClipEnd(clip);
    // Pre-roll 0.15s before start and hold cleanly during active window
    if (timeSeconds >= clip.timelineStart - 0.15 && timeSeconds <= end + 0.05) {
      const elapsed = Math.max(0, timeSeconds - clip.timelineStart);
      const srcOffset = integrateSpeedRamp(clip.speed ?? 1, clip.keyframes?.speed, elapsed);
      const maxSrc = Math.max(clip.mediaDurationSec, clip.sourceEnd);
      const subTime = Math.min(maxSrc, clip.sourceStart + srcOffset);
      const resolvedSrc =
        clip.kind === 'subproject'
          ? resolveSubprojectAtOffset(project, clip.subprojectId, subTime)?.sourceSec ?? subTime
          : subTime;
      const evalState = evaluateElementTransformAndFx(clip, elapsed, 1);
      targets.set(item.blobRef, { localSrc: resolvedSrc, speed: evalState.speed });
    }
  }
  return targets;
}

export function syncMultiTrackVideoElements(
  timeSeconds: number,
  project: Project,
  mediaAssets: Record<string, ResolvedMediaAsset>,
  playing: boolean,
  playbackRate = 1,
): void {
  const targets = getActiveVideoSourceTargets(timeSeconds, project);
  for (const [blobRef, asset] of Object.entries(mediaAssets)) {
    if (asset.kind !== 'video') continue;
    const vid = asset.source as HTMLVideoElement;
    if (targets.has(blobRef)) {
      const t = targets.get(blobRef)!;
      syncLiveVideoElement(vid, t.localSrc, playing, playbackRate * t.speed, t.loop ?? false);
    } else if (!vid.paused) {
      vid.pause();
    }
  }
}

export async function syncMultiTrackVideoAssetsToTime(
  timeSeconds: number,
  project: Project,
  mediaAssets: Record<string, ResolvedMediaAsset>,
): Promise<void> {
  const targets = getActiveVideoSourceTargets(timeSeconds, project);
  for (const [blobRef, t] of targets.entries()) {
    const asset = mediaAssets[blobRef];
    if (asset?.kind === 'video') {
      await syncVideoAssetToTime(asset.source as HTMLVideoElement, t.localSrc, t.loop ?? false);
    }
  }
}
