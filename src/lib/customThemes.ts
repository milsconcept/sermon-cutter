import { CUSTOM_THEME_FORMAT, THEME_FONTS, type CustomThemeSpec, type ThemeFont } from '../types/customTheme';
import type { Project } from '../types/project';
import {
  PREVIEW_STYLE,
  customStyleId,
  getCustomTheme,
  isCustomStyle,
  registerCustomThemes,
} from '../render/customThemeRegistry';

/**
 * Reading, checking and describing importable theme templates (see types/customTheme.ts).
 * Everything an LLM writes is treated as untrusted data: unknown keys are dropped, every value is
 * checked against its allowed set, and bad values fall back to safe defaults.
 */

export const EXAMPLE_THEME: CustomThemeSpec = {
  format: CUSTOM_THEME_FORMAT,
  id: 'sunday-paper',
  name: 'Sunday Paper',
  description: 'Warm paper backdrop, black serif headlines and a coral accent rule',
  colors: { accent: '#E8553B', background: '#F4EFE6', surface: '#FFFFFF', text: '#1B1A17', muted: '#6E685E' },
  type: {
    heading: 'Playfair Display',
    headingWeight: 600,
    headingItalic: false,
    uppercase: false,
    body: 'DM Sans',
    bodyWeight: 500,
    emphasis: 'accent',
  },
  surface: { style: 'solid', radius: 2, shadow: true },
  fullscreen: { align: 'left', backdrop: 'background', card: false, picture: 'arch', picturePosition: 'right' },
  lowerThird: { style: 'card', accentEdge: 'left' },
  decor: { kicker: 'text', rule: 'short', ghost: true, shapes: 'dots' },
  motion: { entrance: 'rise', wordReveal: true },
};

const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : d;

const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);

const num = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

function hex(v: unknown, d: string): string {
  if (typeof v !== 'string') return d;
  const m = v.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(m)) return `#${m.split('').map((c) => c + c).join('')}`.toUpperCase();
  if (/^[0-9a-f]{6}$/i.test(m)) return `#${m}`.toUpperCase();
  if (/^[0-9a-f]{8}$/i.test(m)) return `#${m.slice(0, 6)}`.toUpperCase();
  return d;
}

function fontOf(v: unknown, d: ThemeFont): ThemeFont {
  if (typeof v !== 'string') return d;
  const hit = THEME_FONTS.find((f) => f.toLowerCase() === v.trim().toLowerCase());
  return hit ?? d;
}

function weight(v: unknown, d: number): number {
  const n = num(v, 100, 900, d);
  return Math.round(n / 100) * 100;
}

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'theme'
  );
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');

/** Fills in and checks every field; never throws. */
export function normalizeCustomTheme(input: unknown): CustomThemeSpec {
  const r = obj(input);
  const d = EXAMPLE_THEME;
  const c = obj(r.colors);
  const t = obj(r.type);
  const s = obj(r.surface);
  const f = obj(r.fullscreen);
  const l = obj(r.lowerThird);
  const dc = obj(r.decor);
  const m = obj(r.motion);
  const name = text(r.name, 40) || 'Imported theme';
  const accent = hex(c.accent, d.colors.accent);
  return {
    format: CUSTOM_THEME_FORMAT,
    id: slugify(text(r.id, 60) || name),
    name,
    description: text(r.description, 140) || undefined,
    colors: {
      accent,
      background: hex(c.background, d.colors.background),
      surface: hex(c.surface, d.colors.surface),
      text: hex(c.text, d.colors.text),
      muted: hex(c.muted, d.colors.muted),
    },
    type: {
      heading: fontOf(t.heading, d.type.heading),
      headingWeight: weight(t.headingWeight, 700),
      headingItalic: bool(t.headingItalic, false),
      uppercase: bool(t.uppercase, false),
      body: fontOf(t.body, 'DM Sans'),
      bodyWeight: weight(t.bodyWeight, 500),
      emphasis: pick(t.emphasis, ['accent', 'italic', 'highlight', 'underline', 'none'] as const, 'accent'),
    },
    surface: {
      style: pick(s.style, ['none', 'solid', 'glass', 'outline'] as const, 'solid'),
      radius: num(s.radius, 0, 6, 2),
      shadow: bool(s.shadow, true),
    },
    fullscreen: {
      align: pick(f.align, ['left', 'center'] as const, 'left'),
      backdrop: pick(f.backdrop, ['background', 'accent', 'deep'] as const, 'background'),
      card: bool(f.card, false),
      picture: pick(f.picture, ['none', 'circle', 'rounded', 'arch'] as const, 'rounded'),
      picturePosition: pick(f.picturePosition, ['left', 'right'] as const, 'right'),
    },
    lowerThird: {
      style: pick(l.style, ['bar', 'card', 'pill', 'minimal'] as const, 'card'),
      accentEdge: pick(l.accentEdge, ['left', 'top', 'bottom', 'none'] as const, 'left'),
    },
    decor: {
      kicker: pick(dc.kicker, ['pill', 'text', 'none'] as const, 'text'),
      rule: pick(dc.rule, ['none', 'short', 'full'] as const, 'short'),
      ghost: bool(dc.ghost, false),
      shapes: pick(dc.shapes, ['none', 'dots', 'rings', 'squares', 'sparkles', 'grid', 'corners'] as const, 'none'),
    },
    motion: {
      entrance: pick(m.entrance, ['rise', 'fade', 'slide', 'scale'] as const, 'rise'),
      wordReveal: bool(m.wordReveal, true),
    },
  };
}

