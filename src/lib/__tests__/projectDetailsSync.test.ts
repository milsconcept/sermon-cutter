// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Clip, Project } from '../../types/project';
import { syncCardsWithProjectDetails } from '../projectDetailsSync';

const titleClip = (title: string, subtitle: string, churchName: string): Clip =>
  ({
    id: `t-${subtitle}`,
    track: 'title',
    start: 0,
    end: 5,
    payload: { type: 'title', data: { title, subtitle, churchName, variant: 'intro-full' } },
  }) as unknown as Clip;

const nmClip = (speakerName: string): Clip =>
  ({
    id: `n-${speakerName}`,
    track: 'nowMinistering',
    start: 10,
    end: 15,
    payload: { type: 'nowMinistering', data: { speakerName, label: 'NOW MINISTERING', variant: 'card' } },
  }) as unknown as Clip;

const project = (clips: Clip[], title = 'Door of Mercy', speakerName = 'Pastor A', churchName = 'Home of Champions') =>
  ({ meta: { title, speakerName, brand: { churchName } }, clips }) as unknown as Project;

describe('project details flow into every card', () => {
  it('updates title, church and speaker on every card', () => {
    const p = project([
      titleClip('Back to Base', 'Champions Turf', 'Champions Turf'),
      titleClip('Back to Base', 'Sunday Service', 'Champions Turf'),
      nmClip('Old Name'),
    ]);
    const out = syncCardsWithProjectDetails(p);
    const t0 = out[0].payload.data as { title: string; subtitle: string; churchName: string };
    const t1 = out[1].payload.data as { title: string; subtitle: string; churchName: string };
    expect(t0).toMatchObject({ title: 'Door of Mercy', subtitle: 'Home of Champions', churchName: 'Home of Champions' });
    // A custom subtitle is kept
    expect(t1).toMatchObject({ title: 'Door of Mercy', subtitle: 'Sunday Service', churchName: 'Home of Champions' });
    expect((out[2].payload.data as { speakerName: string }).speakerName).toBe('Pastor A');
  });

  it('returns the same array when everything already matches, and never wipes text with blanks', () => {
    const synced = project([titleClip('Door of Mercy', 'Home of Champions', 'Home of Champions'), nmClip('Pastor A')]);
    expect(syncCardsWithProjectDetails(synced)).toBe(synced.clips);
    const blank = project([titleClip('Back to Base', 'X', 'X'), nmClip('Old')], '', '', '');
    expect(syncCardsWithProjectDetails(blank)).toBe(blank.clips);
  });
});
