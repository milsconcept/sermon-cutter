import type {
  Clip,
  OverlayDesignDefaults,
  OverlayDesignOverride,
  OverlayDesignStyle,
  OverlayFamily,
  OverlayLayout,
  Project,
  ProjectSettings,
} from '../types/project';
import {
  FAMILY_SETTINGS_KEY,
  styleMeta,
  getDesignDefaults,
  projectHasVideo,
  resolveOverlayDesign,
  type ResolvedOverlayDesign,
} from '../render/overlayDesign';

export type { OverlayFamily };

export const OVERLAY_FAMILIES: OverlayFamily[] = ['title', 'nowMinistering', 'scripture', 'quote', 'points'];

export function overlayFamilyOf(clip: Clip): OverlayFamily | null {
  switch (clip.payload.type) {
    case 'scripture':
      return 'scripture';
    case 'punchline':
      return 'quote';
    case 'title':
      return 'title';
    case 'nowMinistering':
      return 'nowMinistering';
    case 'points':
      return 'points';
    default:
      return null;
  }
}

interface FamilyView {
  design?: OverlayDesignOverride;
  /** Layout stored on the clip (undefined = follow the project default). */
  layout?: OverlayLayout;
  locked: boolean;
  /** Legacy kinetic polarity-flip look (scripture / quote only). */
  polarity: boolean;
}

/** Reads a clip's design fields regardless of family. */
export function readClipDesign(clip: Clip): FamilyView | null {
  const p = clip.payload;
  switch (p.type) {
    case 'scripture':
      return { design: p.data.design, layout: p.data.layout, locked: Boolean(p.data.designLocked), polarity: p.data.styleTheme === 'polarity-flip' };
    case 'punchline':
      return { design: p.data.design, layout: p.data.placement, locked: Boolean(p.data.designLocked), polarity: p.data.variant === 'polarity-flip' };
    case 'title':
      return { design: p.data.design, layout: p.data.variant === 'intro-full' ? 'fullscreen' : 'lower-third', locked: Boolean(p.data.designLocked), polarity: false };
    case 'nowMinistering':
      return { design: p.data.design, layout: p.data.variant === 'card' ? 'fullscreen' : 'lower-third', locked: Boolean(p.data.designLocked), polarity: false };
    case 'points':
      return { design: p.data.design, layout: p.data.layout, locked: Boolean(p.data.designLocked), polarity: false };
    default:
      return null;
  }
}

/**
 * Writes design fields back. `layout: undefined` means "follow the project default"; families that always
 * store a layout (quote placement, title/now-ministering variant) get `fallbackLayout` instead.
 */
function writeClipDesign(
  clip: Clip,
  next: { design: OverlayDesignOverride | undefined; layout: OverlayLayout | undefined; polarity?: boolean },
  fallbackLayout: OverlayLayout,
): Clip {
  const p = clip.payload;
  const lay = next.layout ?? fallbackLayout;
  switch (p.type) {
    case 'scripture':
      return {
        ...clip,
        payload: {
          type: 'scripture',
          data: {
            ...p.data,
            design: next.design,
            layout: next.layout,
            styleTheme: next.polarity === undefined ? p.data.styleTheme : next.polarity ? 'polarity-flip' : undefined,
          },
        },
      };
    case 'punchline':
      return {
        ...clip,
        payload: {
          type: 'punchline',
          data: {
            ...p.data,
            design: next.design,
            placement: lay,
            variant:
              next.polarity === undefined
                ? p.data.variant
                : next.polarity
                  ? 'polarity-flip'
                  : p.data.variant === 'polarity-flip'
                    ? 'large-centered'
                    : p.data.variant,
          },
        },
      };
    case 'title':
      return { ...clip, payload: { type: 'title', data: { ...p.data, design: next.design, variant: lay === 'fullscreen' ? 'intro-full' : 'lower-third' } } };
    case 'nowMinistering':
      return { ...clip, payload: { type: 'nowMinistering', data: { ...p.data, design: next.design, variant: lay === 'fullscreen' ? 'card' : 'lower-third' } } };
    case 'points':
      return { ...clip, payload: { type: 'points', data: { ...p.data, design: next.design, layout: next.layout } } };
    default:
      return clip;
  }
}

