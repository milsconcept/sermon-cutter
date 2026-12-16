/**
 * @vitest-environment jsdom
 */
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createDefaultProject } from '../lib/defaults';
import { resolveAspectDimensions } from '../lib/aspect';
import { resolveExportDimensions } from '../export/mp4Exporter';
import { SHAPE_ELEMENT_PRESETS, createEditorElementClip } from '../lib/editorElements';
import { shapeTemplate } from '../render/templates/shapeTemplate';
import { buildEffectiveTimelineTranscript } from '../lib/timelineTranscript';
import { resolveSubprojectAtOffset } from '../lib/subprojects';
import {
  buildAutoHumanMaskKey,
  clearAutoHumanMasksForClip,
  getNearestCachedAutoHumanMask,
  putCachedAutoHumanMask,
} from '../vision/maskCache';
import { buildFollowPromptStrokesFromAlpha } from '../vision/aiVisionEngine';
import { applyClipMaskToCanvas } from '../vision/maskRenderer';
import { useProjectStore } from '../store/useProjectStore';
import { PreviewStage } from '../components/PreviewStage';
import { InspectorPanel } from '../components/InspectorPanel';
import { SettingsDialog } from '../components/SettingsDialog';
import { AnalysisDialog } from '../components/AnalysisDialog';
import { MediaLibraryPanel } from '../components/MediaLibraryPanel';
import { Timeline } from '../components/Timeline';
import { TranscriptPanel } from '../components/TranscriptPanel';
import { TrackingAndMaskInspector } from '../components/TrackingAndMaskInspector';

