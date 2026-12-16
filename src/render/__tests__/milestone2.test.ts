import { describe, expect, it } from 'vitest';
import { createDefaultProject } from '../../lib/defaults';
import { clipEnvelope } from '../easing';
import { getScriptureDisplayIntervals, renderFrame } from '../renderFrame';
import { paginateScripture } from '../templates/scriptureTemplate';
import type { Clip, ScripturePayload } from '../../types/project';

function createRecordingCanvasContext() {
  const ops: string[] = [];
  const gradientStub = { addColorStop: () => undefined };
  const ctx = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: () => ops.push('save'),
    restore: () => ops.push('restore'),
    clearRect: (...args: number[]) => ops.push(`clear:${args.join(',')}`),
    fillRect: (...args: number[]) => ops.push(`fillRect:${args.map((n) => n.toFixed(1)).join(',')}`),
    fillText: (t: string, x: number, y: number) =>
      ops.push(`fillText:${t}@${x.toFixed(1)},${y.toFixed(1)}`),
    measureText: (t: string) => ({ width: t.length * 10 }),
    createLinearGradient: () => gradientStub,
    createRadialGradient: () => gradientStub,
    beginPath: () => ops.push('beginPath'),
    moveTo: () => undefined,
    lineTo: () => undefined,
    arcTo: () => undefined,
    arc: () => undefined,
    closePath: () => undefined,
    fill: () => ops.push('fill'),
    stroke: () => ops.push('stroke'),
    translate: (x: number, y: number) => ops.push(`translate:${x.toFixed(1)},${y.toFixed(1)}`),
    clip: () => ops.push('clip'),
    rect: () => undefined,
    scale: () => undefined,
    setLineDash: () => undefined,
    rotate: () => undefined,
    quadraticCurveTo: () => undefined,
    bezierCurveTo: () => undefined,
    ellipse: () => undefined,
    strokeText: () => undefined,
    drawImage: () => ops.push('drawImage'),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, ops };
}

