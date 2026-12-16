import type { AspectRatio, CustomAspectSize } from '../types/project';

export const DEFAULT_CUSTOM_ASPECT_SIZE: CustomAspectSize = {
  width: 1920,
  height: 1080,
};

export const ASPECT_RATIO_OPTIONS: Array<{
  value: AspectRatio;
  label: string;
}> = [
  { value: '16:9', label: '16:9 Widescreen' },
  { value: '9:16', label: '9:16 Vertical' },
  { value: '1:1', label: '1:1 Square' },
  { value: '4:3', label: '4:3 Classic' },
  { value: 'custom', label: 'Custom Size' },
];

/**
 * Clamps user-entered custom frame dimensions to even encoder-safe bounds.
 */
export function clampCustomAspectSize(
  size?: Partial<CustomAspectSize> | null,
): CustomAspectSize {
  const clampEven = (raw: number, fallback: number): number => {
    if (!Number.isFinite(raw)) return fallback;
    const clamped = Math.max(120, Math.min(4096, Math.round(raw)));
    return clamped % 2 === 0 ? clamped : Math.min(4096, clamped + 1);
  };
  return {
    width: clampEven(Number(size?.width), DEFAULT_CUSTOM_ASPECT_SIZE.width),
    height: clampEven(Number(size?.height), DEFAULT_CUSTOM_ASPECT_SIZE.height),
  };
}

/**
 * Resolves pixel canvas dimensions for preview, export, and motion tracking.
 */
export function resolveAspectDimensions(
  aspectRatio: AspectRatio,
  customSize?: CustomAspectSize | null,
  baseShortEdge = 1080,
): { w: number; h: number } {
  if (aspectRatio === '9:16') {
    return { w: baseShortEdge, h: Math.round((baseShortEdge * 16) / 9) };
  }
  if (aspectRatio === '1:1') {
    return { w: baseShortEdge, h: baseShortEdge };
  }
  if (aspectRatio === '4:3') {
    return { w: Math.round((baseShortEdge * 4) / 3), h: baseShortEdge };
  }
  if (aspectRatio === 'custom') {
    const clean = clampCustomAspectSize(customSize);
    if (baseShortEdge === 1080) {
      return { w: clean.width, h: clean.height };
    }
    const scale = baseShortEdge / Math.max(1, Math.min(clean.width, clean.height));
    const even = (n: number) => Math.max(120, Math.min(4096, Math.round(n / 2) * 2));
    return { w: even(clean.width * scale), h: even(clean.height * scale) };
  }
  return { w: Math.round((baseShortEdge * 16) / 9), h: baseShortEdge };
}
