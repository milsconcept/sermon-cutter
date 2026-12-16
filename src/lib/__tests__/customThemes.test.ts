import { beforeEach, describe, expect, it } from 'vitest';
import {
  EXAMPLE_THEME,
  addToThemeLibrary,
  buildThemePrompt,
  loadThemeLibrary,
  normalizeCustomTheme,
  parseThemeText,
  registerProjectThemes,
  removeFromThemeLibrary,
  uniqueThemeId,
  usedCustomStyles,
  withUsedCustomThemes,
} from '../customThemes';
import { createDefaultProject } from '../defaults';
import { applyThemePackToProject } from '../applyOverlayDesign';
import { drawThemePreview } from '../themePreview';
import {
  PREVIEW_STYLE,
  getCustomTheme,
  registerCustomThemes,
  setPreviewTheme,
  unregisterCustomTheme,
} from '../../render/customThemeRegistry';
import { styleMeta } from '../../render/overlayDesign';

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
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillText: (t: string) => ops.push(`fillText:${t}`),
    strokeText: (t: string) => ops.push(`strokeText:${t}`),
    measureText: (t: string) => ({ width: t.length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }),
    createLinearGradient: () => {
      ops.push('linearGradient');
      return gradient;
    },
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

describe('Imported theme templates', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('reads JSON wrapped in an AI reply with fences and prose', () => {
    const reply = `Here is your theme!\n\n\`\`\`json\n${JSON.stringify({ ...EXAMPLE_THEME, name: 'Ocean' })}\n\`\`\`\nEnjoy.`;
    const res = parseThemeText(reply);
    expect('themes' in res && res.themes[0].name).toBe('Ocean');
  });

  it('cleans bad values instead of failing', () => {
    const spec = normalizeCustomTheme({
      name: 'Weird',
      colors: { accent: 'red', text: '#fff' },
      type: { heading: 'Comic Sans', headingWeight: 1234 },
      surface: { style: 'neon', radius: 99 },
      evil: '<script>',
    });
    expect(spec.colors.accent).toBe(EXAMPLE_THEME.colors.accent);
    expect(spec.colors.text).toBe('#FFFFFF');
    expect(spec.type.heading).toBe(EXAMPLE_THEME.type.heading);
    expect(spec.type.headingWeight).toBe(900);
    expect(spec.surface.style).toBe('solid');
    expect(spec.surface.radius).toBe(6);
    expect(spec).not.toHaveProperty('evil');
    expect(spec.id).toBe('weird');
  });

  it('reports a helpful error when nothing is pasted that looks like a theme', () => {
    expect(parseThemeText('sorry, I cannot see the image')).toHaveProperty('error');
  });

  it('accepts several themes at once', () => {
    const res = parseThemeText(JSON.stringify({ themes: [{ name: 'A' }, { name: 'B' }] }));
    expect('themes' in res && res.themes.map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('keeps a library across loads, replacing a theme with the same id', () => {
    addToThemeLibrary([normalizeCustomTheme({ name: 'One' })]);
    addToThemeLibrary([normalizeCustomTheme({ name: 'One', colors: { accent: '#112233' } })]);
    const lib = loadThemeLibrary();
    expect(lib).toHaveLength(1);
    expect(lib[0].colors.accent).toBe('#112233');
    expect(removeFromThemeLibrary('one')).toHaveLength(0);
  });

  it('gives a different look a fresh id instead of overwriting', () => {
    const a = normalizeCustomTheme({ id: 'clean', name: 'Clean' });
    const b = normalizeCustomTheme({ id: 'clean', name: 'Clean Dark' });
    expect(uniqueThemeId(b, [a]).id).toBe('clean-2');
    expect(uniqueThemeId(a, [a]).id).toBe('clean');
  });

  it('saves the themes a project uses with it and restores them on load', () => {
    const spec = normalizeCustomTheme({ name: 'Harvest' });
    registerCustomThemes([spec]);
    const { project } = applyThemePackToProject(createDefaultProject('P'), 'custom:harvest');
    expect(usedCustomStyles(project).has('custom:harvest')).toBe(true);
    const saved = withUsedCustomThemes(project);
    expect(saved.settings.customThemes?.map((t) => t.id)).toEqual(['harvest']);

    unregisterCustomTheme('harvest');
    expect(getCustomTheme('custom:harvest')).toBeUndefined();
    registerProjectThemes(JSON.parse(JSON.stringify(saved)));
    expect(styleMeta('custom:harvest').label).toBe('Harvest');
    unregisterCustomTheme('harvest');
  });

  it('drops saved themes the project no longer uses', () => {
    const p = createDefaultProject('P');
    p.settings.customThemes = [normalizeCustomTheme({ name: 'Old' })];
    expect(withUsedCustomThemes(p).settings.customThemes).toBeUndefined();
  });

  it('draws every preview card from a pasted theme without gradients', () => {
    setPreviewTheme(normalizeCustomTheme(EXAMPLE_THEME));
    for (const card of ['scripture', 'quote', 'title', 'nowMinistering'] as const) {
      for (const layout of ['fullscreen', 'lower-third'] as const) {
        const rec = recordingCtx();
        drawThemePreview(rec.ctx, 960, 540, PREVIEW_STYLE, card, layout);
        expect(rec.ops.some((o) => o.startsWith('fillText:'))).toBe(true);
        expect(rec.ops).not.toContain('linearGradient');
      }
    }
    setPreviewTheme(undefined);
  });

  it('prompt lists the allowed fonts and the format id', () => {
    const p = buildThemePrompt();
    expect(p).toContain('sermon-cutter-theme@1');
    expect(p).toContain('Playfair Display');
  });
});