/**
 * Pulls the JSON out of whatever was pasted (an LLM reply with prose or ``` fences around it) and
 * returns one or more themes, or an error the user can act on.
 */
export function parseThemeText(raw: string): { themes: CustomThemeSpec[] } | { error: string } {
  const parsed = extractJson(raw);
  if (parsed === undefined) {
    return { error: 'No theme JSON found. Paste the whole reply from the AI (it should start with { ).' };
  }
  const list = Array.isArray(parsed) ? parsed : obj(parsed).themes && Array.isArray(obj(parsed).themes) ? (obj(parsed).themes as unknown[]) : [parsed];
  const themes = list.filter((x) => x && typeof x === 'object').map(normalizeCustomTheme);
  if (!themes.length) return { error: 'The JSON did not contain a theme.' };
  return { themes };
}

/** Finds the first JSON object / array in text (tolerates ``` fences and chatter around it). */
export function extractJson(raw: string): unknown {
  const s = raw.replace(/^﻿/, '');
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1], s];
  for (const cand of candidates) {
    if (!cand) continue;
    const t = cand.trim();
    try {
      return JSON.parse(t);
    } catch {
      // fall through to scanning
    }
    const start = t.search(/[[{]/);
    if (start < 0) continue;
    const open = t[start];
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < t.length; i++) {
      const ch = t[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === open) depth++;
      else if (ch === close && --depth === 0) {
        try {
          return JSON.parse(t.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
  }
  return undefined;
}

// ── Themes kept inside a project ──────────────────────────────────────────────

const FAMILY_KEYS = ['titleDesign', 'nowMinisteringDesign', 'scriptureDesign', 'quoteDesign', 'pointsDesign'] as const;

/** Every imported-theme style id the project's theme, family defaults or clips use. */
export function usedCustomStyles(project: Project): Set<string> {
  const used = new Set<string>();
  const add = (s: unknown) => {
    if (isCustomStyle(typeof s === 'string' ? s : undefined) && s !== PREVIEW_STYLE) used.add(s as string);
  };
  const settings = obj(project.settings);
  add(settings.themePack);
  for (const k of FAMILY_KEYS) add(obj(settings[k]).style);
  for (const c of project.clips ?? []) add(obj(obj(obj(c.payload).data).design).style);
  return used;
}

/**
 * Copies of the imported themes the project uses, to save with it so it renders the same after
 * reopening, on another computer, or after the theme is removed from the library.
 */
export function withUsedCustomThemes(project: Project): Project {
  if (!project.settings) return project;
  const used = usedCustomStyles(project);
  const saved = project.settings.customThemes ?? [];
  if (!used.size && !saved.length) return project;
  const next: CustomThemeSpec[] = [];
  for (const style of used) {
    const spec = getCustomTheme(style) ?? saved.find((s) => customStyleId(s) === style);
    if (spec) next.push(spec);
  }
  const same = next.length === saved.length && next.every((s, i) => s === saved[i]);
  if (same) return project;
  return { ...project, settings: { ...project.settings, customThemes: next.length ? next : undefined } };
}

/** Makes a loaded project's saved themes available to the renderer (library copies win). */
export function registerProjectThemes(project: Project): void {
  const saved = project.settings?.customThemes;
  if (!Array.isArray(saved) || !saved.length) return;
  const missing = saved
    .map(normalizeCustomTheme)
    .filter((s) => !getCustomTheme(customStyleId(s)));
  registerCustomThemes(missing);
}

// ── Theme library (app-wide, survives restarts) ────────────────────────────────

const LIBRARY_KEY = 'sermoncutter.themeLibrary';

/** Themes the user imported, newest last. Bad entries are cleaned on the way in. */
export function loadThemeLibrary(): CustomThemeSpec[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LIBRARY_KEY) : null;
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => x && typeof x === 'object').map(normalizeCustomTheme) : [];
  } catch {
    return [];
  }
}

function saveThemeLibrary(list: CustomThemeSpec[]): void {
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(list));
  } catch {
    // Storage unavailable: themes still work for this session
  }
}

