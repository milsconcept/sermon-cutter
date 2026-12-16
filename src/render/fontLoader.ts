export interface FontAssetSpec {
  family: string;
  weight: string;
  style?: 'normal' | 'italic';
  url: string;
}

const FONT_SPECS: FontAssetSpec[] = [
  { family: 'Syne', weight: '400', url: '/fonts/syne-latin-400-normal.woff2' },
  { family: 'Syne', weight: '500', url: '/fonts/syne-latin-500-normal.woff2' },
  { family: 'Syne', weight: '700', url: '/fonts/syne-latin-700-normal.woff2' },
  { family: 'Anton', weight: '400', url: '/fonts/anton-latin-400-normal.woff2' },
  {
    family: 'Playfair Display',
    weight: '500',
    style: 'italic',
    url: '/fonts/playfair-display-latin-500-italic.woff2',
  },
  { family: 'Syne', weight: '800', url: '/fonts/syne-latin-800-normal.woff2' },
  { family: 'DM Sans', weight: '400', url: '/fonts/dm-sans-latin-400-normal.woff2' },
  { family: 'DM Sans', weight: '500', url: '/fonts/dm-sans-latin-500-normal.woff2' },
  { family: 'DM Sans', weight: '700', url: '/fonts/dm-sans-latin-700-normal.woff2' },
  {
    family: 'Playfair Display',
    weight: '600',
    url: '/fonts/playfair-display-latin-600-normal.woff2',
  },
  {
    family: 'Playfair Display',
    weight: '700',
    style: 'italic',
    url: '/fonts/playfair-display-latin-700-italic.woff2',
  },
  {
    family: 'JetBrains Mono',
    weight: '500',
    url: '/fonts/jetbrains-mono-latin-500-normal.woff2',
  },
];

let fontsReadyPromise: Promise<void> | null = null;

/**
 * Loads all bundled WOFF2 fonts via the FontFace API and awaits readiness before canvas preview or export.
 */
export function ensureFontsLoaded(): Promise<void> {
  if (fontsReadyPromise) return fontsReadyPromise;
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') {
    fontsReadyPromise = Promise.resolve();
    return fontsReadyPromise;
  }

  fontsReadyPromise = (async () => {
    const loaders = FONT_SPECS.map(async (spec) => {
      try {
        const face = new FontFace(spec.family, `url(${spec.url})`, {
          weight: spec.weight,
          style: spec.style ?? 'normal',
          display: 'swap',
        });
        const loaded = await face.load();
        document.fonts.add(loaded);
      } catch {
        // Keep system font fallback gracefully in test/offline environments
      }
    });
    await Promise.all(loaders);
    await document.fonts.ready;
  })();

  return fontsReadyPromise;
}

export const AVAILABLE_FONTS = [
  'Syne',
  'Anton',
  'Playfair Display',
  'DM Sans',
  'JetBrains Mono',
  'Georgia',
  'Inter',
];
