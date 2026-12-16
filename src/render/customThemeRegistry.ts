import type { CustomThemeSpec } from '../types/customTheme';

/**
 * Imported theme templates known to the renderer, keyed by style id ("custom:<slug>").
 * Filled from the user's theme library and from themes saved inside the open project.
 */
const registry = new Map<string, CustomThemeSpec>();
let version = 0;
const listeners = new Set<() => void>();

export const CUSTOM_STYLE_PREFIX = 'custom:';

export function customStyleId(spec: Pick<CustomThemeSpec, 'id'>): `custom:${string}` {
  return `custom:${spec.id}`;
}

export function isCustomStyle(style: string | undefined | null): style is `custom:${string}` {
  return typeof style === 'string' && style.startsWith(CUSTOM_STYLE_PREFIX);
}

/** Style id the import dialog draws its preview with (never listed, never saved). */
export const PREVIEW_STYLE = 'custom:__preview' as const;
let previewSpec: CustomThemeSpec | undefined;

/** Theme shown by the import dialog's preview before the user adds it. */
export function setPreviewTheme(spec: CustomThemeSpec | undefined): void {
  previewSpec = spec;
}

export function getCustomTheme(style: string | undefined | null): CustomThemeSpec | undefined {
  if (style === PREVIEW_STYLE) return previewSpec;
  return style ? registry.get(style) : undefined;
}

export function listCustomThemes(): CustomThemeSpec[] {
  return [...registry.values()];
}

/** Adds or replaces themes (same id = newer copy wins). */
export function registerCustomThemes(specs: CustomThemeSpec[]): void {
  if (!specs.length) return;
  for (const s of specs) registry.set(customStyleId(s), s);
  version++;
  listeners.forEach((l) => l());
}

export function unregisterCustomTheme(id: string): void {
  if (registry.delete(`custom:${id}`)) {
    version++;
    listeners.forEach((l) => l());
  }
}

/** Changes whenever the set of themes changes (for React's useSyncExternalStore). */
export function customThemesVersion(): number {
  return version;
}

export function subscribeCustomThemes(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