describe('Milestone 2: Deterministic Renderer & Scripture Pagination', () => {
  it('produces identical deterministic draw calls when seeking forwards and backwards', () => {
    const project = createDefaultProject('Test');
    project.clipRange = { start: 0, end: 120 };
    project.clips.push({
      id: 't1',
      track: 'title',
      start: 0,
      end: 6,
      status: 'accepted',
      confidence: 1,
      source: 'manual',
      warnings: [],
      payload: {
        type: 'title',
        data: {
          title: 'Back to Base',
          subtitle: 'Sunday Service',
          churchName: 'Champions Turf',
          variant: 'intro-full',
          blendMode: 'difference',
          trackingAmplitude: 16,
        },
      },
    });

    const first = createRecordingCanvasContext();
    renderFrame(first.ctx, 1.25, project, {
      width: 1920,
      height: 1080,
      aspectRatio: '16:9',
    });

    // Seek forward, then jump right back to 1.25s
    const mid = createRecordingCanvasContext();
    renderFrame(mid.ctx, 4.5, project, {
      width: 1920,
      height: 1080,
      aspectRatio: '16:9',
    });

    const repeat = createRecordingCanvasContext();
    renderFrame(repeat.ctx, 1.25, project, {
      width: 1920,
      height: 1080,
      aspectRatio: '16:9',
    });

    expect(first.ops).toEqual(repeat.ops);
    // Theme-pack title (default Poster pack) draws the title text
    expect(first.ops.some((op) => op.startsWith('fillText:') && /base/i.test(op))).toBe(true);

    // Also verify deterministic draw calls for Bento Grid Now Ministering and Klickpin Quote
    project.clips.push(
      {
        id: 'nm-1',
        track: 'nowMinistering',
        start: 10,
        end: 18,
        status: 'accepted',
        confidence: 1,
        source: 'manual',
        warnings: [],
        payload: {
          type: 'nowMinistering',
          data: {
            speakerName: 'Pastor Afolarin Odidiomo',
            label: 'Now Ministering',
            variant: 'card',
            blendMode: 'source-over',
            trackingAmplitude: 10,
          },
        },
      },
      {
        id: 'p-1',
        track: 'punchline',
        start: 20,
        end: 26,
        status: 'accepted',
        confidence: 1,
        source: 'manual',
        warnings: [],
        payload: {
          type: 'punchline',
          data: {
            displayText: 'Every setback has an expiration date.',
            score: 5,
            star: true,
            variant: 'gradient-blend-expand',
            placement: 'fullscreen',
            startWord: 0,
            endWord: 0,
            blendMode: 'difference',
            trackingAmplitude: 14,
          },
        },
      },
    );

    const nmA = createRecordingCanvasContext();
    const nmB = createRecordingCanvasContext();
    renderFrame(nmA.ctx, 11.4, project, { width: 1920, height: 1080, aspectRatio: '16:9' });
    renderFrame(nmB.ctx, 11.4, project, { width: 1920, height: 1080, aspectRatio: '16:9' });
    expect(nmA.ops).toEqual(nmB.ops);
    // Theme-pack speaker card draws the preacher's name
    expect(nmA.ops.some((op) => op.startsWith('fillText:') && /odidiomo/i.test(op))).toBe(true);

    const qA = createRecordingCanvasContext();
    const qB = createRecordingCanvasContext();
    renderFrame(qA.ctx, 21.8, project, { width: 1920, height: 1080, aspectRatio: '16:9' });
    renderFrame(qB.ctx, 21.8, project, { width: 1920, height: 1080, aspectRatio: '16:9' });
    expect(qA.ops).toEqual(qB.ops);
    expect(qA.ops.some((op) => op.startsWith('fillText:Key quote@'))).toBe(true);
  });

  it('paginates scripture texts >50 words across verse timing boundaries and bridges <6s pauses', () => {
    const payload: ScripturePayload = {
      reference: 'John 1:1–5',
      book: 'John',
      chapter: 1,
      verseStart: 1,
      verseEnd: 5,
      version: 'KJV',
      namedAtWordIndex: 0,
      namedAtTime: 100,
      readSpans: [
        {
          startWord: 10,
          endWord: 30,
          startTime: 110,
          endTime: 120,
          verses: [
            { verse: 1, startWord: 10, endWord: 20, startTime: 110, endTime: 115 },
            { verse: 2, startWord: 21, endWord: 30, startTime: 115, endTime: 120 },
          ],
        },
        {
          startWord: 35,
          endWord: 55,
          startTime: 124, // 4s gap (< 6s -> should bridge)
          endTime: 132,
          verses: [{ verse: 3, startWord: 35, endWord: 55, startTime: 124, endTime: 132 }],
        },
        {
          startWord: 80,
          endWord: 100,
          startTime: 145, // 13s gap (>= 6s -> separate card appearance)
          endTime: 155,
          verses: [{ verse: 4, startWord: 80, endWord: 100, startTime: 145, endTime: 155 }],
        },
      ],
      callbacks: [],
      kind: 'read',
      textSource: 'kjv',
      kjvText: 'dummy',
      spokenText: 'dummy',
      manualText: '',
      versesList: [
        { verse: 1, text: 'In the beginning was the Word, and the Word was with God, and the Word was God. '.repeat(2) },
        { verse: 2, text: 'The same was in the beginning with God. '.repeat(2) },
        { verse: 3, text: 'All things were made by him; and without him was not any thing made that was made. '.repeat(2) },
        { verse: 4, text: 'In him was life; and the life was the light of men. '.repeat(2) },
      ],
      mismatchScore: 0,
      wordSync: true,
      misattribution: null,
      namedWithoutReading: false,
      blendMode: 'difference',
      trackingAmplitude: 10,
    };

    const pages = paginateScripture(payload, 110, 45);
    expect(pages.length).toBeGreaterThan(1);
    for (const pg of pages) {
      expect(pg.wordCount).toBeLessThanOrEqual(65);
    }

    const clip: Clip = {
      id: 'sc-1',
      track: 'scripture',
      start: 110,
      end: 155.8,
      status: 'accepted',
      confidence: 0.95,
      source: 'auto',
      warnings: [],
      payload: { type: 'scripture', data: payload },
    };

    const windows = getScriptureDisplayIntervals(clip, payload);
    expect(windows.length).toBe(2);
    expect(windows[0].start).toBe(110);
    expect(windows[0].end).toBeCloseTo(132.8, 2);
    expect(windows[1].start).toBe(145);

    // Verify renderFrame keeps Scripture visible continuously during pause gap (138s holds Page 2 / v.3 'made') AND extended tail (175s holds final page 'light')
    const project = createDefaultProject('Continuous Scripture');
    project.clipRange = { start: 100, end: 200 };
    project.clips.push({ ...clip, end: 180 });

    const duringGap = createRecordingCanvasContext();
    renderFrame(duringGap.ctx, 138, project, {
      width: 1920,
      height: 1080,
      aspectRatio: '16:9',
      transparentOnly: true,
    });
    expect(duringGap.ops.some((op) => op.startsWith('fillText:made@'))).toBe(true);

    const duringExtendedTail = createRecordingCanvasContext();
    renderFrame(duringExtendedTail.ctx, 175, project, {
      width: 1920,
      height: 1080,
      aspectRatio: '16:9',
      transparentOnly: true,
    });
    expect(duringExtendedTail.ops.some((op) => op.startsWith('fillText:light@'))).toBe(true);
    expect(duringExtendedTail.ops.some((op) => op.startsWith('fillText:John 1:1–5'))).toBe(true);
  });

  it('keeps punchline text entrance identical when extended on timeline and exports entire transparent composite', () => {
    // 1. Zero in/out duration in clipEnvelope never produces NaN
    expect(clipEnvelope(0, 5, 0, 0)).toEqual({
      inProgress: 1,
      outProgress: 1,
      alpha: 1,
    });

    // 2. Extending punchline clip tail from 5s to 30s leaves reveal draw calls at t = 0.8s identical
    const shortProj = createDefaultProject('Short');
    shortProj.clipRange = { start: 0, end: 40 };
    shortProj.clips.push({
      id: 'p-fixed',
      track: 'punchline',
      start: 10,
      end: 15,
      status: 'accepted',
      confidence: 1,
      source: 'manual',
      warnings: [],
      payload: {
        type: 'punchline',
        data: {
          displayText: 'Grace builds what effort cannot.',
          score: 5,
          star: true,
          variant: 'gradient-blend-expand',
          placement: 'fullscreen',
          startWord: 0,
          endWord: 0,
          blendMode: 'source-over',
          trackingAmplitude: 12,
          animInSec: 0.4,
          animOutSec: 0.4,
          textInSec: 1.5,
          textDelaySec: 0.2,
        },
      },
    });

    const longProj = createDefaultProject('Long');
    longProj.clipRange = { start: 0, end: 40 };
    longProj.clips.push({
      ...shortProj.clips[0],
      end: 38,
    });

    const shortCtx = createRecordingCanvasContext();
    const longCtx = createRecordingCanvasContext();
    renderFrame(shortCtx.ctx, 10.8, shortProj, {
      width: 1920,
      height: 1080,
      aspectRatio: '16:9',
      transparentOnly: true,
    });
    renderFrame(longCtx.ctx, 10.8, longProj, {
      width: 1920,
      height: 1080,
      aspectRatio: '16:9',
      transparentOnly: true,
    });
    expect(shortCtx.ops).toEqual(longCtx.ops);

    // Setting textDelaySec = 2.0 holds punchline quote text until t >= 2.0
    const delayedProj = createDefaultProject('Delayed');
    delayedProj.clipRange = { start: 0, end: 40 };
    delayedProj.clips.push({
      ...shortProj.clips[0],
      payload: {
        type: 'punchline',
        data: {
          ...(shortProj.clips[0].payload as Extract<Clip['payload'], { type: 'punchline' }>).data,
          textDelaySec: 2.0,
        },
      },
    });
    const beforeDelayCtx = createRecordingCanvasContext();
    renderFrame(beforeDelayCtx.ctx, 11.0, delayedProj, {
      width: 1920,
      height: 1080,
      aspectRatio: '16:9',
      transparentOnly: true,
    });
    expect(beforeDelayCtx.ops.some((op) => op.startsWith('fillText:GRACE'))).toBe(false);

    // 3. Entire Asset Transparent Composite (trackFilter: 'all', transparentOnly: true)
    const compositeProj = createDefaultProject('Transparent All');
    compositeProj.clipRange = { start: 0, end: 30 };
    compositeProj.clips.push(
      {
        id: 't-all',
        track: 'title',
        start: 0,
        end: 10,
        status: 'accepted',
        confidence: 1,
        source: 'manual',
        warnings: [],
        payload: {
          type: 'title',
          data: {
            title: 'Faith Work',
            subtitle: 'Series',
            churchName: 'Champions',
            variant: 'lower-third',
            blendMode: 'source-over',
            trackingAmplitude: 10,
          },
        },
      },
      {
        id: 'p-all',
        track: 'punchline',
        start: 0,
        end: 10,
        status: 'accepted',
        confidence: 1,
        source: 'manual',
        warnings: [],
        payload: {
          type: 'punchline',
          data: {
            displayText: 'Walk by faith.',
            score: 5,
            star: true,
            variant: 'large-centered',
            // Lower third: a full-screen quote card intentionally paints its own chosen background
            placement: 'lower-third',
            startWord: 0,
            endWord: 0,
            blendMode: 'source-over',
            trackingAmplitude: 10,
          },
        },
      },
    );

    const compCtx = createRecordingCanvasContext();
    renderFrame(compCtx.ctx, 3.0, compositeProj, {
      width: 1920,
      height: 1080,
      aspectRatio: '16:9',
      transparentOnly: true,
      trackFilter: 'all',
    });
    // Should not draw full-screen base layer 0,0,1920,1080 fillRect
    expect(compCtx.ops.includes('fillRect:0.0,0.0,1920.0,1080.0')).toBe(false);
    // Should render both title lower-third and punchline together
    // The title follows the project theme, which may set it word by word and in any case
    expect(compCtx.ops.some((op) => /^fillText:(faith work|faith)@/i.test(op))).toBe(true);
    expect(compCtx.ops.some((op) => op.startsWith('fillText:faith.@'))).toBe(true);
  });
});
