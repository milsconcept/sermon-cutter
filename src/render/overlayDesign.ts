import type {
  BuiltinOverlayStyle,
  LowerThirdAdjust,
  OverlayBackground,
  OverlayDesignDefaults,
  OverlayDesignOverride,
  OverlayDesignStyle,
  OverlayFamily,
  OverlayLayout,
  Project,
  ProjectSettings,
} from '../types/project';
import type { Canvas2DContext, FrameContext } from './types';
import { drawCoverMedia } from './textEffects';
import { getCustomTheme, isCustomStyle } from './customThemeRegistry';

export interface OverlayStyleMeta {
  id: OverlayDesignStyle;
  label: string;
  description: string;
  /** Signature colour used when the user has not picked one. */
  defaultColor: string;
  /**
   * Full-screen backdrop colour when the background is "colour" with none picked
   * ('style' = the theme colour, 'deep' = a very dark shade of it).
   */
  fullscreenFallback: string | 'style' | 'deep';
}

/** The full-screen backdrop colour a style uses when no background colour is picked. */
export function fullscreenFallbackColor(style: OverlayDesignStyle, color: string): string {
  const fb = styleMeta(style).fullscreenFallback;
  if (fb === 'style') return color;
  if (fb === 'deep') return shadeHex(color, -0.72);
  return fb;
}

export const OVERLAY_STYLES: Record<BuiltinOverlayStyle, OverlayStyleMeta> = {
  ember: {
    id: 'ember',
    label: 'Ember',
    description: 'Warm colour field, giant faded verse number, light wide type',
    defaultColor: '#E4553B',
    fullscreenFallback: 'style',
  },
  lecture: {
    id: 'lecture',
    label: 'Lecture',
    description: 'Rounded panel, bold sans mixed with italic serif, pill labels',
    defaultColor: '#0F3B82',
    fullscreenFallback: '#DCE4EF',
  },
  poster: {
    id: 'poster',
    label: 'Poster',
    description: 'Condensed type over a giant faded word, halftone corners',
    defaultColor: '#2D5BD6',
    fullscreenFallback: 'style',
  },
  editorial: {
    id: 'editorial',
    label: 'Bold editorial',
    description: 'High-contrast grotesk, numbered labels, pixel squares',
    defaultColor: '#FF6A2B',
    fullscreenFallback: 'style',
  },
  glass: {
    id: 'glass',
    label: 'Liquid glass',
    description: 'Frosted glass panels over the video, soft highlights, rounded type',
    defaultColor: '#8FB4FF',
    fullscreenFallback: '#1C2230',
  },
  cutout: {
    id: 'cutout',
    label: 'Cutout',
    description: 'Preacher cut out in front of a colour card, floating pill tags',
    defaultColor: '#6B4EFF',
    fullscreenFallback: 'style',
  },
  widget: {
    id: 'widget',
    label: 'Widget',
    description: 'Dark app cards with a coloured tab, notched corners, checklists',
    defaultColor: '#3DDC84',
    fullscreenFallback: '#121316',
  },
  pills: {
    id: 'pills',
    label: 'Word pills',
    description: 'Big words broken into rounded pills with avatar bubbles',
    defaultColor: '#FF6B3D',
    fullscreenFallback: '#F3EFE7',
  },
  broadcast: {
    id: 'broadcast',
    label: 'Broadcast',
    description: 'Date block, LIVE tag and giant condensed headline',
    defaultColor: '#E8322B',
    fullscreenFallback: '#0D0D0F',
  },
  workshop: {
    id: 'workshop',
    label: 'Workshop',
    description: 'Airy light poster, giant faded serif word behind the preacher, corner labels',
    defaultColor: '#2450C8',
    fullscreenFallback: '#EDF2FA',
  },
  spotlight: {
    id: 'spotlight',
    label: 'Spotlight',
    description: 'Huge condensed caps on a deep field with a rounded picture slot',
    defaultColor: '#FF4FA3',
    fullscreenFallback: 'deep',
  },
  card: {
    id: 'card',
    label: 'Profile card',
    description: 'White rounded card with photo, serif words and soft tag pills',
    defaultColor: '#7A4DE0',
    fullscreenFallback: '#E7E0F5',
  },
  frames: {
    id: 'frames',
    label: 'Frames',
    description: 'Bold colour field, rounded frames around a photo the preacher breaks out of',
    defaultColor: '#FF6A00',
    fullscreenFallback: 'style',
  },
  notify: {
    id: 'notify',
    label: 'Notification',
    description: 'Frosted phone notification cards stacked over the picture',
    defaultColor: '#0A84FF',
    fullscreenFallback: '#1E2531',
  },
  rings: {
    id: 'rings',
    label: 'Rings',
    description: 'Vivid brand colour, circle rings, sparkles and bold rounded type',
    defaultColor: '#00D41F',
    fullscreenFallback: 'style',
  },
};

