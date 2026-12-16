import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ElementsBrowserPanel } from '../components/ElementsBrowserPanel';
import { InspectorPanel } from '../components/InspectorPanel';
import { MediaLibraryPanel } from '../components/MediaLibraryPanel';
import { PreviewStage } from '../components/PreviewStage';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { createDefaultProject } from '../lib/defaults';
import {
  SHAPE_ELEMENT_PRESETS,
  TEXT_ELEMENT_PRESETS,
  createEditorElementClip,
} from '../lib/editorElements';
import { getActivePreviewElements } from '../render/previewElements';
import { renderFrame } from '../render/renderFrame';
import type { Canvas2DContext } from '../render/types';
import { useProjectStore } from '../store/useProjectStore';

function makeCanvasSpy(): Canvas2DContext & { texts: string[] } {
  const texts: string[] = [];
  const noop = () => undefined;
  return {
    texts,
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
    fillText: (text: string) => {
      texts.push(text);
    },
    strokeText: noop,
    measureText: (text: string) => ({ width: text.length * 10 }) as TextMetrics,
    createLinearGradient: () => ({ addColorStop: noop }) as unknown as CanvasGradient,
    createRadialGradient: () => ({ addColorStop: noop }) as unknown as CanvasGradient,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
  } as unknown as Canvas2DContext & { texts: string[] };
}

describe('Workspace UI Streamlining, I/O Shortcuts & 3D Text/Shape Elements', () => {
  beforeEach(() => {
    cleanup();
    const p = createDefaultProject('Editor Polish');
    p.clipRange = { start: 5, end: 90 };
    useProjectStore.setState((s) => ({
      ...s,
      project: p,
      selectedClipId: null,
      selectedCutId: null,
      selectedMediaClipId: null,
      inspectorTab: 'inspector',
      playbackRate: 1,
      playheadSec: 12,
    }));
  });

  it('removes Deepgram & Audio Tools box from MediaLibraryPanel', () => {
    render(createElement(MediaLibraryPanel));
    expect(screen.queryByText(/Deepgram & Audio Tools/i)).toBeNull();
    expect(screen.queryByText(/Transcribe Timeline Edit/i)).toBeNull();
  });

  it('removes Clip Range card and Reels tab from right-side InspectorPanel', () => {
    render(createElement(InspectorPanel, { onSeek: vi.fn() }));
    expect(screen.queryByText(/^Clip Range$/i)).toBeNull();
    expect(screen.queryByText(/Set In = Playhead/i)).toBeNull();
    expect(screen.queryByRole('tab', { name: /Reels/i })).toBeNull();
    expect(screen.getByRole('tab', { name: /Inspector/i })).toBeDefined();
    expect(screen.getByRole('tab', { name: /Captions/i })).toBeDefined();
    expect(screen.getByRole('tab', { name: /Chat/i })).toBeDefined();
  });

  it('places playback timestamp beside transport controls and uses a speed dropdown in PreviewStage', () => {
    const audioRef = { current: null };
    render(
      createElement(PreviewStage, {
        audioRef,
        onSeek: vi.fn(),
        onTogglePlay: vi.fn(),
      }),
    );

    const transportToolbar = screen.getByRole('toolbar', { name: /Playback transport/i });
    const transportDeck = transportToolbar.parentElement!;
    const timecodeEl = screen.getByLabelText('Playback timecode');
    expect(transportDeck.contains(timecodeEl)).toBe(true);

    const speedSelect = screen.getByRole('combobox', { name: /Playback speed/i }) as HTMLSelectElement;
    expect(speedSelect.tagName).toBe('SELECT');
    expect(speedSelect.value).toBe('1');
    fireEvent.change(speedSelect, { target: { value: '1.5' } });
    expect(useProjectStore.getState().playbackRate).toBe(1.5);
  });

  it('triggers I and O Clip Range shortcuts while ignoring text inputs', () => {
    const onSetClipIn = vi.fn();
    const onSetClipOut = vi.fn();
    function ShortcutHarness() {
      useKeyboardShortcuts({
        words: [],
        playheadSec: 12,
        isPlaying: false,
        playbackRate: 1,
        selectedClipId: null,
        onTogglePlay: vi.fn(),
        onSetPlaying: vi.fn(),
        onSetPlaybackRate: vi.fn(),
        onSeek: vi.fn(),
        onUndo: vi.fn(),
        onRedo: vi.fn(),
        onSplitClip: vi.fn(),
        onDeleteClip: vi.fn(),
        onSetClipIn,
        onSetClipOut,
        onOpenShortcuts: vi.fn(),
      });
      return createElement(
        'div',
        null,
        createElement('input', { type: 'text', 'aria-label': 'text-field' }),
        createElement('input', { type: 'range', 'aria-label': 'seek-slider' }),
      );
    }
    render(createElement(ShortcutHarness));
    fireEvent.keyDown(window, { key: 'i' });
    fireEvent.keyDown(window, { key: 'o' });
    expect(onSetClipIn).toHaveBeenCalledTimes(1);
    expect(onSetClipOut).toHaveBeenCalledTimes(1);

    const rangeEl = screen.getByLabelText('seek-slider');
    fireEvent.keyDown(rangeEl, { key: 'i' });
    expect(onSetClipIn).toHaveBeenCalledTimes(2);

    const inputEl = screen.getByLabelText('text-field');
    fireEvent.keyDown(inputEl, { key: 'i' });
    expect(onSetClipIn).toHaveBeenCalledTimes(2);
  });

  it('creates, previews, hit-tests, and renders all 2D/3D text presets and shape elements cleanly', () => {
    render(createElement(ElementsBrowserPanel));

    fireEvent.click(screen.getByRole('button', { name: 'Add 3D Gold Block Title' }));
    fireEvent.click(screen.getByRole('button', { name: /Pointer Arrow/i }));

    const clipsAfterAdd = useProjectStore.getState().project.clips;
    expect(clipsAfterAdd.some((c) => c.track === 'text' && c.payload.type === 'text')).toBe(true);
    expect(clipsAfterAdd.some((c) => c.track === 'shape' && c.payload.type === 'shape')).toBe(true);

    // Every single Text/3D preset and Shape/UI element renders cleanly without throwing and stays pickable
    for (const tp of TEXT_ELEMENT_PRESETS) {
      const p = createDefaultProject('Text Render Check');
      const clip = createEditorElementClip({
        kind: 'text',
        presetId: tp.id,
        startSec: 0,
        endSec: 5,
        trackId: 'v2',
        project: p,
      });
      p.clips = [clip];
      const ctx = makeCanvasSpy();
      renderFrame(ctx, 1.2, p, { width: 1080, height: 1920, aspectRatio: '9:16' });
      expect(ctx.texts.some((t) => t.length > 0)).toBe(true);
      const els = getActivePreviewElements(1.2, p, 1080, 1920);
      expect(els.some((e) => e.id === clip.id && e.sublabel === 'TEXT')).toBe(true);
    }

    for (const sp of SHAPE_ELEMENT_PRESETS) {
      const p = createDefaultProject('Shape Render Check');
      const clip = createEditorElementClip({
        kind: 'shape',
        presetId: sp.id,
        startSec: 0,
        endSec: 5,
        trackId: 'v2',
        project: p,
      });
      p.clips = [clip];
      const ctx = makeCanvasSpy();
      renderFrame(ctx, 1.2, p, { width: 1920, height: 1080, aspectRatio: '16:9' });
      const els = getActivePreviewElements(1.2, p, 1920, 1080);
      expect(els.some((e) => e.id === clip.id && e.sublabel === 'SHAPE')).toBe(true);
    }
  });
});