function createMockCtx() {
  const calls: string[] = [];
  const ctx = {
    canvas: { width: 1920, height: 1080 },
    save: vi.fn(() => calls.push('save')),
    restore: vi.fn(() => calls.push('restore')),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(() => calls.push('beginPath')),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    arcTo: vi.fn(),
    ellipse: vi.fn(),
    quadraticCurveTo: vi.fn(),
    fill: vi.fn(() => calls.push('fill')),
    stroke: vi.fn(() => calls.push('stroke')),
    fillText: vi.fn(),
    measureText: vi.fn((t: string) => ({ width: t.length * 10 })),
    translate: vi.fn(),
    scale: vi.fn(),
    rotate: vi.fn(),
    setTransform: vi.fn(),
    drawImage: vi.fn(() => calls.push('drawImage')),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '#fff',
    strokeStyle: '#fff',
    font: '',
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

describe('Workspace Redesign, Subprojects, Multi-Clip Transcript & AI Mask Tracking', () => {
  beforeEach(() => {
    cleanup();
    clearAutoHumanMasksForClip();
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
        this.removeAttribute('open');
      };
    }
    if (!Element.prototype.scrollTo) {
      Element.prototype.scrollTo = vi.fn();
    }
    const proj = createDefaultProject('Sunday Service');
    useProjectStore.setState({
      project: proj,
      initialized: true,
      aspectRatio: '16:9',
      customAspectSize: { width: 1920, height: 1080 },
      editorMode: 'sermon',
      inspectorTab: 'inspector',
      openSubprojectIds: [],
      activeSubprojectId: null,
      selectedClipId: null,
      selectedMediaClipId: null,
      selectedCutId: null,
    });
  });

  it('supports 16:9, 9:16, 1:1, 4:3, and clamped even custom aspect ratios across preview and export', () => {
    expect(resolveAspectDimensions('4:3')).toEqual({ w: 1440, h: 1080 });
    expect(resolveAspectDimensions('custom', { width: 1351, height: 901 })).toEqual({
      w: 1352,
      h: 902,
    });
    expect(resolveExportDimensions('1080p', '4:3')).toEqual({
      width: 1440,
      height: 1080,
      aspect: '4:3',
    });
    expect(resolveExportDimensions('720p', 'custom', { width: 1600, height: 1200 })).toEqual({
      width: 960,
      height: 720,
      aspect: 'custom',
    });

    const audioRef = { current: null };
    render(
      createElement(PreviewStage, {
        audioRef,
        onSeek: vi.fn(),
        onTogglePlay: vi.fn(),
      }),
    );

    const select = screen.getByLabelText('Aspect ratio') as HTMLSelectElement;
    expect(select).toBeDefined();
    expect(Array.from(select.options).map((o) => o.value)).toEqual([
      '16:9',
      '9:16',
      '1:1',
      '4:3',
      'custom',
    ]);

    fireEvent.change(select, { target: { value: 'custom' } });
    expect(useProjectStore.getState().aspectRatio).toBe('custom');
    const wInput = screen.getByLabelText('Custom width') as HTMLInputElement;
    const hInput = screen.getByLabelText('Custom height') as HTMLInputElement;
    fireEvent.change(wInput, { target: { value: '1280' } });
    fireEvent.change(hInput, { target: { value: '960' } });
    expect(useProjectStore.getState().customAspectSize).toEqual({ width: 1280, height: 960 });
  });

  it('moves Overlay Tags Visibility to Settings, Auto-Fill to AnalysisDialog, and cleans Inspector Overview', () => {
    render(createElement(InspectorPanel, { onSeek: vi.fn() }));
    expect(screen.queryByText(/Overlay Tags Visibility/i)).toBeNull();
    expect(screen.queryByText(/Word-Synced Captions/i)).toBeNull();
    expect(screen.queryByText(/Run Offline Scan/i)).toBeNull();
    expect(screen.queryByText(/Auto-Fill Title & Now Ministering/i)).toBeNull();
    cleanup();

    render(createElement(SettingsDialog, { open: true, onClose: vi.fn() }));
    expect(screen.getByText(/Overlay Tags Visibility/i)).toBeDefined();
    expect(screen.getByLabelText(/Institution Tag/i)).toBeDefined();
    expect(screen.getByLabelText(/Shapes & Graphics/i)).toBeDefined();
    cleanup();

    render(
      createElement(AnalysisDialog, {
        open: true,
        onClose: vi.fn(),
        onRunOffline: vi.fn().mockResolvedValue(undefined),
        onAutoFill: vi.fn(),
        onRunLlm: vi.fn().mockResolvedValue(undefined),
      }),
    );
    expect(screen.getByRole('button', { name: /Auto-Fill Title & Now Ministering/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /^Run Offline Scan$/i })).toBeDefined();
  });

  it('hides Color Grading on Shape & Text elements, removes duplicate Back/Apply buttons, and renders regular shapes', () => {
    const p = useProjectStore.getState().project;
    const shapeClip = createEditorElementClip({
      kind: 'shape',
      presetId: 'pentagon',
      startSec: 2,
      project: p,
    });
    const textClip = createEditorElementClip({
      kind: 'text',
      presetId: 'plain-clean',
      startSec: 2,
      project: p,
    });
    const capClip = {
      ...textClip,
      id: 'cap-1',
      track: 'caption' as const,
      payload: {
        type: 'caption' as const,
        data: {
          text: 'Hello',
          animationStyle: 'none' as const,
          fontFamily: 'DM Sans',
          fontSize: 44,
          fontWeight: 700 as const,
          textColor: '#fff',
          activeWordColor: '#FF6B2B',
          backgroundColor: '#000',
          backgroundOpacity: 0,
          strokeColor: '#000',
          strokeWidth: 0,
          opacity: 1,
          blendMode: 'source-over' as const,
          positionY: 80,
          maxWordsPerLine: 5,
          uppercase: false,
        },
      },
    };
    useProjectStore.setState({
      project: { ...p, clips: [shapeClip, textClip, capClip] },
      selectedClipId: shapeClip.id,
      inspectorTab: 'inspector',
    });

    render(createElement(InspectorPanel, { onSeek: vi.fn() }));
    expect(screen.queryByText(/Color Grading & Look/i)).toBeNull();
    expect(screen.queryByText(/Back to Range & Suggestions/i)).toBeNull();

    useProjectStore.setState({ selectedClipId: capClip.id });
    expect(screen.queryByText(/Color Grading & Look/i)).toBeNull();
    expect(
      screen.queryByRole('button', { name: /Apply Position, Transform & Keyframes to All Captions/i }),
    ).toBeNull();

    // Verify regular shape presets & template drawing
    const ids = new Set(SHAPE_ELEMENT_PRESETS.map((s) => s.id));
    for (const req of ['square', 'oval', 'outline-box', 'triangle', 'diamond', 'pentagon', 'hexagon', 'left-arrow']) {
      expect(ids.has(req as never)).toBe(true);
    }
    const { ctx, calls } = createMockCtx();
    for (const preset of SHAPE_ELEMENT_PRESETS) {
      calls.length = 0;
      shapeTemplate.draw(ctx, 1, 5, preset.defaultData, {
        width: 1920,
        height: 1080,
        aspectRatio: '16:9',
        transparentOnly: false,
        includeBrollInTransparent: false,
        brand: p.meta.brand,
        words: [],
        cuts: [],
        clipRange: { start: 0, end: 60 },
        currentTimeSec: 1,
        mediaAssets: {},
        speakerMediaRef: null,
        showChurchWatermark: true,
      });
      expect(calls.length).toBeGreaterThan(0);
    }
  });

  it('renders square Media Library grid cards with hover filename + right-aligned Import & right-click context menus', () => {
    const p = useProjectStore.getState().project;
    useProjectStore.setState({
      project: {
        ...p,
        mediaLibrary: [
          {
            id: 'm1',
            kind: 'video',
            name: 'Very Long Sermon Clip Filename For Hover Tooltip.mp4',
            blobRef: 'blob-1',
            mimeType: 'video/mp4',
            fileSize: 2048000,
            durationSec: 45,
            addedAt: Date.now(),
          },
        ],
      },
    });

    render(createElement(MediaLibraryPanel));
    expect(screen.queryByText(/Import Videos, Audio, Images & Transcripts/i)).toBeNull();
    expect(screen.getByText(/^Import$/i)).toBeDefined();
    expect(screen.getByTitle(/Very Long Sermon Clip Filename For Hover Tooltip\.mp4/i)).toBeDefined();
    expect(screen.getByRole('button', { name: /Transcribe/i })).toBeDefined();

    // Right-click opens built-in context menu
    const card = screen.getByTitle(/Very Long Sermon Clip Filename For Hover Tooltip\.mp4/i);
    fireEvent.contextMenu(card);
    expect(screen.getByRole('menu')).toBeDefined();
    expect(screen.getByRole('menuitem', { name: /Place at Playhead/i })).toBeDefined();
    expect(screen.getByRole('menuitem', { name: /Remove from Library/i })).toBeDefined();
  });

  it('keeps saved Reels usable as Media Library Subprojects with clickable tabs, without a Reels tab', () => {
    const p = useProjectStore.getState().project;
    const baseWords = [
      { index: 0, start: 10, end: 11, text: 'Grace', clean: 'grace' },
      { index: 1, start: 11, end: 12, text: 'prevails', clean: 'prevails' },
    ];
    useProjectStore.setState({
      project: {
        ...p,
        words: baseWords,
      },
    });

    const subs = useProjectStore.getState().saveReelsAsSubprojects([
      {
        id: 'reel-1',
        title: 'Sunday Highlight Hook',
        pillar: 'sermon',
        caption: 'Grace prevails',
        segments: [
          {
            id: 'seg-1',
            role: 'hook',
            sourceStart: 10,
            sourceEnd: 12.5,
            quoteText: 'Grace prevails',
          },
        ],
        totalDurationSec: 2.5,
        createdAt: Date.now(),
      },
    ]);

    expect(subs).toHaveLength(1);
    expect(useProjectStore.getState().editorMode).toBe('sermon');
    const libSub = useProjectStore
      .getState()
      .project.mediaLibrary?.find((m) => m.kind === 'subproject');
    expect(libSub?.subprojectId).toBe(subs[0].id);

    // Drag onto Main Timeline & cut/resolve offset cleanly
    useProjectStore.getState().placeMediaOnTimeline(libSub!.id, { timelineStart: 5 });
    const placedMc = useProjectStore
      .getState()
      .project.mediaClips?.find((m) => m.kind === 'subproject');
    expect(placedMc).toBeDefined();
    expect(placedMc?.timelineStart).toBe(5);
    const resolved = resolveSubprojectAtOffset(useProjectStore.getState().project, subs[0].id, 1);
    expect(resolved?.sourceSec).toBeCloseTo(11, 2);

    // Subproject tabs open & close cleanly
    useProjectStore.getState().openSubprojectTab(subs[0].id);
    expect(useProjectStore.getState().editorMode).toBe('reel');
    expect(useProjectStore.getState().openSubprojectIds).toContain(subs[0].id);

    // Timeline toolbar has With Cuts and Original; the Reels tab was removed
    render(
      createElement(Timeline, {
        onSeek: vi.fn(),
        onAddManualClip: vi.fn(),
      }),
    );
    expect(screen.getByRole('button', { name: /^With Cuts$/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /^Original$/i })).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Reels/i })).toBeNull();
  });

  it('dynamically syncs Transcript tab text & times across moved, split, and trimmed transcribed clips', () => {
    const p = useProjectStore.getState().project;
    useProjectStore.setState({
      project: {
        ...p,
        mediaLibrary: [
          {
            id: 'vid-a',
            kind: 'video',
            name: 'ClipA.mp4',
            blobRef: 'b-a',
            mimeType: 'video/mp4',
            fileSize: 1000,
            durationSec: 10,
            addedAt: 1,
            transcript: {
              wordCount: 2,
              durationSec: 10,
              words: [
                { index: 0, start: 1, end: 2, text: 'Alpha', clean: 'alpha' },
                { index: 1, start: 6, end: 7, text: 'Beta', clean: 'beta' },
              ],
              lines: [],
              transcribedAt: 1,
            },
          },
          {
            id: 'vid-b',
            kind: 'video',
            name: 'ClipB.mp4',
            blobRef: 'b-b',
            mimeType: 'video/mp4',
            fileSize: 1000,
            durationSec: 8,
            addedAt: 2,
            transcript: {
              wordCount: 2,
              durationSec: 8,
              words: [
                { index: 0, start: 1, end: 2, text: 'Gamma', clean: 'gamma' },
                { index: 1, start: 3, end: 4, text: 'Delta', clean: 'delta' },
              ],
              lines: [],
              transcribedAt: 2,
            },
          },
        ],
      },
    });

    // Place Clip B at 0s, Place Clip A at 12s
    useProjectStore.getState().placeMediaOnTimeline('vid-b', { timelineStart: 0 });
    useProjectStore.getState().placeMediaOnTimeline('vid-a', { timelineStart: 12 });

    const mcA = useProjectStore.getState().project.mediaClips!.find((m) => m.mediaId === 'vid-a')!;
    // Trim first 4 seconds off Clip A ("Alpha" at source 1-2s is trimmed out, "Beta" shifts left!)
    useProjectStore.getState().trimMediaClipEdge(mcA.id, 'start', 16, true);

    const effective = buildEffectiveTimelineTranscript(useProjectStore.getState().project);
    expect(effective.syncedFromTimeline).toBe(true);
    expect(effective.words.map((w) => w.text)).toEqual(['Gamma', 'Delta', 'Beta']);
    expect(effective.words[0].start).toBeCloseTo(1, 2);
    expect(effective.words[2].start).toBeCloseTo(18, 2);

    render(
      createElement(TranscriptPanel, {
        onSeek: vi.fn(),
        onAddSelectionClip: vi.fn(),
      }),
    );
    expect(screen.getByText(/Timeline Sync/i)).toBeDefined();
    expect(screen.getByText(/Gamma/)).toBeDefined();
    expect(screen.getByText(/Beta/)).toBeDefined();
    expect(screen.queryByText(/Alpha/)).toBeNull();
  });

  it('tracks silhouette prompts across movement/turns and resolves dynamic per-frame masks for both human & object AI masking', () => {
    // 1. Verify frame-to-frame prompt propagation shifts interior pixels onto new location & wraps negative guard points
    const w = 100;
    const h = 100;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 30; y < 70; y++) {
      for (let x = 20; x < 50; x++) {
        rgba[(y * w + x) * 4 + 3] = 255;
      }
    }
    const strokes = buildFollowPromptStrokesFromAlpha(
      rgba,
      w,
      h,
      { cx: 0.35, cy: 0.5, w: 0.3, h: 0.4 },
      { cx: 0.7, cy: 0.52, w: 0.32, h: 0.42 },
    );
    const pos = strokes.find((s) => s.isPositive)!;
    const neg = strokes.find((s) => !s.isPositive)!;
    expect(pos.points.length).toBeGreaterThan(2);
    expect(pos.points.every((pt) => pt.x > 0.5)).toBe(true);
    expect(neg.points.length).toBe(4);

    // 2. Verify mask cache isolates 'subject' dynamic canvases per timestamp and resolves via getNearestCachedAutoHumanMask
    const cFake = document.createElement('canvas');
    cFake.width = 64;
    cFake.height = 64;
    putCachedAutoHumanMask(
      buildAutoHumanMaskKey('clip-subj', Math.round(5.0 * 15), 0.5, '16:9', 'subject'),
      cFake,
    );
    const hit = getNearestCachedAutoHumanMask(
      'clip-subj',
      Math.round(5.2 * 15),
      45,
      'subject',
    );
    expect(hit).toBe(cFake);

    // 3. Verify applyClipMaskToCanvas draws cached per-frame subject mask dynamically
    const { ctx, calls } = createMockCtx();
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 64,
          height: 64,
          getContext: () => ctx,
        } as unknown as HTMLCanvasElement;
      }
      return document.createElement(tag);
    });
    const drew = applyClipMaskToCanvas(
      ctx,
      640,
      360,
      {
        enabled: true,
        mode: 'ai-subject-brush',
        shape: { cx: 0.5, cy: 0.5, w: 0.4, h: 0.5 },
        featherPx: 0,
        expansionPx: 0,
        invert: false,
      },
      { clipId: 'clip-subj', localSec: 5.1, timelineSec: 5.1, aspectRatio: '16:9' },
    );
    vi.restoreAllMocks();
    expect(drew).toBe(true);
    expect(calls).toContain('drawImage');

    // 4. Verify Subject AI inspector renders human & object click buttons plus Scan & Follow Whole Clip
    const proj = useProjectStore.getState().project;
    useProjectStore.setState({
      project: {
        ...proj,
        mediaClips: [
          {
            id: 'mc-subj',
            trackId: 'v1',
            kind: 'video',
            mediaId: 'm1',
            name: 'Stage.mp4',
            timelineStart: 0,
            sourceStart: 0,
            sourceEnd: 10,
            mediaDurationSec: 10,
            mask: {
              enabled: true,
              mode: 'ai-subject-brush',
              brushMaskDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
              shape: { cx: 0.5, cy: 0.5, w: 0.4, h: 0.4 },
              featherPx: 0,
              expansionPx: 0,
              invert: false,
            },
          },
        ],
      },
    });
    render(
      createElement(TrackingAndMaskInspector, {
        kind: 'video',
        elementId: 'mc-subj',
        element: useProjectStore.getState().project.mediaClips![0],
        onPatch: vi.fn(),
      }),
    );
    expect(screen.getByRole('button', { name: /Scan & Follow Whole Clip/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /Detect Human to Mask/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /Detect Object to Mask/i })).toBeDefined();
  });
});
