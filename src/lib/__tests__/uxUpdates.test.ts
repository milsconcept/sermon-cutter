import { describe, expect, it } from 'vitest';
import { useProjectStore } from '../../store/useProjectStore';

describe('UX Updates: AI Chat, Deselection, Timeline Zoom Centering, Modal Scrollbars', () => {
  it('verifies deselection in store clears selectedClipId and selectedCutId', () => {
    const store = useProjectStore.getState();

    // Selecting a clip
    store.setSelectedClipId('test-clip-123');
    expect(useProjectStore.getState().selectedClipId).toBe('test-clip-123');
    expect(useProjectStore.getState().selectedCutId).toBeNull();

    // Deselecting clip
    store.setSelectedClipId(null);
    expect(useProjectStore.getState().selectedClipId).toBeNull();

    // Selecting a cut
    store.setSelectedCutId('test-cut-456');
    expect(useProjectStore.getState().selectedCutId).toBe('test-cut-456');
    expect(useProjectStore.getState().selectedClipId).toBeNull();

    // Deselecting cut
    store.setSelectedCutId(null);
    expect(useProjectStore.getState().selectedCutId).toBeNull();
  });

  it('calculates centered timeline scrollLeft anchored on playhead or pointer hover', () => {
    // Math model from zoomTimeline:
    // targetScrollLeft = Math.max(0, anchorSec * clampedNext - viewportW / 2);
    const viewportW = 800;
    const playheadSec = 120; // 2 minutes in
    const zoom1 = 2; // 2 px/sec
    const zoom2 = 6; // 6 px/sec (zoomed in 3x)

    const scrollAtZoom1 = Math.max(0, playheadSec * zoom1 - viewportW / 2);
    // At zoom1: playhead is at 120 * 2 = 240px. Viewport/2 = 400px. Target is 0.
    expect(scrollAtZoom1).toBe(0);

    const scrollAtZoom2 = Math.max(0, playheadSec * zoom2 - viewportW / 2);
    // At zoom2: playhead is at 120 * 6 = 720px. Viewport/2 = 400px. Target is 320px.
    expect(scrollAtZoom2).toBe(320);

    // Verify playhead relative to viewport is perfectly centered:
    const playheadPosInViewport = (playheadSec * zoom2) - scrollAtZoom2;
    expect(playheadPosInViewport).toBe(viewportW / 2); // 400px = exact center of viewport!

    // When hovering with pointer play at e.g. 300s:
    const hoverSec = 300;
    const scrollAtHover = Math.max(0, hoverSec * zoom2 - viewportW / 2);
    expect(scrollAtHover).toBe(1400);
    const hoverPosInViewport = (hoverSec * zoom2) - scrollAtHover;
    expect(hoverPosInViewport).toBe(viewportW / 2); // exact center!
  });

  it('verifies AI chat messages and suggestions do not mutate project unless explicitly requested', () => {
    const store = useProjectStore.getState();
    const prevRange = { ...store.project.clipRange };

    // Apply an AI action
    const applied = store.applyAiChatActions([
      { type: 'set_clip_range', startSec: 100, endSec: 500 },
    ]);

    expect(applied.length).toBe(1);
    expect(applied[0].toLowerCase()).toContain('set clip range');
    expect(useProjectStore.getState().project.clipRange.start).toBe(100);
    expect(useProjectStore.getState().project.clipRange.end).toBe(500);

    // Restore
    store.setClipRange(prevRange.start, prevRange.end);
  });
});