export const OVERLAY_STYLE_ORDER: BuiltinOverlayStyle[] = [
  'ember',
  'lecture',
  'poster',
  'editorial',
  'glass',
  'cutout',
  'widget',
  'pills',
  'broadcast',
  'workshop',
  'spotlight',
  'card',
  'frames',
  'notify',
  'rings',
];

/**
 * Label, colour and backdrop of any style — a built-in pack or an imported theme template.
 * An imported theme that is no longer installed reads as Bold editorial (and draws as it too).
 */
export function styleMeta(style: OverlayDesignStyle | undefined | null): OverlayStyleMeta {
  if (style && !isCustomStyle(style) && style in OVERLAY_STYLES) return OVERLAY_STYLES[style as BuiltinOverlayStyle];
  const spec = getCustomTheme(style);
  if (spec) {
    const bd = spec.fullscreen.backdrop;
    return {
      id: style as OverlayDesignStyle,
      label: spec.name,
      description: spec.description ?? 'Imported theme',
      defaultColor: spec.colors.accent,
      fullscreenFallback: bd === 'accent' ? 'style' : bd === 'deep' ? 'deep' : spec.colors.background,
    };
  }
  return { ...OVERLAY_STYLES.editorial, id: (style ?? 'editorial') as OverlayDesignStyle, label: isCustomStyle(style) ? 'Missing theme' : OVERLAY_STYLES.editorial.label };
}
export const DEFAULT_SCRIPTURE_DESIGN: OverlayDesignDefaults = {
  style: 'lecture',
  layout: 'lower-third',
  background: { kind: 'color' },
};

export const DEFAULT_QUOTE_DESIGN: OverlayDesignDefaults = {
  style: 'editorial',
  layout: 'fullscreen',
  background: { kind: 'color' },
};

export const DEFAULT_TITLE_DESIGN: OverlayDesignDefaults = {
  style: 'poster',
  layout: 'fullscreen',
  background: { kind: 'color' },
};

export const DEFAULT_NOW_MINISTERING_DESIGN: OverlayDesignDefaults = {
  style: 'widget',
  layout: 'lower-third',
  background: { kind: 'color' },
};

export const DEFAULT_POINTS_DESIGN: OverlayDesignDefaults = {
  style: 'widget',
  layout: 'lower-third',
  background: { kind: 'color' },
};

export const FAMILY_DEFAULTS: Record<OverlayFamily, OverlayDesignDefaults> = {
  scripture: DEFAULT_SCRIPTURE_DESIGN,
  quote: DEFAULT_QUOTE_DESIGN,
  title: DEFAULT_TITLE_DESIGN,
  nowMinistering: DEFAULT_NOW_MINISTERING_DESIGN,
  points: DEFAULT_POINTS_DESIGN,
};

export const FAMILY_SETTINGS_KEY = {
  scripture: 'scriptureDesign',
  quote: 'quoteDesign',
  title: 'titleDesign',
  nowMinistering: 'nowMinisteringDesign',
  points: 'pointsDesign',
} as const satisfies Record<OverlayFamily, keyof ProjectSettings>;

export const FAMILY_LABELS: Record<OverlayFamily, string> = {
  scripture: 'Scriptures',
  quote: 'Quotes',
  title: 'Titles',
  nowMinistering: 'Now ministering',
  points: 'Points checklist',
};

export type FamilyDesignSettings = Partial<
  Pick<ProjectSettings, (typeof FAMILY_SETTINGS_KEY)[OverlayFamily] | 'themePack' | 'themeColor'>
>;

/**
 * The project theme: one style (and optional colour) shared by titles, now ministering, scriptures,
 * quotes and points. Older projects without a theme follow their scripture style.
 */
export function themeOf(settings?: FamilyDesignSettings | null): { style: OverlayDesignStyle; color?: string } {
  const style = settings?.themePack ?? settings?.scriptureDesign?.style ?? DEFAULT_SCRIPTURE_DESIGN.style;
  const legacyColor =
    settings?.themePack === undefined && settings?.scriptureDesign?.style === style ? settings.scriptureDesign.color : undefined;
  return { style, color: settings?.themeColor ?? legacyColor };
}

/** Plain backdrop in the brand background colour — no more forced gradient. */
export const DEFAULT_BASE_BACKGROUND: OverlayBackground = { kind: 'color' };

export interface ResolvedOverlayDesign {
  style: OverlayDesignStyle;
  layout: OverlayLayout;
  color: string;
  background: OverlayBackground;
  /** Lower-third adjustment (only applied when layout is 'lower-third'). */
  lowerThird?: LowerThirdAdjust;
}

