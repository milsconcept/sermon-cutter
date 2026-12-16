import { beforeEach, describe, expect, it } from 'vitest';
import {
  BUILTIN_AUDIO_EFFECTS,
  BUILTIN_EFFECTS,
  BUILTIN_VISUAL_EFFECTS,
  addToEffectLibrary,
  buildEffectPrompt,
  createEffectClip,
  effectEnvelope,
  loadEffectLibrary,
  normalizeEffect,
  parseEffectText,
  removeFromEffectLibrary,
} from '../effects';
import { createDefaultProject } from '../defaults';
import { renderFrame } from '../../render/renderFrame';

function recordingCtx() {
  const ops: string[] = [];
  const gradient = { addColorStop: () => undefined };
  const base: Record<string | symbol, unknown> = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    filter: 'none',
    fillRect: () => ops.push('fillRect'),
    arc: () => ops.push('arc'),
    fillText: (t: string) => ops.push(`fillText:${t}`),
    measureText: (t: string) => ({ width: t.length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => null,
    getLineDash: () => [],
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    drawImage: () => ops.push('drawImage'),
  };
  const ctx = new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return typeof prop === 'string' ? () => undefined : undefined;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, ops };
}

describe('Effects: format, library and clips', () => {
  beforeEach(() => localStorage.clear());

  it('every built-in effect survives its own checker unchanged', () => {
    for (const fx of BUILTIN_EFFECTS) expect(normalizeEffect(JSON.parse(JSON.stringify(fx)))).toEqual(fx);
    expect(new Set(BUILTIN_EFFECTS.map((e) => e.id)).size).toBe(BUILTIN_EFFECTS.length);
  });

  it('reads an AI reply and drops unknown layers and bad values', () => {
    const reply = `Sure!\n\`\`\`json\n${JSON.stringify({
      kind: 'visual',
      name: 'Altar light',
      layers: [
        { type: 'lightLeak', color: 'gold', opacity: 5, position: 'top', speed: 1 },
        { type: 'runScript', code: 'alert(1)' },
        { type: 'particles', shape: 'sparkle', count: 9999, direction: 'sideways' },
      ],
    })}\n\`\`\``;
    const res = parseEffectText(reply);
    expect('effects' in res).toBe(true);
    if (!('effects' in res)) return;
    const fx = res.effects[0];
    expect(fx.kind).toBe('visual');
    if (fx.kind !== 'visual') return;
    expect(fx.layers.map((l) => l.type)).toEqual(['lightLeak', 'particles']);
    const leak = fx.layers[0] as Extract<(typeof fx.layers)[number], { type: 'lightLeak' }>;
    expect(leak.opacity).toBe(1);
    expect(leak.color).toBe('#FF9A3C');
    const parts = fx.layers[1] as Extract<(typeof fx.layers)[number], { type: 'particles' }>;
    expect(parts.count).toBe(300);
    expect(parts.direction).toBe('float');
  });

  it('works out the kind from the keys when the AI forgets it', () => {
    const fx = normalizeEffect({ name: 'Hall', chain: [{ type: 'reverb', size: 0.8 }] });
    expect(fx?.kind).toBe('audio');
  });

  it('rejects replies with nothing usable', () => {
    expect(parseEffectText('{"name":"Empty","layers":[{"type":"nope"}]}')).toHaveProperty('error');
    expect(parseEffectText('no json here')).toHaveProperty('error');
  });

  it('keeps imported effects, never clashing with built-in ids', () => {
    const [a] = addToEffectLibrary([normalizeEffect({ id: 'film-grain', name: 'My grain', layers: [{ type: 'grain' }] })!]);
    expect(a.id).toBe('film-grain-2');
    const [b] = addToEffectLibrary([normalizeEffect({ id: 'film-grain-2', name: 'My grain', layers: [{ type: 'grain', amount: 0.9 }] })!]);
    expect(b.id).toBe('film-grain-2');
    expect(loadEffectLibrary()).toHaveLength(1);
    removeFromEffectLibrary('film-grain-2');
    expect(loadEffectLibrary()).toHaveLength(0);
  });

  it('eases in and out with the clip and scales by strength', () => {
    const clip = createEffectClip({ spec: BUILTIN_VISUAL_EFFECTS[0], startSec: 10, endSec: 20 });
    const data = clip.payload.type === 'effect' ? clip.payload.data : null;
    expect(data).not.toBeNull();
    if (!data) return;
    expect(effectEnvelope(clip, data, 9.9)).toBe(0);
    expect(effectEnvelope(clip, data, 10)).toBe(0);
    expect(effectEnvelope(clip, data, 10.3)).toBeCloseTo(0.5, 5);
    expect(effectEnvelope(clip, data, 15)).toBe(1);
    expect(effectEnvelope(clip, { ...data, intensity: 0.4 }, 15)).toBeCloseTo(0.4, 5);
    expect(effectEnvelope(clip, data, 20.1)).toBe(0);
  });

  it('draws every built-in visual effect over a frame without errors', () => {
    for (const spec of BUILTIN_VISUAL_EFFECTS) {
      const project = createDefaultProject('Fx');
      project.clipRange = { start: 0, end: 30 };
      project.clips.push(createEffectClip({ spec, startSec: 0, endSec: 10 }));
      for (const t of [0.1, 3, 9.95]) {
        const rec = recordingCtx();
        expect(() => renderFrame(rec.ctx, t, project, { width: 1280, height: 720, aspectRatio: '16:9' })).not.toThrow();
      }
    }
  });

  it('particles and bars actually draw while the effect is on, and nothing after it ends', () => {
    const snow = BUILTIN_VISUAL_EFFECTS.find((e) => e.id === 'snowfall')!;
    const project = createDefaultProject('Fx');
    project.clipRange = { start: 0, end: 30 };
    project.clips.push(createEffectClip({ spec: snow, startSec: 0, endSec: 10 }));
    const during = recordingCtx();
    renderFrame(during.ctx, 5, project, { width: 1280, height: 720, aspectRatio: '16:9' });
    const after = recordingCtx();
    renderFrame(after.ctx, 15, project, { width: 1280, height: 720, aspectRatio: '16:9' });
    const arcs = (ops: string[]) => ops.filter((o) => o === 'arc').length;
    expect(arcs(during.ops)).toBeGreaterThan(50);
    expect(arcs(after.ops)).toBe(0);
  });

  it('audio effects do not draw anything', () => {
    const project = createDefaultProject('Fx');
    project.clipRange = { start: 0, end: 30 };
    const base = recordingCtx();
    renderFrame(base.ctx, 5, project, { width: 640, height: 360, aspectRatio: '16:9' });
    project.clips.push(createEffectClip({ spec: BUILTIN_AUDIO_EFFECTS[0], startSec: 0, endSec: 10 }));
    const withFx = recordingCtx();
    renderFrame(withFx.ctx, 5, project, { width: 640, height: 360, aspectRatio: '16:9' });
    expect(withFx.ops).toEqual(base.ops);
  });

  it('prompts list the menu for each kind', () => {
    expect(buildEffectPrompt('visual')).toContain('"particles"');
    expect(buildEffectPrompt('audio')).toContain('"reverb"');
    expect(buildEffectPrompt('audio')).not.toContain('"particles"');
  });
});
