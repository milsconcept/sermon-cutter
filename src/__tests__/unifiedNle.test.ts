import { createElement } from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TransformFxInspector } from '../components/TransformFxInspector';

vi.mock('../lib/audioEngine', () => ({
  decodeAudioRangeForExport: vi.fn(
    async (_blob: Blob, startSec: number, endSec: number, sampleRate: number) => {
      const len = Math.max(1, Math.round((endSec - startSec) * sampleRate));
      const left = new Float32Array(len).fill(0.4);
      const right = new Float32Array(len).fill(0.4);
      return { left, right, sampleRate };
    },
  ),
}));

import {
  applyTimelinePlacementOrMove,
  deleteGapOnTrackAndSyncTranscript,
  findTimelineGapsOnTrack,
  getNormalizedTracks,
  hasCustomMultiTrackMediaClips,
  mapSourceClipsToTimeline,
  outputSecToSourceClip,
  splitSourceClipAtOutputSec,
  splitTimelineMediaClipAt,
  trimTimelineMediaClip,
} from '../lib/videoTimeline';
import { mixTimelineAudioTracksToPcm } from '../export/multiTrackAudio';
import { encodeStereoPcmToMonoWavBlob } from '../lib/videoAudioExtractor';
import { groupWordsIntoLines } from '../lib/srtParser';
import { generateCaptionClipsFromWords } from '../lib/captionGenerator';
import {
  CAPTION_ANIMATION_CATALOG,
  CAPTION_STYLE_PRESETS,
} from '../lib/captionAnimations';
import {
  apply3DPresetConfig,
  captionsToSrt,
  captionsToTxt,
  captionsToVtt,
  createStackLayoutFromPreset,
  evaluatePathLayout,
  generateStarterPathPoints,
  projectPoint3D,
} from '../lib/captionLayouts';
import { CAPTION_ANIMATION_LABELS } from '../render/templates/captionTemplate';
import { syncLiveVideoElement } from '../render/mediaCache';
import { renderFrame } from '../render/renderFrame';
import { DEFAULT_BRAND, createDefaultProject } from '../lib/defaults';
import { VIDEO_TRANSITION_CATALOG } from '../render/transitions';
import {
  AUDIO_TRANSITION_CATALOG,
  renderAudioTransitionWindow,
} from '../render/audioTransitions';
import { ALL_BLEND_MODES } from '../types/project';
import type {
  CaptionAnimationStyle,
  KeyframePoint,
  TimelineMediaClip,
  WordToken,
} from '../types/project';
import type { Canvas2DContext } from '../render/types';
import {
  buildCanvasColorFilter,
  evaluateElementTransformAndFx,
  evaluateKeyframes,
  integrateSpeedRamp,
  solveCubicBezier,
  upsertKeyframe,
} from '../lib/keyframes';
import {
  getActivePreviewElements,
  hitTestPreviewElement,
} from '../render/previewElements';
import { useProjectStore } from '../store/useProjectStore';

function makeMockCtx(): Canvas2DContext & { calls: string[] } {
  const calls: string[] = [];
  const noop = () => undefined;
  return {
    calls,
    save: noop,
    restore: noop,
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    clip: noop,
    fill: noop,
    stroke: noop,
    translate: noop,
    scale: noop,
    rotate: noop,
    setTransform: noop,
    drawImage: noop,
    fillText: (text: string) => calls.push(`fillText:${text}`),
    strokeText: noop,
    measureText: (text: string) => ({ width: text.length * 10 }) as TextMetrics,
    createLinearGradient: () =>
      ({ addColorStop: noop }) as unknown as CanvasGradient,
    createRadialGradient: () =>
      ({ addColorStop: noop }) as unknown as CanvasGradient,
    fillStyle: '#000',
    strokeStyle: '#000',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'top',
    lineWidth: 1,
  } as unknown as Canvas2DContext & { calls: string[] };
}