/** Clamped lower-third adjustment with defaults filled in. */
export function lowerThirdOf(adj: LowerThirdAdjust | undefined): Required<LowerThirdAdjust> {
  const clampTo = (v: number | undefined, lo: number, hi: number, d: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  return {
    raise: clampTo(adj?.raise, 0, 0.6, 0),
    size: clampTo(adj?.size, 0.5, 1.5, 1),
    width: clampTo(adj?.width, 0.35, 1, 1),
  };
}

/** Layout used when the project default is on "Auto": lower third over video, full screen for audio. */
export function autoLayoutFor(hasVideo: boolean): OverlayLayout {
  return hasVideo ? 'lower-third' : 'fullscreen';
}

/** Whether the sermon has picture: a speaker video, or a video in the library / on the timeline. */
export function projectHasVideo(
  project: Pick<Project, 'meta' | 'mediaLibrary' | 'mediaClips'> | null | undefined,
): boolean {
  if (!project) return false;
  if (project.meta?.speakerMedia?.mediaType === 'video') return true;
  if ((project.mediaClips ?? []).some((mc) => mc.kind === 'video')) return true;
  return (project.mediaLibrary ?? []).some((m) => m.kind === 'video');
}

/**
 * Project default look for a family: style and colour come from the shared project theme (see themeOf);
 * layout and background are per family. Pass `hasVideo` (see projectHasVideo) so an "Auto" layout
 * resolves to lower third for video sermons and full screen for audio-only ones.
 */
export function getDesignDefaults(
  family: OverlayFamily,
  settings?: FamilyDesignSettings | null,
  hasVideo?: boolean,
): OverlayDesignDefaults {
  const base = FAMILY_DEFAULTS[family];
  const fromSettings = settings?.[FAMILY_SETTINGS_KEY[family]];
  const theme = themeOf(settings);
  const merged: OverlayDesignDefaults = {
    ...base,
    ...fromSettings,
    style: theme.style,
    color: theme.color,
    background: fromSettings?.background ?? base.background,
  };
  if (merged.autoLayout !== false && hasVideo !== undefined) {
    merged.layout = autoLayoutFor(hasVideo);
  }
  return merged;
}

/**
 * Merges a clip's override over the project default. A clip that switches style without picking a colour
 * gets that style's own signature colour rather than the project default's colour.
 */
export function resolveOverlayDesign(
  defaults: OverlayDesignDefaults,
  override: OverlayDesignOverride | undefined,
  layout: OverlayLayout | undefined,
): ResolvedOverlayDesign {
  const style = override?.style ?? defaults.style;
  const styleChanged = override?.style !== undefined && override.style !== defaults.style;
  const color =
    override?.color ??
    (styleChanged ? undefined : defaults.color) ??
    styleMeta(style).defaultColor;
  return {
    style,
    layout: layout ?? defaults.layout,
    color,
    background: override?.background ?? defaults.background,
    lowerThird: override?.lowerThird ?? defaults.lowerThird,
  };
}

// ── Colour helpers ────────────────────────────────────────────────────────────

export function parseHex(hex: string | undefined): [number, number, number] | null {
  if (!hex) return null;
  const m = hex.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(m)) {
    return [0, 1, 2].map((i) => parseInt(m[i] + m[i], 16)) as [number, number, number];
  }
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(m)) {
    return [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16)) as [number, number, number];
  }
  return null;
}

export function toHex(rgb: [number, number, number]): string {
  return `#${rgb
    .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
    .join('')}`;
}

export function mixHex(a: string, b: string, t: number): string {
  const ca = parseHex(a) ?? [0, 0, 0];
  const cb = parseHex(b) ?? [0, 0, 0];
  return toHex([0, 1, 2].map((i) => ca[i] + (cb[i] - ca[i]) * t) as [number, number, number]);
}

/** amt < 0 darkens toward black, amt > 0 lightens toward white. */
export function shadeHex(hex: string, amt: number): string {
  return amt < 0 ? mixHex(hex, '#000000', -amt) : mixHex(hex, '#ffffff', amt);
}

