/**
 * Export size, frame rate and quality choices, shared by every exporter.
 */

/** Short-edge presets (e.g. 1080p = 1920×1080 at 16:9), plus the fixed 9:16 vertical. */
export const EXPORT_RESOLUTIONS = [
  { id: '2160p', shortEdge: 2160, label: '4K (2160p)' },
  { id: '1440p', shortEdge: 1440, label: '2K (1440p)' },
  { id: '1080p', shortEdge: 1080, label: 'Full HD (1080p)' },
  { id: '720p', shortEdge: 720, label: 'HD (720p)' },
  { id: '540p', shortEdge: 540, label: 'qHD (540p)' },
  { id: '480p', shortEdge: 480, label: 'SD (480p)' },
  { id: '360p', shortEdge: 360, label: 'Low (360p)' },
  { id: '240p', shortEdge: 240, label: 'Very low (240p)' },
] as const;

export type ExportResolutionPreset = (typeof EXPORT_RESOLUTIONS)[number]['id'] | 'vertical';

export function shortEdgeForPreset(preset: ExportResolutionPreset): number {
  return EXPORT_RESOLUTIONS.find((r) => r.id === preset)?.shortEdge ?? 1080;
}

export const EXPORT_FRAME_RATES = [
  { value: 23.976, label: '23.976 fps (film, NTSC)' },
  { value: 24, label: '24 fps (film)' },
  { value: 25, label: '25 fps (PAL)' },
  { value: 29.97, label: '29.97 fps (NTSC)' },
  { value: 30, label: '30 fps (default)' },
  { value: 50, label: '50 fps (PAL smooth)' },
  { value: 59.94, label: '59.94 fps (NTSC smooth)' },
  { value: 60, label: '60 fps (smooth)' },
] as const;

export type ExportQuality = 'draft' | 'standard' | 'high' | 'max';

export const EXPORT_QUALITIES: Array<{ id: ExportQuality; label: string; bitsPerPixel: number }> = [
  { id: 'draft', label: 'Draft (smallest file)', bitsPerPixel: 0.05 },
  { id: 'standard', label: 'Standard', bitsPerPixel: 0.11 },
  { id: 'high', label: 'High', bitsPerPixel: 0.17 },
  { id: 'max', label: 'Maximum (largest file)', bitsPerPixel: 0.26 },
];

export interface ExportPrefs {
  resolution: ExportResolutionPreset;
  fps: number;
  quality: ExportQuality;
}

const PREFS_KEY = 'sermoncutter.exportPrefs';
const DEFAULT_PREFS: ExportPrefs = { resolution: '1080p', fps: 30, quality: 'standard' };

/** The export choices used last time, so the dialog opens the way the user left it. */
export function loadExportPrefs(): ExportPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<ExportPrefs>;
    const resolution =
      raw.resolution === 'vertical' || EXPORT_RESOLUTIONS.some((r) => r.id === raw.resolution)
        ? (raw.resolution as ExportResolutionPreset)
        : DEFAULT_PREFS.resolution;
    const fps = EXPORT_FRAME_RATES.some((r) => r.value === raw.fps) ? (raw.fps as number) : DEFAULT_PREFS.fps;
    const quality = EXPORT_QUALITIES.some((q) => q.id === raw.quality)
      ? (raw.quality as ExportQuality)
      : DEFAULT_PREFS.quality;
    return { resolution, fps, quality };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveExportPrefs(patch: Partial<ExportPrefs>): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...loadExportPrefs(), ...patch }));
  } catch {
    // Storage unavailable: choices just won't be remembered
  }
}

/** Bits per second for an H.264 export of this size, frame rate and quality. */
export function videoBitrateFor(
  width: number,
  height: number,
  fps: number,
  quality: ExportQuality = 'standard',
): number {
  const bpp = EXPORT_QUALITIES.find((q) => q.id === quality)?.bitsPerPixel ?? 0.11;
  // Higher frame rates need less than proportionally more bits (frames are more alike)
  const effectiveFps = 30 * Math.pow(Math.max(1, fps) / 30, 0.75);
  const bps = width * height * effectiveFps * bpp;
  return Math.round(Math.min(120_000_000, Math.max(250_000, bps)));
}

export function audioBitrateFor(quality: ExportQuality = 'standard'): number {
  return quality === 'high' || quality === 'max' ? 192_000 : 128_000;
}

/** Keyframe every ~2 seconds, whatever the frame rate. */
export function keyFrameInterval(fps: number): number {
  return Math.max(1, Math.round(fps * 2));
}

/** H.264 needs even dimensions. */
export function evenDimension(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}

// H.264 levels: [level_idc, max macroblocks per frame, max macroblocks per second]
const H264_LEVELS: Array<[number, number, number]> = [
  [0x1e, 1620, 40_500], // 3.0
  [0x1f, 3600, 108_000], // 3.1
  [0x20, 5120, 216_000], // 3.2
  [0x28, 8192, 245_760], // 4.0
  [0x2a, 8704, 522_240], // 4.2
  [0x32, 22_080, 589_824], // 5.0
  [0x33, 36_864, 983_040], // 5.1
  [0x34, 36_864, 2_073_600], // 5.2
  [0x3c, 139_264, 4_177_920], // 6.0
];

/** The lowest H.264 level that fits this frame size and rate, as a hex byte (e.g. "28"). */
export function h264LevelFor(width: number, height: number, fps: number): string {
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  const mbps = mbs * Math.ceil(fps);
  const level = H264_LEVELS.find(([, maxFs, maxMbps]) => mbs <= maxFs && mbps <= maxMbps) ?? H264_LEVELS.at(-1)!;
  return level[0].toString(16).padStart(2, '0');
}

/**
 * Finds an H.264 encoder setup this machine accepts for the requested size and rate: the right
 * level for the size, then a lower profile, then software encoding if the GPU can't do it
 * (common for 4K on older hardware).
 */
export async function resolveH264EncoderConfig(
  baseCodec: string,
  width: number,
  height: number,
  fps: number,
  bitrate: number,
): Promise<VideoEncoderConfig> {
  const level = h264LevelFor(width, height, fps);
  const baseProfile = /^avc1\.([0-9a-f]{4})/i.exec(baseCodec)?.[1] ?? '6400';
  const profiles = [...new Set([baseProfile, '6400', '4d00', '4200'])];
  const accelerations: HardwareAcceleration[] = ['prefer-hardware', 'no-preference', 'prefer-software'];
  for (const hardwareAcceleration of accelerations) {
    for (const profile of profiles) {
      const config: VideoEncoderConfig = {
        codec: `avc1.${profile}${level}`,
        width,
        height,
        bitrate,
        framerate: fps,
        hardwareAcceleration,
      };
      try {
        const sup = await VideoEncoder.isConfigSupported(config);
        if (sup.supported) return config;
      } catch {
        // Try the next combination
      }
    }
  }
  throw new Error(
    `This computer can't encode H.264 video at ${width}×${height}, ${fps} fps. Try a lower resolution or frame rate.`,
  );
}