const frozen = (cur: ResolvedOverlayDesign): OverlayDesignOverride => ({
  style: cur.style,
  color: cur.color,
  background: cur.background,
  lowerThird: cur.lowerThird,
});

/** Number of other clips of the same family that "apply to all" would change (locked ones excluded). */
export function countApplyTargets(project: Project, sourceClipId: string): { targets: number; locked: number } {
  const source = project.clips.find((c) => c.id === sourceClipId);
  const family = source ? overlayFamilyOf(source) : null;
  let targets = 0;
  let locked = 0;
  for (const c of project.clips) {
    if (c.id === sourceClipId || overlayFamilyOf(c) !== family) continue;
    if (readClipDesign(c)?.locked) locked++;
    else targets++;
  }
  return { targets, locked };
}

/**
 * Makes one clip's look (style, colour, background, layout — or polarity-flip) the project default for
 * its family, and resets every other clip of that family to follow it. Clips marked `designLocked`
 * keep exactly the look they have now.
 */
export function applyOverlayDesignToAll(
  project: Project,
  sourceClipId: string,
): { project: Project; changed: number } {
  const source = project.clips.find((c) => c.id === sourceClipId);
  const family = source ? overlayFamilyOf(source) : null;
  const view = source ? readClipDesign(source) : null;
  if (!source || !family || !view) return { project, changed: 0 };

  const hasVideo = projectHasVideo(project);
  const oldDefaults = getDesignDefaults(family, project.settings, hasVideo);
  const resolved = resolveOverlayDesign(oldDefaults, view.design, view.layout);

  const newDefaults: OverlayDesignDefaults = {
    style: resolved.style,
    layout: resolved.layout,
    color: resolved.color,
    background: resolved.background,
    lowerThird: resolved.lowerThird,
    // Keep "Auto" layout unless the applied clip actually uses a different layout
    autoLayout: oldDefaults.autoLayout !== false && resolved.layout === oldDefaults.layout ? undefined : false,
  };

  let changed = 0;
  const clips = project.clips.map((c): Clip => {
    if (overlayFamilyOf(c) !== family) return c;
    const v = readClipDesign(c)!;
    if (v.locked) {
      if (c.id === sourceClipId) return c;
      const cur = resolveOverlayDesign(oldDefaults, v.design, v.layout);
      return writeClipDesign(c, { design: frozen(cur), layout: cur.layout }, cur.layout);
    }
    if (c.id !== sourceClipId) changed++;
    return writeClipDesign(c, { design: undefined, layout: undefined, polarity: view.polarity }, resolved.layout);
  });

  const settings = { ...project.settings, [FAMILY_SETTINGS_KEY[family]]: newDefaults } as ProjectSettings;
  // The style and colour are the project theme: every other overlay type follows too
  const synced = syncThemeAcrossFamilies(
    { ...project, settings, clips },
    project,
    resolved.style,
    resolved.color === styleMeta(resolved.style).defaultColor ? undefined : resolved.color,
    family,
  );
  return { project: synced.project, changed: changed + synced.changed };
}

/** Changes the project theme colour (or style) everywhere; unlocked clips drop their own style/colour. */
export function syncProjectTheme(
  project: Project,
  style: OverlayDesignStyle,
  color: string | undefined,
): { project: Project; changed: number } {
  return syncThemeAcrossFamilies(project, project, style, color);
}

/**
 * Sets the project theme (style + colour) and makes unlocked clips of every family except `skip`
 * drop their own style/colour so they follow it (their layout and background stay). Locked clips are
 * frozen with the look they had in `before`.
 */