/** Adds themes to the library (same id replaces the older copy) and returns the new list. */
export function addToThemeLibrary(specs: CustomThemeSpec[]): CustomThemeSpec[] {
  const ids = new Set(specs.map((s) => s.id));
  const next = [...loadThemeLibrary().filter((s) => !ids.has(s.id)), ...specs];
  saveThemeLibrary(next);
  return next;
}

export function removeFromThemeLibrary(id: string): CustomThemeSpec[] {
  const next = loadThemeLibrary().filter((s) => s.id !== id);
  saveThemeLibrary(next);
  return next;
}

/**
 * Gives an imported theme an id that does not clash with another theme of a different look
 * (re-importing the very same theme keeps its id so it simply updates).
 */
export function uniqueThemeId(spec: CustomThemeSpec, taken: CustomThemeSpec[]): CustomThemeSpec {
  const same = (a: CustomThemeSpec, b: CustomThemeSpec) => a.name === b.name;
  if (!taken.some((t) => t.id === spec.id && !same(t, spec))) return spec;
  let n = 2;
  while (taken.some((t) => t.id === `${spec.id}-${n}`)) n++;
  return { ...spec, id: `${spec.id}-${n}` };
}

/** Instructions to paste into any LLM together with a reference image. */
export function buildThemePrompt(): string {
  return `You are designing a broadcast overlay theme for "Sermon Cutter", a sermon video editor.
I am attaching a reference image. Study its colours, typography, shapes, spacing and mood, then write ONE theme as JSON that recreates that look.

The app uses the theme to draw five card types, each as a full-screen card and as a lower third over video:
scripture verses, sermon quotes, sermon titles, "Now ministering" speaker cards and points checklists.

Rules:
- Reply with JSON only (no explanation). Use exactly the keys below.
- Colours are 6-digit hex like "#1A2B3C". Make sure "text" is readable on both "background" and "surface".
- Do not use gradients; pick flat colours. Prefer a clean, modern look.
- Fonts must be one of: ${THEME_FONTS.map((f) => `"${f}"`).join(', ')}.
  (The first five work offline; prefer them.)

Schema (allowed values in brackets):
{
  "format": "${CUSTOM_THEME_FORMAT}",
  "id": "short-lowercase-slug",
  "name": "Theme name (max 40 chars)",
  "description": "One line describing the look",
  "colors": {
    "accent": "#hex  signature colour",
    "background": "#hex  full-screen backdrop",
    "surface": "#hex  cards / lower-third bars",
    "text": "#hex  main text",
    "muted": "#hex  secondary text"
  },
  "type": {
    "heading": "font for titles and names",
    "headingWeight": 400-900,
    "headingItalic": true|false,
    "uppercase": true|false,
    "body": "font for verses and quotes",
    "bodyWeight": 400-900,
    "emphasis": ["accent","italic","highlight","underline","none"]  how the key words of a verse stand out
  },
  "surface": { "style": ["none","solid","glass","outline"], "radius": 0-6, "shadow": true|false },
  "fullscreen": {
    "align": ["left","center"],
    "backdrop": ["background","accent","deep"],
    "card": true|false   words on a card instead of straight on the backdrop,
    "picture": ["none","circle","rounded","arch"]   preacher photo shape,
    "picturePosition": ["left","right"]
  },
  "lowerThird": { "style": ["bar","card","pill","minimal"], "accentEdge": ["left","top","bottom","none"] },
  "decor": {
    "kicker": ["pill","text","none"]   small label above the words,
    "rule": ["none","short","full"],
    "ghost": true|false   big faded verse number behind full-screen cards,
    "shapes": ["none","dots","rings","squares","sparkles","grid","corners"]
  },
  "motion": { "entrance": ["rise","fade","slide","scale"], "wordReveal": true|false }
}

Example of a valid reply:
${JSON.stringify(EXAMPLE_THEME, null, 2)}`;
}
