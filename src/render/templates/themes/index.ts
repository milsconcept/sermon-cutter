import type { OverlayDesignStyle } from '../../../types/project';
import type { ThemeKit } from './shared';
import { workshop } from './workshop';
import { spotlight } from './spotlight';
import { card } from './card';
import { frames } from './frames';
import { notify } from './notify';
import { rings } from './rings';
import { customThemeKit } from './custom';
import { getCustomTheme } from '../../customThemeRegistry';

/** Third-batch theme packs; each draws scripture, quotes, titles and now ministering. */
const KITS: Partial<Record<OverlayDesignStyle, ThemeKit>> = { workshop, spotlight, card, frames, notify, rings };

/** Kit for a built-in third-batch pack or an installed imported theme (undefined = older packs). */
export function themeKitFor(style: OverlayDesignStyle): ThemeKit | undefined {
  const spec = getCustomTheme(style);
  return spec ? customThemeKit(spec) : KITS[style];
}

export type { ThemeKit };