describe('Unified Video Splitting, Transitions, Tag Visibility, Live Sync & Viral Prompt', () => {
  it('splits video clips, maps output timestamps, and surfaces transitions cleanly', () => {
    const base = [{ id: 'v1', start: 0, end: 60 }];
    const split = splitSourceClipAtOutputSec(base, 25);
    expect(split.length).toBe(2);
    expect(split[0].end).toBeCloseTo(25, 2);
    expect(split[1].start).toBeCloseTo(25, 2);
    expect(split[1].transitionIn?.type).toBe('cut');

    // Add crossfade transition on clip #2 and trim/reorder clip #2 before clip #1
    const reordered = [
      { ...split[1], transitionIn: undefined },
      { ...split[0], transitionIn: { type: 'zoom-in' as const, durationSec: 0.4 } },
    ];
    const map = mapSourceClipsToTimeline(reordered);
    expect(map.totalDuration).toBeCloseTo(60, 2);

    // At 35.1s -> 0.1s into clip #2 -> inside 0.4s zoom-in transition!
    const hit = outputSecToSourceClip(35.1, reordered);
    expect(hit.transition?.type).toBe('zoom-in');
    expect(hit.transitionProgress).toBeCloseTo(0.25, 2);
    expect(hit.sourceSec).toBeCloseTo(0.1, 2);
  });

  it('never clobbers HTMLVideoElement.currentTime while already seeking (eliminates freeze frames)', () => {
    const setTimeSpy = vi.fn();
    let currentT = 10;
    const vidObj = {
      paused: false,
      seeking: true,
      duration: 120,
      playbackRate: 1,
      get currentTime() {
        return currentT;
      },
      set currentTime(val: number) {
        setTimeSpy(val);
        currentT = val;
      },
      play: async () => undefined,
      pause: () => undefined,
    };
    const vid = vidObj as unknown as HTMLVideoElement;

    syncLiveVideoElement(vid, 25.0, true, 1, true);
    expect(setTimeSpy).not.toHaveBeenCalled();

    vidObj.seeking = false;
    syncLiveVideoElement(vid, 25.0, true, 1, true);
    expect(setTimeSpy).toHaveBeenCalledWith(25.0);
  });

  it('hides institution watermark and overlay tags individually when toggled off', () => {
    const project = createDefaultProject('Test Sermon');
    project.meta.brand.churchName = 'Glory House';
    project.settings.overlayVisibility = {
      churchWatermark: false,
      title: true,
      nowMinistering: true,
      scripture: true,
      punchline: true,
      broll: true,
    };

    const ctx = makeMockCtx();
    renderFrame(ctx, 1, project, { width: 1280, height: 720, aspectRatio: '16:9' });
    expect(ctx.calls.some((c) => c.includes('GLORY HOUSE'))).toBe(false);

    project.settings.overlayVisibility.churchWatermark = true;
    const ctxOn = makeMockCtx();
    renderFrame(ctxOn, 1, project, { width: 1280, height: 720, aspectRatio: '16:9' });
    expect(ctxOn.calls.some((c) => c.includes('GLORY HOUSE'))).toBe(true);
  });

  it('provides exactly 50 unique video transitions and 50 working DSP audio transitions', () => {
    expect(VIDEO_TRANSITION_CATALOG).toHaveLength(50);
    expect(new Set(VIDEO_TRANSITION_CATALOG.map((t) => t.id)).size).toBe(50);

    expect(AUDIO_TRANSITION_CATALOG).toHaveLength(50);
    expect(new Set(AUDIO_TRANSITION_CATALOG.map((t) => t.id)).size).toBe(50);

    const n = 4800;
    const outL = new Float32Array(n).map((_, i) => Math.sin((i / 48000) * 440 * Math.PI * 2) * 0.4);
    const outR = new Float32Array(outL);
    const inL = new Float32Array(n).map((_, i) => Math.sin((i / 48000) * 660 * Math.PI * 2) * 0.4);
    const inR = new Float32Array(inL);

    for (const tr of AUDIO_TRANSITION_CATALOG) {
      const res = renderAudioTransitionWindow(outL, outR, inL, inR, 48000, tr.id);
      expect(res.left.length).toBe(n);
      expect(res.right.length).toBe(n);
      for (let i = 0; i < n; i += 250) {
        expect(Number.isFinite(res.left[i])).toBe(true);
        expect(Math.abs(res.left[i])).toBeLessThanOrEqual(1);
      }
    }
  });

  it('non-destructively cuts, extends back out after splitting, and supports multi-track orange styling', () => {
    const baseClip: TimelineMediaClip = {
      id: 'clip-1',
      trackId: 'v1',
      kind: 'video',
      mediaId: 'lib-1',
      name: 'Sermon.mp4',
      timelineStart: 0,
      sourceStart: 0,
      sourceEnd: 120,
      mediaDurationSec: 120,
      linkGroupId: 'link-1',
    };
    const pairedAudio: TimelineMediaClip = {
      ...baseClip,
      id: 'aud-1',
      trackId: 'a1',
      kind: 'audio',
    };

    // Split linked V+A at 40s
    const { nextClips } = splitTimelineMediaClipAt([baseClip, pairedAudio], 'clip-1', 40, true);
    expect(nextClips.filter((c) => c.trackId === 'v1')).toHaveLength(2);
    expect(nextClips.filter((c) => c.trackId === 'a1')).toHaveLength(2);

    const [vLeft, vRight] = nextClips.filter((c) => c.trackId === 'v1');
    // Cut vLeft right edge inward from 40s to 25s
    const vLeftCut = trimTimelineMediaClip(vLeft, 'end', 25, [vLeft, vRight]);
    expect(vLeftCut.sourceEnd).toBeCloseTo(25, 2);

    // Extend vRight left edge outward into the gap from 40s back to 30s (recovers 30..40 of source!)
    const vRightExtended = trimTimelineMediaClip(vRight, 'start', 30, [vLeftCut, vRight]);
    expect(vRightExtended.timelineStart).toBeCloseTo(30, 2);
    expect(vRightExtended.sourceStart).toBeCloseTo(30, 2);
    expect(vRightExtended.sourceEnd).toBeCloseTo(120, 2);

    // Extending vRight past vLeftCut (say trying 20s) bumps cleanly at vLeftCut end (25s)
    const vRightClamped = trimTimelineMediaClip(vRightExtended, 'start', 20, [vLeftCut, vRightExtended]);
    expect(vRightClamped.timelineStart).toBeCloseTo(25, 2);
    expect(vRightClamped.sourceStart).toBeCloseTo(25, 2);

    // Verify default orange branding & multi-track normalization
    const p = createDefaultProject();
    expect(DEFAULT_BRAND.primaryColor).toBe('#FF6B2B');
    expect(getNormalizedTracks(p).length).toBeGreaterThanOrEqual(3);
  });

  it('generates word-synced caption clips, renders all caption animation styles, and honors caption visibility', () => {
    const words: WordToken[] = [
      { index: 0, start: 0.2, end: 0.6, text: 'Grace', clean: 'grace' },
      { index: 1, start: 0.65, end: 1.0, text: 'changes', clean: 'changes' },
      { index: 2, start: 1.05, end: 1.5, text: 'everything.', clean: 'everything' },
      { index: 3, start: 2.3, end: 2.8, text: 'Walk', clean: 'walk' },
      { index: 4, start: 2.85, end: 3.3, text: 'boldly', clean: 'boldly' },
    ];

    const clips = generateCaptionClipsFromWords(words, { start: 0, end: 4 }, {
      maxWordsPerClip: 5,
      animationStyle: 'highlight-pill',
      activeWordColor: '#FF6B2B',
    });

    // Sentence punctuation + pause gap should split cleanly into 2 timed caption clips
    expect(clips).toHaveLength(2);
    expect(clips[0].track).toBe('caption');
    expect(clips[0].payload.type).toBe('caption');
    if (clips[0].payload.type === 'caption') {
      expect(clips[0].payload.data.text).toBe('Grace changes everything.');
      expect(clips[0].payload.data.words).toHaveLength(3);
    }

    const styles = CAPTION_ANIMATION_CATALOG.map((a) => a.id);
    expect(styles.length).toBeGreaterThanOrEqual(80);
    expect(Object.keys(CAPTION_ANIMATION_LABELS).length).toBeGreaterThanOrEqual(80);
    expect(CAPTION_STYLE_PRESETS.length).toBeGreaterThanOrEqual(6);

    const p = createDefaultProject('Caption Test');
    p.clips = clips;

    // Render all 81 creator animations + legacy aliases cleanly without throwing
    for (const style of [...styles, 'highlight-pill' as CaptionAnimationStyle, 'karaoke-fill' as CaptionAnimationStyle]) {
      if (clips[0].payload.type === 'caption') {
        clips[0].payload.data.animationStyle = style;
      }
      const ctx = makeMockCtx();
      renderFrame(ctx, 0.8, p, { width: 1080, height: 1920, aspectRatio: '9:16' });
      expect(ctx.calls.some((c) => c.includes('Grace') || c.includes('changes'))).toBe(true);
    }

    // Disabling caption visibility hides captions from render output
    p.settings.overlayVisibility = {
      churchWatermark: true,
      title: true,
      nowMinistering: true,
      scripture: true,
      punchline: true,
      broll: true,
      ...p.settings.overlayVisibility,
      caption: false,
    };
    const hiddenCtx = makeMockCtx();
    renderFrame(hiddenCtx, 0.8, p, { width: 1080, height: 1920, aspectRatio: '9:16' });
    expect(hiddenCtx.calls.some((c) => c.includes('Grace'))).toBe(false);
  });

  it('supports Multi-Line Stacks, Word FX + Emojis, Curved Paths, 3D Perspective, Patterns & SRT/VTT/TXT Export', () => {
    const words: WordToken[] = [
      { index: 0, start: 0.1, end: 0.5, text: 'Build', clean: 'build' },
      { index: 1, start: 0.55, end: 0.9, text: 'Your', clean: 'your' },
      { index: 2, start: 0.95, end: 1.4, text: 'Faith', clean: 'faith' },
      { index: 3, start: 1.45, end: 1.9, text: 'Today', clean: 'today' },
    ];
    const clips = generateCaptionClipsFromWords(words, { start: 0, end: 3 }, {
      maxWordsPerClip: 4,
    });
    expect(clips).toHaveLength(1);
    const clip = clips[0];
    expect(clip.payload.type).toBe('caption');

    if (clip.payload.type === 'caption') {
      const items = clip.payload.data.wordItems!;
      items[2] = {
        ...items[2],
        customAnim: 'shockwave_pop',
        customColor: '#FF6B2B',
        customBg: '#000000',
        emoji: '🔥',
      };
      clip.payload.data.stackLayout = createStackLayoutFromPreset(items, 'middle_hero');
      clip.payload.data.stackLayout.globalBg = {
        style: 'pattern',
        color: '#000000',
        opacity: 80,
        padding: 16,
        radius: 12,
        pattern: 'hazard',
      };
      clip.payload.data.path = {
        shape: 'custom_drawn',
        curvature: 50,
        radius: 350,
        angle: 0,
        autoOrient: true,
        customPoints: generateStarterPathPoints('arc'),
      };
      clip.payload.data.perspective = apply3DPresetConfig('star_wars');
    }

    const proj3d = projectPoint3D(540, 960, 0, 540, 960, apply3DPresetConfig('billboard_left'));
    expect(Number.isFinite(proj3d.scale3D)).toBe(true);

    const pathPts = evaluatePathLayout(
      [{ width: 60 }, { width: 60 }],
      { shape: 'wave_s', curvature: 40, radius: 300, angle: 0 },
      540,
      960,
      130,
      10,
    );
    expect(pathPts).toHaveLength(2);

    const p = createDefaultProject('Caption Studio Pro Test');
    p.clips = [clip];
    const ctx = makeMockCtx();
    renderFrame(ctx, 1.1, p, { width: 1080, height: 1920, aspectRatio: '9:16' });
    expect(ctx.calls.some((c) => c.includes('Build') || c.includes('Faith'))).toBe(true);
    expect(ctx.calls.some((c) => c.includes('🔥'))).toBe(true);

    const srt = captionsToSrt(p.clips);
    const vtt = captionsToVtt(p.clips);
    const txt = captionsToTxt(p.clips);
    expect(srt).toContain('00:00:00,100 --> 00:00:01,980');
    expect(vtt).toContain('WEBVTT');
    expect(txt).toBe('Build Your Faith Today');
  });

  it('supports all 13 layer blend modes and standalone In/Out video & audio transitions', () => {
    expect(ALL_BLEND_MODES).toHaveLength(13);
    const modeSet = new Set(ALL_BLEND_MODES.map((m) => m.value));
    expect(modeSet.has('multiply')).toBe(true);
    expect(modeSet.has('screen')).toBe(true);
    expect(modeSet.has('luminosity')).toBe(true);

    const p = createDefaultProject('Blend & Edge Transitions');
    const mc: TimelineMediaClip = {
      id: 'mc-standalone',
      trackId: 'v1',
      kind: 'video',
      mediaId: 'vid-1',
      name: 'Solo Clip',
      timelineStart: 0,
      sourceStart: 0,
      sourceEnd: 10,
      mediaDurationSec: 10,
      blendMode: 'screen',
      opacity: 0.75,
      transitionIn: { type: 'crossfade', durationSec: 0.6 },
      transitionOut: { type: 'iris-in', durationSec: 0.6 },
      audioTransitionIn: { type: 'exponential-cross', durationSec: 0.4 },
      audioTransitionOut: { type: 's-curve-smooth', durationSec: 0.4 },
    };
    p.mediaClips = [mc];
    expect(hasCustomMultiTrackMediaClips(p)).toBe(true);

    // Verify standalone Audio In (from silence) & Audio Out (to silence) produce valid finite PCM
    const n = 4800;
    const zeros = new Float32Array(n);
    const tone = new Float32Array(n).map((_, i) => Math.sin((i / 48000) * 440 * Math.PI * 2) * 0.6);
    const inRes = renderAudioTransitionWindow(zeros, zeros, tone, tone, 48000, 'exponential-cross');
    expect(Math.abs(inRes.left[0])).toBeLessThan(0.05);
    expect(Math.abs(inRes.left[n - 20])).toBeGreaterThan(0.1);

    const outRes = renderAudioTransitionWindow(tone, tone, zeros, zeros, 48000, 's-curve-smooth');
    expect(Math.abs(outRes.left[20])).toBeGreaterThan(0.1);
    expect(Math.abs(outRes.left[n - 1])).toBeLessThan(0.05);
  });

  it('mixes embedded audio from unified video clips until detached to a separate Audio track', async () => {
    const p = createDefaultProject('Unified Video Audio Test');
    const unifiedClip: TimelineMediaClip = {
      id: 'vclip-1',
      trackId: 'v1',
      kind: 'video',
      mediaId: 'vid-1',
      name: 'Sermon.mp4',
      timelineStart: 0,
      sourceStart: 0,
      sourceEnd: 2,
      mediaDurationSec: 2,
      audioDetached: false,
    };
    p.mediaClips = [unifiedClip];

    const resolveBlob = async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'video/mp4' });
    const embeddedMix = await mixTimelineAudioTracksToPcm(p, 0, 2, 16000, resolveBlob);
    expect(Math.abs(embeddedMix.left[1600])).toBeGreaterThan(0.1);

    // Detaching marks the video clip audioDetached: true and creates a separate audio clip on a1
    p.mediaClips = [
      { ...unifiedClip, audioDetached: true },
      { ...unifiedClip, id: 'aclip-1', trackId: 'a1', kind: 'audio', audioDetached: undefined },
    ];
    p.tracks = getNormalizedTracks(p).map((t) =>
      t.id === 'a1' ? { ...t, muted: true } : t,
    );
    const mutedAfterDetach = await mixTimelineAudioTracksToPcm(p, 0, 2, 16000, resolveBlob);
    expect(Math.abs(mutedAfterDetach.left[1600])).toBe(0);

    p.tracks = getNormalizedTracks(p).map((t) => ({ ...t, muted: false }));
    const unmutedDetached = await mixTimelineAudioTracksToPcm(p, 0, 2, 16000, resolveBlob);
    expect(Math.abs(unmutedDetached.left[1600])).toBeGreaterThan(0.1);
  });

  it('enforces Magnet ON packing/push-forward and Magnet OFF new-track creation on overlap', () => {
    const p = createDefaultProject('Magnet Modes');
    let tracks = getNormalizedTracks(p);
    let clips: TimelineMediaClip[] = [];

    const mkClip = (
      id: string,
      kind: 'video' | 'audio',
      trackId: string,
      dur: number,
    ): TimelineMediaClip => ({
      id,
      trackId,
      kind,
      mediaId: `m-${id}`,
      name: id,
      timelineStart: 0,
      sourceStart: 0,
      sourceEnd: dur,
      mediaDurationSec: dur,
    });

    // Magnet ON on V1 packs first clip at 0, second at end of first, and inserting in front pushes others back
    let res = applyTimelinePlacementOrMove({
      clips,
      tracks,
      movingClip: mkClip('c1', 'video', 'v1', 5),
      desiredStart: 12,
      targetTrackId: 'v1',
      magnetEnabled: true,
    });
    clips = res.clips;
    expect(res.placedClip.timelineStart).toBe(0);

    res = applyTimelinePlacementOrMove({
      clips,
      tracks,
      movingClip: mkClip('c2', 'video', 'v1', 4),
      desiredStart: 25,
      targetTrackId: 'v1',
      magnetEnabled: true,
    });
    clips = res.clips;
    expect(res.placedClip.timelineStart).toBe(5);

    res = applyTimelinePlacementOrMove({
      clips,
      tracks,
      movingClip: mkClip('c3', 'video', 'v1', 3),
      desiredStart: 0.2,
      targetTrackId: 'v1',
      magnetEnabled: true,
    });
    clips = res.clips;
    expect(clips.find((c) => c.id === 'c3')?.timelineStart).toBe(0);
    expect(clips.find((c) => c.id === 'c1')?.timelineStart).toBe(3);
    expect(clips.find((c) => c.id === 'c2')?.timelineStart).toBe(8);

    // Same magnetic rule on Audio 1
    let aRes = applyTimelinePlacementOrMove({
      clips,
      tracks,
      movingClip: mkClip('a1-c1', 'audio', 'a1', 6),
      desiredStart: 10,
      targetTrackId: 'a1',
      magnetEnabled: true,
    });
    clips = aRes.clips;
    expect(aRes.placedClip.timelineStart).toBe(0);

    aRes = applyTimelinePlacementOrMove({
      clips,
      tracks,
      movingClip: mkClip('a1-c2', 'audio', 'a1', 2),
      desiredStart: 0.1,
      targetTrackId: 'a1',
      magnetEnabled: true,
    });
    clips = aRes.clips;
    expect(clips.find((c) => c.id === 'a1-c2')?.timelineStart).toBe(0);
    expect(clips.find((c) => c.id === 'a1-c1')?.timelineStart).toBe(2);

    // Magnet OFF: overlapping v1 creates a new Visual track ABOVE
    const visOverlap = applyTimelinePlacementOrMove({
      clips,
      tracks,
      movingClip: mkClip('c4', 'video', 'v1', 3),
      desiredStart: 1,
      targetTrackId: 'v1',
      magnetEnabled: false,
      allowCreateTrackOnOverlap: true,
    });
    expect(visOverlap.createdTrack?.kind).toBe('visual');
    expect(visOverlap.tracks[0].id).toBe(visOverlap.createdTrack?.id);
    expect(visOverlap.placedClip.trackId).toBe(visOverlap.createdTrack?.id);
    expect(visOverlap.placedClip.timelineStart).toBe(1);
    tracks = visOverlap.tracks;
    clips = visOverlap.clips;

    // Magnet OFF: overlapping a1 creates a new Audio track BELOW
    const audOverlap = applyTimelinePlacementOrMove({
      clips,
      tracks,
      movingClip: mkClip('a-ov', 'audio', 'a1', 3),
      desiredStart: 1.5,
      targetTrackId: 'a1',
      magnetEnabled: false,
      allowCreateTrackOnOverlap: true,
    });
    expect(audOverlap.createdTrack?.kind).toBe('audio');
    expect(audOverlap.tracks[audOverlap.tracks.length - 1].id).toBe(audOverlap.createdTrack?.id);
    expect(audOverlap.placedClip.trackId).toBe(audOverlap.createdTrack?.id);
    expect(audOverlap.placedClip.timelineStart).toBe(1.5);
  });

  it('closes empty space between clips and shifts linked transcript words, captions, and cuts', () => {
    const p = createDefaultProject('Gap Delete Sync');
    p.mediaClips = [
      {
        id: 'm1',
        trackId: 'v1',
        kind: 'video',
        mediaId: 'vid-1',
        name: 'Part 1',
        timelineStart: 0,
        sourceStart: 0,
        sourceEnd: 4,
        mediaDurationSec: 4,
      },
      {
        id: 'm2',
        trackId: 'v1',
        kind: 'video',
        mediaId: 'vid-2',
        name: 'Part 2',
        timelineStart: 9,
        sourceStart: 0,
        sourceEnd: 5,
        mediaDurationSec: 5,
      },
    ];
    const gaps = findTimelineGapsOnTrack(p.mediaClips, 'v1', 0.15);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ trackId: 'v1', start: 4, end: 9, duration: 5 });

    const words: WordToken[] = [
      { index: 0, text: 'Grace', clean: 'grace', start: 1.0, end: 1.6 },
      { index: 1, text: 'builds', clean: 'builds', start: 10.0, end: 10.85 },
      { index: 2, text: 'character', clean: 'character', start: 10.95, end: 12.0 },
    ];
    p.words = words;
    p.lines = groupWordsIntoLines(words, 15);
    p.clips = generateCaptionClipsFromWords(words.slice(1), { start: 9.5, end: 13 }, {
      maxWordsPerClip: 4,
    });
    expect(p.clips).toHaveLength(1);
    const capStartBefore = p.clips[0].start;
    const capEndBefore = p.clips[0].end;
    p.cuts = [
      {
        id: 'cut-1',
        start: 11,
        end: 12,
        words: 'um',
        category: 'filler',
        risk: 'low',
        suggestion: 'cut',
        reason: 'test',
        inClipRange: true,
        applied: false,
        status: 'suggested',
      },
    ];

    const synced = deleteGapOnTrackAndSyncTranscript(p, 'v1', gaps[0].start, gaps[0].end);
    expect(synced.mediaClips?.find((m) => m.id === 'm2')?.timelineStart).toBe(4);
    expect(synced.words[0].start).toBe(1.0);
    expect(synced.words[1].start).toBe(5.0);
    expect(synced.words[2].end).toBe(7.0);
    expect(synced.clips[0].start).toBeCloseTo(capStartBefore - 5, 2);
    expect(synced.clips[0].end).toBeCloseTo(capEndBefore - 5, 2);
    if (synced.clips[0].payload.type === 'caption') {
      expect(synced.clips[0].payload.data.wordItems?.[0].start).toBe(5);
      expect(synced.clips[0].payload.data.wordItems?.[1].end).toBe(7);
    }
    expect(synced.cuts[0].start).toBe(6);
    expect(synced.cuts[0].end).toBe(7);
  });

  it('encodes stereo timeline PCM into a valid 16kHz mono RIFF WAV blob for Deepgram', async () => {
    const pcmL = new Float32Array(1600).fill(0.5);
    const pcmR = new Float32Array(1600).fill(0.5);
    const wavBlob = encodeStereoPcmToMonoWavBlob(pcmL, pcmR, 16000);
    expect(wavBlob.type).toBe('audio/wav');
    expect(wavBlob.size).toBe(44 + 1600 * 2);

    const buf = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
      reader.readAsArrayBuffer(wavBlob);
    });
    const view = new DataView(buf);
    const ascii = (start: number, len: number) =>
      String.fromCharCode(...Array.from({ length: len }, (_, i) => view.getUint8(start + i)));
    expect(ascii(0, 4)).toBe('RIFF');
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(ascii(36, 4)).toBe('data');
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getInt16(44, true)).toBe(Math.floor(0.5 * 0x7fff));
  });

  it('evaluates keyframe bezier curves, speed ramps, and Canvas color grading deterministically', () => {
    // Bezier solver boundaries & fast-out curve check
    expect(solveCubicBezier(0, [0.1, 0.9, 0.2, 1])).toBe(0);
    expect(solveCubicBezier(1, [0.1, 0.9, 0.2, 1])).toBe(1);
    const fastOutY = solveCubicBezier(0.3, [0.1, 0.9, 0.2, 1]);
    expect(fastOutY).toBeGreaterThan(0.6);

    let kfs: KeyframePoint[] = [];
    kfs = upsertKeyframe(kfs, 0, 0, 'bezier', [0, 0, 1, 1]);
    kfs = upsertKeyframe(kfs, 4, 100, 'hold');
    kfs = upsertKeyframe(kfs, 8, 200, 'linear');

    expect(evaluateKeyframes(0, kfs, -1)).toBe(0);
    expect(evaluateKeyframes(0, kfs, 2)).toBeCloseTo(50, 1);
    // Segment [4..8] uses 'hold' so t=6 stays at 100 until t=8
    expect(evaluateKeyframes(0, kfs, 6)).toBe(100);
    expect(evaluateKeyframes(0, kfs, 9)).toBe(200);

    // Linear speed ramp from 1x @ t=0 to 3x @ t=4 integrates to exactly 8.0s source time
    const speedKfs: KeyframePoint[] = [
      { id: 's1', time: 0, value: 1, easing: 'linear' },
      { id: 's2', time: 4, value: 3, easing: 'linear' },
    ];
    expect(integrateSpeedRamp(1, speedKfs, 4)).toBeCloseTo(8, 2);
    expect(integrateSpeedRamp(2, undefined, 3)).toBeCloseTo(6, 3);

    const state = evaluateElementTransformAndFx(
      {
        posX: 0.1,
        scale: 1.5,
        rotation: 20,
        gain: 1.4,
        speed: 1.25,
        color: { brightness: 10, contrast: 15, saturation: -20, temperature: 12, blur: 2, vignette: 0.3 },
      },
      1,
    );
    expect(state.posX).toBe(0.1);
    expect(state.scale).toBe(1.5);
    expect(state.rotation).toBe(20);
    expect(state.volume).toBe(1.4);
    expect(state.speed).toBe(1.25);

    const filter = buildCanvasColorFilter(state.color);
    expect(filter).toContain('brightness(');
    expect(filter).toContain('contrast(');
    expect(filter).toContain('saturate(');
    expect(filter).toContain('sepia(');
    expect(filter).toContain('blur(2.0px)');
  });

  it('computes transformed preview bounding boxes and resolves front-to-back rotated hit testing', () => {
    const p = createDefaultProject('Preview Gizmos');
    p.mediaClips = [
      {
        id: 'vid-main',
        trackId: 'v1',
        kind: 'video',
        mediaId: 'm1',
        name: 'Sermon Video',
        timelineStart: 0,
        sourceStart: 0,
        sourceEnd: 10,
        mediaDurationSec: 10,
        posX: 0,
        posY: 0,
        scale: 1,
        rotation: 0,
      },
    ];
    const words: WordToken[] = [
      { index: 0, start: 0.5, end: 1.5, text: 'Hope', clean: 'hope' },
      { index: 1, start: 1.6, end: 3.0, text: 'Rising', clean: 'rising' },
    ];
    const capClips = generateCaptionClipsFromWords(words, { start: 0, end: 5 }, { maxWordsPerClip: 4 });
    capClips[0] = {
      ...capClips[0],
      id: 'cap-front',
      start: 0,
      end: 5,
      posX: 0.1,
      posY: -0.2,
      scale: 0.8,
      rotation: 25,
    };
    p.clips = capClips;

    const boxes = getActivePreviewElements(2, p, 1920, 1080);
    expect(boxes.map((b) => b.id)).toEqual(['vid-main', 'cap-front']);
    const capBox = boxes[1];

    // Clicking inside the shifted, scaled, rotated caption center selects the front caption
    const hitCap = hitTestPreviewElement(boxes, capBox.cx + 15, capBox.cy + 10);
    expect(hitCap?.id).toBe('cap-front');

    // Clicking outside caption bounds falls back cleanly to underlying video clip
    const hitVid = hitTestPreviewElement(boxes, 100, 100);
    expect(hitVid?.id).toBe('vid-main');

    // Clicking far outside frame hits nothing
    expect(hitTestPreviewElement(boxes, -500, -500)).toBeNull();
  });

  it('supports highlighting multiple timeline elements, group shifting, and batch deletion', () => {
    const p = createDefaultProject('Multi Select');
    p.mediaClips = [
      {
        id: 'mc-1',
        trackId: 'v1',
        kind: 'video',
        mediaId: 'm1',
        name: 'Clip A',
        timelineStart: 1,
        sourceStart: 0,
        sourceEnd: 4,
        mediaDurationSec: 4,
      },
      {
        id: 'mc-2',
        trackId: 'a1',
        kind: 'audio',
        mediaId: 'm2',
        name: 'Pad Audio',
        timelineStart: 6,
        sourceStart: 0,
        sourceEnd: 3,
        mediaDurationSec: 3,
      },
    ];
    p.clips = [
      {
        id: 'ov-1',
        track: 'title',
        trackId: 'v2',
        start: 2,
        end: 5,
        status: 'accepted',
        confidence: 1,
        source: 'manual',
        warnings: [],
        payload: {
          type: 'title',
          data: {
            title: 'Grace',
            subtitle: 'Part 1',
            churchName: 'CTI',
            variant: 'lower-third',
            blendMode: 'source-over',
            trackingAmplitude: 10,
          },
        },
      },
    ];

    useProjectStore.setState((s) => ({
      ...s,
      project: p,
      selectedClipId: null,
      selectedClipIds: [],
      selectedMediaClipId: null,
      selectedMediaClipIds: [],
    }));

    const store = useProjectStore.getState();
    store.setMultiSelection(['ov-1'], ['mc-1']);
    store.toggleMediaClipSelection('mc-2');
    expect(useProjectStore.getState().selectedClipIds).toEqual(['ov-1']);
    expect(useProjectStore.getState().selectedMediaClipIds).toEqual(['mc-1', 'mc-2']);

    store.moveSelectedTimelineItems(2.5, true);
    const movedProj = useProjectStore.getState().project;
    expect(movedProj.clips.find((c) => c.id === 'ov-1')?.start).toBe(4.5);
    expect(movedProj.mediaClips?.find((m) => m.id === 'mc-1')?.timelineStart).toBe(3.5);
    expect(movedProj.mediaClips?.find((m) => m.id === 'mc-2')?.timelineStart).toBe(8.5);

    store.deleteSelectedTimelineItems();
    const wipedProj = useProjectStore.getState().project;
    expect(wipedProj.clips).toHaveLength(0);
    expect(wipedProj.mediaClips ?? []).toHaveLength(0);
    expect(useProjectStore.getState().selectedClipIds).toHaveLength(0);
    expect(useProjectStore.getState().selectedMediaClipIds).toHaveLength(0);
  });

  it('shows strictly element-specific inspector controls (no Volume on text or images, no Transform on audio)', () => {
    // Text element: shows Transform, NEVER shows Volume, Speed Ramp, or Color Grading
    render(
      createElement(TransformFxInspector, {
        kind: 'text',
        element: { posX: 0, posY: 0, scale: 1, rotation: 0, gain: 1 },
        clipStart: 0,
        clipEnd: 5,
        playheadSec: 1,
        onSeek: () => undefined,
        onPatch: () => undefined,
      }),
    );
    expect(screen.queryByText(/Text Transform/i)).not.toBeNull();
    expect(screen.queryByText(/Position X/i)).not.toBeNull();
    expect(screen.queryByText(/Volume/i)).toBeNull();
    expect(screen.queryByText(/Speed/i)).toBeNull();
    expect(screen.queryByText(/Color Grading/i)).toBeNull();
    cleanup();

    // Image element: shows Transform + Color Grading, NEVER shows Volume or Speed
    render(
      createElement(TransformFxInspector, {
        kind: 'image',
        element: { posX: 0, scale: 1 },
        clipStart: 0,
        clipEnd: 5,
        playheadSec: 1,
        onSeek: () => undefined,
        onPatch: () => undefined,
      }),
    );
    expect(screen.queryByText(/Image Transform/i)).not.toBeNull();
    expect(screen.queryByText(/Color Grading/i)).not.toBeNull();
    expect(screen.queryByText(/Volume/i)).toBeNull();
    expect(screen.queryByText(/Speed/i)).toBeNull();
    cleanup();

    // Audio element: shows Volume & Speed, NEVER shows Position X / Rotation / Color Grading
    render(
      createElement(TransformFxInspector, {
        kind: 'audio',
        element: { gain: 1, speed: 1 },
        clipStart: 0,
        clipEnd: 5,
        playheadSec: 1,
        onSeek: () => undefined,
        onPatch: () => undefined,
      }),
    );
    expect(screen.queryByText(/Volume & Speed Ramp/i)).not.toBeNull();
    expect(screen.queryByText(/Position X/i)).toBeNull();
    expect(screen.queryByText(/Color Grading/i)).toBeNull();
    cleanup();
  });

  it('detaches, reattaches (preserving audio edits), and recovers deleted audio back into its video clip', () => {
    const p = createDefaultProject('Detach Reattach Audio');
    p.mediaClips = [
      {
        id: 'vid-1',
        trackId: 'v1',
        kind: 'video',
        mediaId: 'm-1',
        name: 'Sermon.mp4',
        timelineStart: 0,
        sourceStart: 0,
        sourceEnd: 12,
        mediaDurationSec: 12,
        audioDetached: false,
        gain: 1,
      },
    ];
    useProjectStore.setState((s) => ({ ...s, project: p }));

    const store = useProjectStore.getState();
    store.detachAudioFromVideoClip('vid-1');

    let clips = useProjectStore.getState().project.mediaClips ?? [];
    expect(clips).toHaveLength(2);
    const detachedVid = clips.find((c) => c.id === 'vid-1')!;
    const detachedAud = clips.find((c) => c.kind === 'audio')!;
    expect(detachedVid.audioDetached).toBe(true);
    expect(detachedAud.detachedFromClipId).toBe('vid-1');

    // Adjust detached audio gain, then reattach via the audio clip ID
    store.updateMediaClip(detachedAud.id, { gain: 1.45 });
    store.reattachAudioToVideoClip(detachedAud.id);
    clips = useProjectStore.getState().project.mediaClips ?? [];
    expect(clips).toHaveLength(1);
    expect(clips[0].id).toBe('vid-1');
    expect(clips[0].audioDetached).toBe(false);
    expect(clips[0].gain).toBe(1.45);

    // Detach again, DELETE the detached audio clip, then recover from the video clip
    store.detachAudioFromVideoClip('vid-1');
    const secondAud = (useProjectStore.getState().project.mediaClips ?? []).find(
      (c) => c.kind === 'audio',
    )!;
    store.deleteMediaClip(secondAud.id);
    expect((useProjectStore.getState().project.mediaClips ?? []).length).toBe(1);
    expect(useProjectStore.getState().project.mediaClips?.[0].audioDetached).toBe(true);

    store.reattachAudioToVideoClip('vid-1');
    clips = useProjectStore.getState().project.mediaClips ?? [];
    expect(clips[0].audioDetached).toBe(false);
  });

  it('syncs caption animation, position, transform, and keyframes across all project captions without altering spoken words', () => {
    const p = createDefaultProject('Project Caption Sync');
    const words: WordToken[] = [
      { index: 0, start: 0.2, end: 0.9, text: 'Grace', clean: 'grace' },
      { index: 1, start: 2.0, end: 2.8, text: 'Prevails', clean: 'prevails' },
    ];
    p.clips = generateCaptionClipsFromWords(words, { start: 0, end: 4 }, { maxWordsPerClip: 1 });
    expect(p.clips).toHaveLength(2);

    useProjectStore.setState((s) => ({ ...s, project: p }));
    const kf: KeyframePoint[] = [{ id: 'k1', time: 0, value: 0.1, easing: 'ease-out' }];

    useProjectStore.getState().applyStyleToAllCaptions({
      animationStyle: 'shockwave_pop',
      positionY: 28,
      posX: 0.12,
      posY: -0.15,
      scale: 1.35,
      rotation: -6,
      opacity: 0.9,
      keyframes: { posX: kf },
    });

    const synced = useProjectStore.getState().project.clips;
    expect(synced).toHaveLength(2);
    expect(synced[0].payload.type === 'caption' && synced[0].payload.data.text).toBe('Grace');
    expect(synced[1].payload.type === 'caption' && synced[1].payload.data.text).toBe('Prevails');
    for (const c of synced) {
      expect(c.posX).toBe(0.12);
      expect(c.posY).toBe(-0.15);
      expect(c.scale).toBe(1.35);
      expect(c.rotation).toBe(-6);
      expect(c.opacity).toBe(0.9);
      expect(c.keyframes?.posX?.[0].value).toBe(0.1);
      if (c.payload.type === 'caption') {
        expect(c.payload.data.animationStyle).toBe('shockwave_pop');
        expect(c.payload.data.positionY).toBe(28);
      }
    }
  });

  it('links captions to video and audio clips so dragging or splitting moves aligned captions and karaoke words', () => {
    const p = createDefaultProject('Linked Caption Drag');
    p.words = [
      { index: 0, start: 0.5, end: 1.5, text: 'Grace', clean: 'grace' },
      { index: 1, start: 5.0, end: 6.0, text: 'Prevails', clean: 'prevails' },
    ];
    p.mediaClips = [
      {
        id: 'vid-main',
        trackId: 'v1',
        kind: 'video',
        mediaId: 'm-1',
        name: 'Message.mp4',
        timelineStart: 0,
        sourceStart: 0,
        sourceEnd: 10,
        mediaDurationSec: 10,
        audioDetached: false,
      },
    ];
    useProjectStore.setState((s) => ({ ...s, project: p }));

    const store = useProjectStore.getState();
    store.generateCaptionsFromTranscript({ maxWordsPerClip: 1 });
    let caps = useProjectStore.getState().project.clips;
    expect(caps).toHaveLength(2);
    expect(caps[0].linkedMediaClipId).toBe('vid-main');

    // Drag video forward by +4s -> captions + nested wordItems follow
    store.commitMediaClipPosition('vid-main', 4, 'v1');
    caps = useProjectStore.getState().project.clips;
    expect(caps[0].start).toBeCloseTo(4.5, 2);
    expect(caps[1].start).toBeCloseTo(9.0, 2);
    if (caps[0].payload.type === 'caption') {
      expect(caps[0].payload.data.wordItems?.[0].start).toBeCloseTo(4.5, 2);
    }

    // Drag video back to 0s
    store.commitMediaClipPosition('vid-main', 0, 'v1');
    caps = useProjectStore.getState().project.clips;
    expect(caps[0].start).toBeCloseTo(0.5, 2);
    expect(caps[1].start).toBeCloseTo(5.0, 2);

    // Detach audio, then drag the detached audio clip -> captions follow detached audio
    store.detachAudioFromVideoClip('vid-main');
    const aud = (useProjectStore.getState().project.mediaClips ?? []).find((c) => c.kind === 'audio')!;
    store.commitMediaClipPosition(aud.id, 3, 'a1');
    caps = useProjectStore.getState().project.clips;
    expect(caps[0].start).toBeCloseTo(3.5, 2);
    expect(caps[1].start).toBeCloseTo(8.0, 2);

    // Reattach at 3s, move back to 0s, split at 3.5s, then drag only the right piece +2s
    store.reattachAudioToVideoClip('vid-main');
    store.commitMediaClipPosition('vid-main', 0, 'v1');
    store.splitMediaClipAt('vid-main', 3.5);
    const pieces = (useProjectStore.getState().project.mediaClips ?? []).sort(
      (a, b) => a.timelineStart - b.timelineStart,
    );
    expect(pieces).toHaveLength(2);
    store.commitMediaClipPosition(pieces[1].id, 5.5, 'v1');
    caps = useProjectStore.getState().project.clips;
    expect(caps[0].start).toBeCloseTo(0.5, 2); // Left half stayed put
    expect(caps[1].start).toBeCloseTo(7.0, 2); // Right half shifted +2s
  });
});
