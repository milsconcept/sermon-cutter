import { describe, expect, it } from 'vitest';
import { createDefaultProject } from '../../lib/defaults';
import { AUDIO_CARD_SEC, VIDEO_CARD_SEC, runAutoFillSectionF } from '../autoFill';
import type { Project } from '../../types/project';

function baseProject(): Project {
  const p = createDefaultProject('Cards');
  p.clipRange = { start: 0, end: 600 };
  p.clips = [];
  p.cuts = [];
  return p;
}

describe('title / now ministering auto-fill', () => {
  it('audio only: alternates cards that stay up about 30 seconds each', () => {
    const p = baseProject();
    // Old stored defaults (6s / 7s) count as "not chosen"
    p.settings.autoFill = { ...p.settings.autoFill, titleDuration: 6, nowMinisteringDuration: 7 };
    const filled = runAutoFillSectionF(p);
    const cards = filled.filter((c) => c.track === 'title' || c.track === 'nowMinistering');
    expect(cards.length).toBeGreaterThan(10);
    for (const c of cards.slice(0, -1)) expect(c.end - c.start).toBeCloseTo(AUDIO_CARD_SEC, 1);
    expect(cards[0].track).toBe('title');
    expect(cards[1].track).toBe('nowMinistering');
  });

  it('audio only: captions covering the whole sermon do not block the cards', () => {
    const p = baseProject();
    // Back-to-back captions over the full range, like a transcribed sermon
    for (let t = 0; t < 600; t += 2) {
      p.clips.push({
        id: `cap-${t}`,
        track: 'caption',
        start: t,
        end: t + 2,
        status: 'accepted',
        confidence: 1,
        source: 'auto',
        warnings: [],
        payload: { type: 'caption', data: { text: 'word' } },
      } as unknown as Project['clips'][number]);
    }
    // A scripture still blocks its own stretch
    p.clips.push({
      id: 'scr',
      track: 'scripture',
      start: 100,
      end: 140,
      status: 'accepted',
      confidence: 1,
      source: 'auto',
      warnings: [],
      payload: { type: 'scripture', data: { reference: 'John 3:16', text: 'For God so loved' } },
    } as unknown as Project['clips'][number]);
    const filled = runAutoFillSectionF(p);
    const cards = filled.filter((c) => c.track === 'title' || c.track === 'nowMinistering');
    expect(cards.length).toBeGreaterThan(10);
    expect(filled.filter((c) => c.track === 'caption')).toHaveLength(300);
    for (const c of cards) expect(c.end <= 99.5 || c.start >= 140.5).toBe(true);
  });

  it('with video: one title and one now ministering card, no repeats', () => {
    const p = baseProject();
    p.meta = { ...p.meta, speakerMedia: { ...(p.meta.speakerMedia ?? {}), mediaType: 'video' } } as Project['meta'];
    const filled = runAutoFillSectionF(p);
    const titles = filled.filter((c) => c.track === 'title');
    const nms = filled.filter((c) => c.track === 'nowMinistering');
    expect(titles).toHaveLength(1);
    expect(nms).toHaveLength(1);
    expect(titles[0].start).toBe(0);
    expect(titles[0].end - titles[0].start).toBeCloseTo(VIDEO_CARD_SEC, 1);
    expect(nms[0].start).toBeGreaterThanOrEqual(titles[0].end);
  });
});