function syncThemeAcrossFamilies(
  project: Project,
  before: Project,
  style: OverlayDesignStyle,
  color: string | undefined,
  skip?: OverlayFamily,
): { project: Project; changed: number } {
  const hasVideo = projectHasVideo(before);
  let changed = 0;
  const clips = project.clips.map((c): Clip => {
    const family = overlayFamilyOf(c);
    if (!family || family === skip) return c;
    const v = readClipDesign(c)!;
    const old = getDesignDefaults(family, before.settings, hasVideo);
    if (v.locked) {
      const cur = resolveOverlayDesign(old, v.design, v.layout);
      return writeClipDesign(c, { design: frozen(cur), layout: v.layout ?? cur.layout }, cur.layout);
    }
    const hadOwnLook = v.design?.style !== undefined || v.design?.color !== undefined;
    const themeChanges = old.style !== style || old.color !== color;
    if (!hadOwnLook && !themeChanges) return c;
    changed++;
    if (!hadOwnLook) return c;
    const rest = { ...v.design, style: undefined, color: undefined };
    const keep =
      rest.background !== undefined || rest.lowerThird !== undefined
        ? { background: rest.background, lowerThird: rest.lowerThird }
        : undefined;
    return writeClipDesign(c, { design: keep, layout: v.layout }, v.layout ?? old.layout);
  });
  const settings: ProjectSettings = { ...project.settings, themePack: style, themeColor: color };
  return { project: { ...project, settings, clips }, changed };
}

/**
 * Theme pack: one look for every overlay family at once (titles, now ministering, scriptures, quotes,
 * points). Layouts and image/video backgrounds the user picked are kept; colours go back to the pack's
 * own. Unlocked clips follow the new pack; locked clips keep their current look.
 */
export function applyThemePackToProject(
  project: Project,
  style: OverlayDesignStyle,
  families: OverlayFamily[] = OVERLAY_FAMILIES,
): { project: Project; changed: number } {
  const hasVideo = projectHasVideo(project);
  const settings: ProjectSettings = { ...project.settings, themePack: style, themeColor: undefined };
  const oldDefaultsByFamily = new Map<OverlayFamily, OverlayDesignDefaults>();
  for (const family of families) {
    const old = getDesignDefaults(family, project.settings, hasVideo);
    oldDefaultsByFamily.set(family, old);
    const stored = project.settings[FAMILY_SETTINGS_KEY[family]];
    const keepBg = old.background.kind === 'image' || old.background.kind === 'video';
    (settings as unknown as Record<string, OverlayDesignDefaults>)[FAMILY_SETTINGS_KEY[family]] = {
      style,
      layout: stored?.layout ?? old.layout,
      autoLayout: stored?.autoLayout,
      background: keepBg ? old.background : { kind: 'color' },
      lowerThird: stored?.lowerThird,
    };
  }
  let changed = 0;
  const clips = project.clips.map((c): Clip => {
    const family = overlayFamilyOf(c);
    if (!family || !families.includes(family)) return c;
    const v = readClipDesign(c)!;
    const old = oldDefaultsByFamily.get(family)!;
    if (v.locked) {
      const cur = resolveOverlayDesign(old, v.design, v.layout);
      return writeClipDesign(c, { design: frozen(cur), layout: v.layout ?? cur.layout }, cur.layout);
    }
    changed++;
    // Keep the clip's own layout and any image/video background it uses
    const bg = v.design?.background;
    const mediaBg = bg && (bg.kind === 'image' || bg.kind === 'video') ? bg : undefined;
    const lt = v.design?.lowerThird;
    const keep = mediaBg || lt ? { background: mediaBg, lowerThird: lt } : undefined;
    return writeClipDesign(c, { design: keep, layout: v.layout, polarity: false }, v.layout ?? old.layout);
  });
  return { project: { ...project, settings, clips }, changed };
}