export function relativeLuminance(hex: string): number {
  const c = parseHex(hex);
  if (!c) return 0;
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function isLightColor(hex: string): boolean {
  return relativeLuminance(hex) > 0.45;
}

export function withAlpha(hex: string, alpha: number): string {
  const c = parseHex(hex) ?? [0, 0, 0];
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${Math.max(0, Math.min(1, alpha))})`;
}

/** Faint same-family colour for giant background words/numbers. */
export function ghostFill(surfaceHex: string): string {
  return isLightColor(surfaceHex) ? 'rgba(0, 0, 0, 0.07)' : 'rgba(255, 255, 255, 0.12)';
}

// ── Backgrounds ───────────────────────────────────────────────────────────────

export interface BackgroundDrawOptions {
  /** Colour used when the background has no colour of its own. */
  fallbackColor: string;
  /** Style signature colour, for 'tint with style colour'. */
  styleColor: string;
  /** Restricts painting to a shape (lower-third surfaces). */
  clipPath?: (ctx: Canvas2DContext) => void;
}

/**
 * The colour the background reads as, so text on top can pick light or dark ink.
 */
export function representativeColor(bg: OverlayBackground, opts: BackgroundDrawOptions): string {
  switch (bg.kind) {
    case 'color':
      return parseHex(bg.color) ? bg.color! : opts.fallbackColor;
    case 'gradient': {
      const from = bg.gradientFrom ?? opts.fallbackColor;
      const to = bg.gradientTo ?? shadeHex(from, -0.35);
      return mixHex(from, to, 0.5);
    }
    case 'image':
    case 'video':
      if (!bg.mediaBlobRef) return opts.fallbackColor;
      return bg.tintWithStyleColor ? shadeHex(opts.styleColor, -0.35) : '#202020';
    case 'none':
    default:
      return '#1A1A1A';
  }
}

/**
 * Paints a user-chosen background into a rectangle (optionally clipped to a shape).
 * 'none' paints only the optional dim scrim so the sermon video stays visible.
 */
export function drawOverlayBackground(
  ctx: Canvas2DContext,
  bg: OverlayBackground,
  rect: { x: number; y: number; w: number; h: number },
  frame: Pick<FrameContext, 'mediaAssets' | 'width' | 'height'>,
  opts: BackgroundDrawOptions,
): void {
  const { x, y, w, h } = rect;
  if (w <= 0 || h <= 0) return;
  ctx.save();
  if (opts.clipPath) {
    opts.clipPath(ctx);
    ctx.clip();
  }

  const dim = Math.max(0, Math.min(0.9, bg.dim ?? 0));

  switch (bg.kind) {
    case 'none': {
      if (dim > 0) {
        ctx.fillStyle = `rgba(0, 0, 0, ${dim})`;
        ctx.fillRect(x, y, w, h);
      }
      break;
    }
    case 'gradient': {
      const from = parseHex(bg.gradientFrom) ? bg.gradientFrom! : opts.fallbackColor;
      const to = parseHex(bg.gradientTo) ? bg.gradientTo! : shadeHex(from, -0.35);
      const rad = ((bg.gradientAngle ?? 135) * Math.PI) / 180;
      const cx = x + w / 2;
      const cy = y + h / 2;
      const half = (Math.abs(Math.cos(rad)) * w + Math.abs(Math.sin(rad)) * h) / 2;
      const g = ctx.createLinearGradient(
        cx - Math.cos(rad) * half,
        cy - Math.sin(rad) * half,
        cx + Math.cos(rad) * half,
        cy + Math.sin(rad) * half,
      );
      g.addColorStop(0, from);
      g.addColorStop(1, to);
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
      break;
    }
    case 'image':
    case 'video': {
      const asset = bg.mediaBlobRef ? frame.mediaAssets[bg.mediaBlobRef] : undefined;
      if (!asset) {
        ctx.fillStyle = opts.fallbackColor;
        ctx.fillRect(x, y, w, h);
        break;
      }
      const scale = Math.min(frame.width, frame.height) / 1080;
      const blurPx = Math.max(0, bg.blur ?? 0) * scale;
      ctx.save();
      if (blurPx > 0.5 && 'filter' in ctx) {
        (ctx as CanvasRenderingContext2D).filter = `blur(${blurPx.toFixed(1)}px)`;
      }
      // Slight overscan when blurred so soft edges never show the canvas behind
      const overscan = blurPx > 0.5 ? 1 + (blurPx * 4) / Math.max(1, Math.min(w, h)) : 1;
      drawCoverMedia(ctx, asset.source, asset.width, asset.height, x, y, w, h, overscan);
      ctx.restore();
      if (bg.tintWithStyleColor) {
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.fillStyle = opts.styleColor;
        ctx.fillRect(x, y, w, h);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 0.25;
        ctx.fillRect(x, y, w, h);
        ctx.restore();
      }
      if (dim > 0) {
        ctx.fillStyle = `rgba(0, 0, 0, ${dim})`;
        ctx.fillRect(x, y, w, h);
      }
      break;
    }
    case 'color':
    default: {
      ctx.fillStyle = parseHex(bg.color) ? bg.color! : opts.fallbackColor;
      ctx.fillRect(x, y, w, h);
      break;
    }
  }

  ctx.restore();
}

/** Media blob refs (videos only) used by scripture/quote backgrounds and the base backdrop. */
export function collectBackgroundVideoRefs(bg: OverlayBackground | undefined): string | null {
  return bg && bg.kind === 'video' && bg.mediaBlobRef ? bg.mediaBlobRef : null;
}
