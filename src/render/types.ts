import type {
  AspectRatio,
  BrandConfig,
  Cut,
  OverlayBackground,
  OverlayDesignDefaults,
  TrackType,
  WordToken,
} from '../types/project';

export type Canvas2DContext =
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D;

export interface ResolvedMediaAsset {
  kind: 'image' | 'video';
  source: CanvasImageSource;
  width: number;
  height: number;
}

export interface FrameContext {
  width: number;
  height: number;
  aspectRatio: AspectRatio;
  transparentOnly?: boolean;
  includeBrollInTransparent?: boolean;
  brand: BrandConfig;
  words: WordToken[];
  cuts: Cut[];
  clipRange: { start: number; end: number };
  currentTimeSec: number;
  mediaAssets: Record<string, ResolvedMediaAsset>;
  speakerMediaRef?: string | null;
  showChurchWatermark?: boolean;
  speakerName?: string;
  sermonTitle?: string;
  /** Project-wide default looks for scripture and quote overlays. */
  scriptureDesign?: OverlayDesignDefaults;
  quoteDesign?: OverlayDesignDefaults;
  titleDesign?: OverlayDesignDefaults;
  nowMinisteringDesign?: OverlayDesignDefaults;
  pointsDesign?: OverlayDesignDefaults;
  baseBackground?: OverlayBackground;
  /** The sermon has picture (speaker video / video clips), so live crops of the preacher make sense. */
  hasVideo?: boolean;
  /** Project-wide profile picture for Now Ministering (Media Library image ref). */
  speakerPhotoBlobRef?: string;
  /**
   * The canvas being drawn into, holding everything composited so far (video, base layer, lower overlays).
   * Glass panels blur it; avatars and the speaker cutout crop the preacher out of it.
   */
  backdrop?: HTMLCanvasElement | OffscreenCanvas;
  /**
   * Set only while a lower third draws: its layout width is the frame width times this (text size
   * is unchanged), so the user can narrow the card/bar.
   */
  lowerThirdWidth?: number;
}

export interface OverlayTemplate<P = Record<string, unknown>> {
  id: string;
  type: TrackType;
  name: string;
  defaultParams: P;
  draw(
    ctx: Canvas2DContext,
    t: number,
    duration: number,
    props: P,
    frame: FrameContext,
  ): void;
}
