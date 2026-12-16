import { describe, expect, it } from 'vitest';
import { useProjectStore } from '../store/useProjectStore';
import type { Clip } from '../types/project';

const clip = (id: string, track: Clip['track'], start: number, end: number, trackId?: string): Clip =>
  ({
    id,
    track,
    trackId,
    start,
    end,
    status: 'accepted',
    confidence: 1,
    source: 'auto',
    warnings: [],
    payload: track === 'caption' ? { type: 'caption', data: { text: 'hi' } } : { type: 'scripture', data: { reference: 'John 3:16', text: 'x' } },
  }) as unknown as Clip;

describe('analysis results keep one layer per track', () => {
  it('moves graphics that land on the caption track to their own track straight away', () => {
    const store = useProjectStore.getState();
    const captions = [clip('c1', 'caption', 0, 5, 'v1'), clip('c2', 'caption', 5, 10, 'v1')];
    // Analysis output: no track chosen, overlapping the captions
    store.setAllClips([...captions, clip('s1', 'scripture', 2, 6)]);
    const { clips, tracks } = useProjectStore.getState().project;
    const s1 = clips.find((c) => c.id === 's1')!;
    const c1 = clips.find((c) => c.id === 'c1')!;
    expect(c1.trackId).toBe('v1');
    expect(s1.trackId).toBeTruthy();
    expect(s1.trackId).not.toBe('v1');
    expect((tracks ?? []).some((t) => t.id === s1.trackId && t.kind === 'visual')).toBe(true);
  });
});
