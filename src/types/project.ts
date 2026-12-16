import type { CustomThemeSpec } from './customTheme';
import type { EffectPayload } from './effect';

export type AspectRatio = '16:9' | '9:16' | '1:1' | '4:3' | 'custom';

export interface CustomAspectSize {
  width: number;
  height: number;
}
export type TrackType =
  | 'title'
  | 'nowMinistering'
  | 'scripture'
  | 'punchline'
  | 'broll'
  | 'caption'
  | 'text'
  | 'shape'
  | 'points'
  | 'effect';
export type ClipStatus = 'suggested' | 'accepted' | 'rejected';
export type ClipSource = 'auto' | 'manual';
export type BlendMode =
  | 'source-over'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'luminosity';

export const ALL_BLEND_MODES: Array<{ value: BlendMode; label: string }> = [
  { value: 'source-over', label: 'Normal' },
  { value: 'multiply', label: 'Multiply' },
  { value: 'screen', label: 'Screen' },
  { value: 'overlay', label: 'Overlay' },
  { value: 'darken', label: 'Darken' },
  { value: 'lighten', label: 'Lighten' },
  { value: 'color-dodge', label: 'Color Dodge' },
  { value: 'color-burn', label: 'Color Burn' },
  { value: 'hard-light', label: 'Hard Light' },
  { value: 'soft-light', label: 'Soft Light' },
  { value: 'difference', label: 'Difference' },
  { value: 'exclusion', label: 'Exclusion' },
  { value: 'luminosity', label: 'Luminosity' },
];

export type PunchlineDensity = 'light' | 'normal' | 'dense';
export type BrollCoverage = 'key-moments' | 'normal' | 'heavy';
export type DatedRisk = 'high' | 'medium' | 'low';
export type DatedSuggestion = 'cut' | 'trim' | 'keep';

export interface WordToken {
  index: number;
  start: number;
  end: number;
  text: string;
  clean: string;
}

export interface TranscriptLine {
  id: string;
  startWord: number;
  endWord: number;
  startTime: number;
  endTime: number;
  text: string;
}

export interface ClipWarning {
  code:
    | 'misattribution'
    | 'named-not-read'
    | 'conflict'
    | 'high-mismatch'
    | 'replace-with-broll'
    | 'low-confidence';
  message: string;
}

export interface VerseTimingSpan {
  verse: number;
  startWord: number;
  endWord: number;
  startTime: number;
  endTime: number;
}

export interface ScriptureReadSpan {
  startWord: number;
  endWord: number;
  startTime: number;
  endTime: number;
  verses: VerseTimingSpan[];
}

export interface ScriptureCallback {
  startWord: number;
  endWord: number;
  startTime: number;
  endTime: number;
  kind: 'callback' | 'allusion';
  evidence: string;
}

export interface ScriptureMisattribution {
  spokenRef: string;
  actualRef: string;
  actualBook: string;
  actualChapter: number;
  actualVerseStart: number;
  actualVerseEnd: number;
  confidence: number;
}

export interface OverlayAnimationTiming {
  /** Card/overlay container fade/slide entrance duration in seconds. Independent of clip duration. */
  animInSec?: number;
  /** Exit animation duration in seconds at end of clip. */
  animOutSec?: number;
  /** Fixed text entrance/reveal duration in seconds (not stretched by extending clip end). */
  textInSec?: number;
  /** Delay in seconds from clip start before text animation starts. */
  textDelaySec?: number;
}

/**
 * Theme packs shared by every overlay family (scripture, quote, title, now ministering, points).
 * ember/lecture/poster/editorial are the original four; glass, cutout, widget, pills and broadcast
 * came from the second batch of reference designs; workshop, spotlight, card, frames, notify and rings
 * from the third.
 */
export type BuiltinOverlayStyle =
  | 'ember'
  | 'lecture'
  | 'poster'
  | 'editorial'
  | 'glass'
  | 'cutout'
  | 'widget'
  | 'pills'
  | 'broadcast'
  | 'workshop'
  | 'spotlight'
  | 'card'
  | 'frames'
  | 'notify'
  | 'rings';

/** A built-in theme pack, or an imported theme template (`custom:<id>`, see customTheme.ts). */
export type OverlayDesignStyle = BuiltinOverlayStyle | `custom:${string}`;

/** Overlay families that follow a theme pack. */
export type OverlayFamily = 'scripture' | 'quote' | 'title' | 'nowMinistering' | 'points';
export type OverlayLayout = 'fullscreen' | 'lower-third';
export type OverlayBackgroundKind = 'none' | 'color' | 'gradient' | 'image' | 'video';

/**
 * A user-chosen backdrop. Full screen: fills the frame. Lower third: fills the card's main surface.
 * Any unset colour falls back to the active style's own colour.
 */
export interface OverlayBackground {
  kind: OverlayBackgroundKind;
  color?: string;
  gradientFrom?: string;
  gradientTo?: string;
  /** Degrees; 0 = left→right, 90 = top→bottom. */
  gradientAngle?: number;
  mediaBlobRef?: string;
  mediaName?: string;
  /** 0–0.9 darkening layer over image/video (or over the sermon video for 'none'). */
  dim?: number;
  /** Blur radius in px at 1080p, image/video only. */
  blur?: number;
  /** Wash image/video with the style colour (duotone-like). */
  tintWithStyleColor?: boolean;
}

/** Project-wide default look for one overlay family (scriptures or quotes). */
export interface OverlayDesignDefaults {
  style: OverlayDesignStyle;
  layout: OverlayLayout;
  /**
   * When not false, the layout follows the media: lower third over a video, full screen for audio-only
   * sermons. Picking a layout explicitly in Settings sets this to false.
   */
  autoLayout?: boolean;
  /** Signature colour of the style (Ember coral, Lecture panel, Poster blue, Editorial orange). */
  color?: string;
  background: OverlayBackground;
  /** Lower-third position and size for this overlay family. */
  lowerThird?: LowerThirdAdjust;
}

/**
 * Moves and resizes a lower third (e.g. to keep it off the preacher's mouth).
 * All fields optional; missing = the design's own placement.
 */
export interface LowerThirdAdjust {
  /** Extra lift from the bottom, as a fraction of the frame height (0 – 0.6). */
  raise?: number;
  /** Uniform size (0.5 – 1.5). */
  size?: number;
  /** Width of the card/bar relative to the design's own (0.35 – 1). */
  width?: number;
}

/** Per-clip override; any field left undefined uses the project default. */
export interface OverlayDesignOverride {
  style?: OverlayDesignStyle;
  color?: string;
  background?: OverlayBackground;
  lowerThird?: LowerThirdAdjust;
}

export interface ScripturePayload extends OverlayAnimationTiming {
  /** Legacy look. 'polarity-flip' still renders the kinetic black/white mode; anything else uses `design`. */
  styleTheme?: 'editorial-card' | 'polarity-flip';
  layout?: OverlayLayout;
  design?: OverlayDesignOverride;
  /** Keep this clip's look when another scripture's design is applied to all. */
  designLocked?: boolean;
  reference: string;
  book: string;
  chapter: number;
  verseStart: number;
  verseEnd: number;
  version: string | null;
  namedAtWordIndex: number | null;
  namedAtTime: number | null;
  readSpans: ScriptureReadSpan[];
  callbacks: ScriptureCallback[];
  kind: 'read' | 'quoted' | 'allusion';
  textSource: 'kjv' | 'spoken' | 'manual';
  kjvText: string;
  spokenText: string;
  manualText: string;
  versesList: Array<{ verse: number; text: string }>;
  mismatchScore: number;
  wordSync: boolean;
  misattribution: ScriptureMisattribution | null;
  namedWithoutReading: boolean;
  blendMode: BlendMode;
  trackingAmplitude: number;
}

export type PunchlineVariant =
  | 'gradient-blend-expand'
  | 'large-centered'
  | 'left-accent-bar'
  | 'highlight-sweep'
  | 'polarity-flip';

export interface PunchlinePayload extends OverlayAnimationTiming {
  displayText: string;
  score: number;
  star: boolean;
  /** Legacy animation variant. Only 'polarity-flip' still changes the look; others use `design`. */
  variant: PunchlineVariant;
  placement: 'fullscreen' | 'lower-third';
  design?: OverlayDesignOverride;
  /** Keep this clip's look when another quote's design is applied to all. */
  designLocked?: boolean;
  startWord: number;
  endWord: number;
  blendMode: BlendMode;
  trackingAmplitude: number;
}

/** One beat of a long story: a stretch of the sermon and what the B-roll should show there. */
export interface BrollShot {
  id: string;
  start: number;
  end: number;
  startWord: number;
  endWord: number;
  summary: string;
  /** Legacy (older projects generated image/video prompts); no longer produced. */
  imagePrompt?: string;
  videoPrompt?: string;
  mediaBlobRef?: string;
  mediaType?: 'image' | 'video';
  mediaName?: string;
}

/**
 * A place in the sermon that needs B-roll. The app only says where and what it should be about; the
 * user makes or finds the footage and drops it in (mediaBlobRef). Without media nothing is drawn in
 * the export, so the speaker stays on screen.
 */
export interface BrollPayload {
  /** What the B-roll should be about (one sentence). */
  summary: string;
  /** Short storyline: what happens in the story, to brief whoever makes the footage. */
  storyline?: string;
  storyType: 'personal' | 'imagined' | 'bible-retelling' | 'analogy';
  brollNeeded: boolean;
  optional: boolean;
  replacesScripturePause?: boolean;
  /** Legacy (older projects generated image/video prompts); no longer produced. */
  imagePrompt?: string;
  videoPrompt?: string;
  /** Storyline beats for long stories (each can take its own media). */
  shots: BrollShot[];
  mediaBlobRef?: string;
  mediaType?: 'image' | 'video';
  mediaName?: string;
  transition: 'crossfade' | 'push';
  blendMode?: BlendMode;
  opacity?: number;
  startWord: number;
  endWord: number;
}

export type CaptionBlendMode = BlendMode | 'color' | 'lighter';

export type CaptionAnimationStyle =
  // Legacy aliases kept for full backward compatibility
  | 'pop-word'
  | 'highlight-pill'
  | 'typewriter'
  | 'slide-up-reveal'
  | 'fade-smooth'
  | 'karaoke-fill'
  | 'glitch-jitter'
  | 'uppercase-slam'
  // Directional & Smooth Fades
  | 'fade_bottom_right'
  | 'fade_bottom_left'
  | 'fade_top_right'
  | 'fade_top_left'
  | 'fade_zoom'
  | 'fade_in'
  | 'fade_left'
  | 'fade_right'
  | 'fade_top'
  | 'fade_bottom'
  | 'slide'
  // Creator Impact & Viral Hooks
  | 'bounce'
  | 'hormozi'
  | 'shockwave_pop'
  | 'giant_pop'
  | 'elastic_snap'
  | 'magnify_lens'
  | 'double_take'
  | 'laser_underline'
  | 'speed_warp'
  | 'target_lock'
  | 'stock_spike'
  | 'stencil_stamp'
  | 'pop_out_3d'
  | 'electric_sparks'
  | 'zoom_punch'
  | 'stomp_impact'
  | 'tilt'
  | 'tilt_pop'
  | 'flash'
  // Cinematic & Film FX
  | 'shimmer_sweep'
  | 'smoke_disperse'
  | 'film_burn'
  | 'rack_focus'
  | 'spotlight_beam'
  | 'anamorphic_flare'
  | 'letterbox_unfold'
  | 'shutter_strobe'
  | 'ink_bleed'
  | 'projector_8mm'
  | 'blur_in'
  // Cyberpunk, Retro & Gaming
  | 'matrix_cascade'
  | 'pixel_decrypt'
  | 'crt_scanline'
  | 'neon_ignition'
  | 'vhs_tracking'
  | 'holo_projector'
  | 'coin_blink'
  | 'terminal_ascii'
  | 'synthwave_warp'
  | 'packet_burst'
  | 'glitch'
  | 'glow'
  | 'neon_glow'
  // Fluid Physics & Kinetic Motion
  | 'jelly_jiggle'
  | 'liquid_drop'
  | 'pendulum_swing'
  | 'magnet_snap'
  | 'helium_float'
  | 'slingshot_pull'
  | 'vortex_swirl'
  | 'wind_gust'
  | 'boomerang_toss'
  | 'spring_recoil'
  | 'wave'
  | 'shake'
  | 'shake_fire'
  // Editorial, Fashion & Graphic Design
  | 'marker_sweep'
  | 'headline_slam'
  | 'negative_invert'
  | 'swiss_split'
  | 'ribbon_unroll'
  | 'weight_morph'
  | 'sticker_peel'
  | 'tower_drop'
  | 'gold_foil'
  | 'paper_cutout'
  | 'spin_pop'
  | 'rainbow_cycle'
  | 'ghost_echo'
  | 'karaoke'
  | 'boxjump'
  | 'box_pill'
  | 'flip'
  | 'flip_3d'
  | 'none'
  | 'static';

export type CaptionTextTransform = 'uppercase' | 'capitalize' | 'lowercase' | 'none';
export type CaptionBgStyle = 'none' | 'solid' | 'pill' | 'pattern';
export type CaptionBgPattern = 'stripes' | 'dots' | 'grid' | 'carbon' | 'hazard' | 'custom';
export type CaptionAnimScope = 'word' | 'group';

export type CaptionPathShape =
  | 'none'
  | 'arc_up'
  | 'arc_down'
  | 'wave_s'
  | 'wave_double'
  | 'circle_ring'
  | 'spiral'
  | 'diagonal_slant'
  | 'arch_bridge'
  | 'v_zigzag'
  | 'custom_drawn';

export interface CaptionPathPoint {
  x: number;
  y: number;
}

export interface CaptionPathConfig {
  shape: CaptionPathShape;
  curvature: number;
  radius: number;
  angle: number;
  autoOrient?: boolean;
  closedLoop?: boolean;
  customPoints?: CaptionPathPoint[] | null;
}

export type CaptionPerspectivePreset =
  | 'none'
  | 'star_wars'
  | 'billboard_left'
  | 'billboard_right'
  | 'ground_floor'
  | 'ceiling_tilt'
  | 'isometric_left'
  | 'isometric_right'
  | 'hero_3d_pop'
  | 'custom_3d';

export interface CaptionPerspectiveConfig {
  preset: CaptionPerspectivePreset;
  rotateX: number;
  rotateY: number;
  rotateZ: number;
  depth: number;
  zDist: number;
  vpY: number;
}

export interface CaptionWordItem {
  word: string;
  start: number;
  end: number;
  customAnim?: CaptionAnimationStyle | null;
  customColor?: string | null;
  customBg?: string | null;
  customBlendMode?: CaptionBlendMode | null;
  emoji?: string | null;
}

export interface CaptionStackLineStyle {
  fontFamily?: string | 'inherit';
  fontSize?: number | 'inherit';
  fontWeight?: number | 'inherit';
  textTransform?: CaptionTextTransform | 'inherit';
  letterSpacing?: number | 'inherit';
  textColor?: string | 'inherit';
  highlightColor?: string | 'inherit';
  strokeColor?: string | 'inherit';
  strokeWidth?: number | 'inherit';
  shadowColor?: string | 'inherit';
  shadowBlur?: number | 'inherit';
  shadowOffsetY?: number | 'inherit';
  shadowOpacity?: number | 'inherit';
  bgStyle?: CaptionBgStyle | 'inherit';
  bgColor?: string | 'inherit';
  bgOpacity?: number | 'inherit';
  bgPadding?: number | 'inherit';
  bgRadius?: number | 'inherit';
  bgPattern?: CaptionBgPattern;
  bgPatternImgUrl?: string | null;
  animation?: CaptionAnimationStyle | 'inherit';
  animScope?: CaptionAnimScope | 'inherit';
  blendMode?: CaptionBlendMode | 'inherit';
  pathShape?: CaptionPathShape | 'inherit';
  pathCurvature?: number | 'inherit';
  pathCustomPoints?: CaptionPathPoint[] | null;
  perspPreset?: CaptionPerspectivePreset | 'inherit';
  perspRotateX?: number | 'inherit';
  perspRotateY?: number | 'inherit';
}

export interface CaptionStackLine {
  id: string;
  label: string;
  zIndex: number;
  wordIndices: number[];
  style: CaptionStackLineStyle;
}

export interface CaptionStackGlobalBg {
  style: CaptionBgStyle | 'inherit';
  color: string;
  opacity: number;
  padding: number;
  radius: number;
  pattern?: CaptionBgPattern;
  patternImgUrl?: string | null;
  patternFileName?: string | null;
}

export type CaptionStackPresetId =
  | '1line'
  | '2stack'
  | '3stack'
  | 'middle_hero'
  | 'headline_punch'
  | 'custom'
  | string;

export interface CaptionStackLayout {
  preset: CaptionStackPresetId;
  lineGap: number;
  textAlign: 'center' | 'left' | 'right';
  globalBg?: CaptionStackGlobalBg;
  stacks: CaptionStackLine[];
  wordsTotal?: number;
}

export interface CaptionSavedStackPreset {
  id: string;
  name: string;
  lineGap: number;
  textAlign: 'center' | 'left' | 'right';
  globalBg: CaptionStackGlobalBg | null;
  stacks: Array<{
    label: string;
    zIndex: number;
    ratio: number;
    style: CaptionStackLineStyle;
  }>;
}

export interface CaptionPayload extends OverlayAnimationTiming {
  text: string;
  words?: WordToken[];
  wordItems?: CaptionWordItem[];
  animationStyle: CaptionAnimationStyle;
  fontFamily: string;
  fontSize: number;
  fontWeight: 400 | 500 | 600 | 700 | 800 | 900;
  textTransform?: CaptionTextTransform;
  letterSpacing?: number;
  textColor: string;
  activeWordColor: string;
  backgroundColor: string;
  backgroundOpacity: number;
  bgStyle?: CaptionBgStyle;
  bgPattern?: CaptionBgPattern;
  bgPatternImgUrl?: string | null;
  bgPadding?: number;
  bgRadius?: number;
  strokeColor: string;
  strokeWidth: number;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetY?: number;
  shadowOpacity?: number;
  opacity: number;
  blendMode: BlendMode | CaptionBlendMode;
  positionY: number;
  maxWordsPerLine: number;
  uppercase: boolean;
  animScope?: CaptionAnimScope;
  animScale?: number;
  inactiveDim?: number;
  path?: CaptionPathConfig;
  perspective?: CaptionPerspectiveConfig;
  stackLayout?: CaptionStackLayout | null;
}

export type TitleStyleTheme = 'lumis' | 'papaya' | 'bold-stacked' | 'alex-card' | 'kinetic-blend';

/** Text slots on title / now-ministering cards that can be hidden one by one. */
export type CardTextField = 'label' | 'role' | 'church' | 'details' | 'subtitle' | 'speaker';

export interface TitlePayload extends OverlayAnimationTiming {
  title: string;
  subtitle: string;
  churchName: string;
  /** Speaker shown on this card; empty = the project's speaker. */
  speakerName?: string;
  /** Text slots switched off on this card. */
  hiddenFields?: CardTextField[];
  /** Layout: 'intro-full' = full screen, 'lower-third' = over the video. */
  variant: 'intro-full' | 'lower-third';
  blendMode: BlendMode;
  trackingAmplitude: number;
  /** Legacy look, no longer drawn (titles follow the theme pack). */
  styleTheme?: TitleStyleTheme;
  /** Extra detail line, e.g. "Sunday Service · 10:00 AM". */
  details?: string;
  design?: OverlayDesignOverride;
  /** Keep this clip's look when another title's design is applied to all. */
  designLocked?: boolean;
}

export type NowMinisteringStyleTheme = 'editorial-bento' | 'diagonal-marquee' | 'alex-card' | 'lumis' | 'papaya' | 'bold-stacked';

/** Where the profile picture comes from. auto = photo if set, else a live crop of the preacher, else initials. */
export type SpeakerPhotoMode = 'auto' | 'photo' | 'live' | 'initials' | 'none';

export interface NowMinisteringPayload extends OverlayAnimationTiming {
  speakerName: string;
  label: string;
  /** Layout: 'card' = full screen, 'lower-third' = over the video. */
  variant: 'card' | 'lower-third';
  blendMode: BlendMode;
  trackingAmplitude: number;
  /** Legacy look, no longer drawn (now ministering follows the theme pack). */
  styleTheme?: NowMinisteringStyleTheme;
  /** e.g. "Senior Pastor", "Guest Minister". */
  role?: string;
  /** Church shown on this card; empty = the project's church. */
  churchName?: string;
  /** Free extra line, e.g. "Sunday Service · 10 AM". */
  details?: string;
  /** Text slots switched off on this card. */
  hiddenFields?: CardTextField[];
  /** Media Library image used as the profile picture. */
  photoBlobRef?: string;
  photoMode?: SpeakerPhotoMode;
  design?: OverlayDesignOverride;
  /** Keep this clip's look when another now-ministering design is applied to all. */
  designLocked?: boolean;
}

/** One point of a list the preacher counts through ("5 ways to be favoured…"). */
export interface SermonPoint {
  text: string;
  /** Timeline time (same clock as clip.start) when the point is spoken; it appears then. */
  atSec: number;
  /** Optional word index where the point starts, for re-timing after edits. */
  startWord?: number;
}

export interface PointsPayload extends OverlayAnimationTiming {
  /** Heading, e.g. "5 ways to be favoured by God and men". */
  title: string;
  items: SermonPoint[];
  /** Where the heading is said; the card appears from here. */
  titleWord?: number;
  layout?: OverlayLayout;
  design?: OverlayDesignOverride;
  designLocked?: boolean;
  /** Earlier points get ticked as the next one arrives (default true). */
  tickPrevious?: boolean;
  blendMode: BlendMode;
  trackingAmplitude: number;
}

export type TextOverlayPreset =
  | 'plain-clean'
  | 'bold-headline'
  | 'lower-third-clean'
  | 'typewriter-editorial'
  | '3d-gold-extrude'
  | '3d-chrome-bevel'
  | '3d-neon-cyber'
  | '3d-flip-reveal';

export type TextOverlayAnimation =
  | 'none'
  | 'fade-up'
  | 'pop-spring'
  | 'slide-left'
  | 'typewriter'
  | '3d-tumble-in'
  | '3d-flip-x'
  | '3d-zoom-swing'
  | 'pulse-float';

export interface TextElementPayload extends OverlayAnimationTiming {
  text: string;
  subtext?: string;
  preset: TextOverlayPreset;
  animation: TextOverlayAnimation;
  fontFamily: string;
  fontSize: number;
  fontWeight: 400 | 600 | 700 | 800 | 900;
  letterSpacing?: number;
  textAlign?: 'left' | 'center' | 'right';
  color: string;
  accentColor: string;
  bgColor?: string;
  bgOpacity?: number;
  bgRadius?: number;
  strokeColor?: string;
  strokeWidth?: number;
  shadowBlur?: number;
  /** Depth extrusion distance (px) for 3D titles (0 = flat ordinary text). */
  depth3d?: number;
  tiltXDeg?: number;
  tiltYDeg?: number;
  blendMode: BlendMode;
}

export type ShapeKind =
  | 'square'
  | 'rectangle'
  | 'rounded-rect'
  | 'outline-box'
  | 'circle'
  | 'oval'
  | 'pill'
  | 'triangle'
  | 'diamond'
  | 'pentagon'
  | 'hexagon'
  | 'star'
  | 'arrow-right'
  | 'left-arrow'
  | 'line-divider'
  | 'corner-brackets'
  | 'glass-card'
  | 'badge-live'
  | 'checkmark-badge'
  | 'lower-third-bar'
  | 'progress-bar'
  | 'callout-box';

export type ShapeOverlayAnimation =
  | 'none'
  | 'fade'
  | 'scale-pop'
  | 'slide-in'
  | 'draw-stroke'
  | 'pulse'
  | 'spin-slow';

export interface ShapeElementPayload extends OverlayAnimationTiming {
  shapeKind: ShapeKind;
  label?: string;
  labelColor?: string;
  fillColor: string;
  fillColor2?: string;
  useGradient?: boolean;
  fillOpacity: number;
  strokeColor: string;
  strokeWidth: number;
  cornerRadius?: number;
  glowColor?: string;
  glowBlur?: number;
  widthRatio?: number;
  heightRatio?: number;
  animation: ShapeOverlayAnimation;
  blendMode: BlendMode;
}

export type TrackPayload =
  | { type: 'title'; data: TitlePayload }
  | { type: 'nowMinistering'; data: NowMinisteringPayload }
  | { type: 'scripture'; data: ScripturePayload }
  | { type: 'punchline'; data: PunchlinePayload }
  | { type: 'broll'; data: BrollPayload }
  | { type: 'caption'; data: CaptionPayload }
  | { type: 'text'; data: TextElementPayload }
  | { type: 'shape'; data: ShapeElementPayload }
  | { type: 'points'; data: PointsPayload }
  | { type: 'effect'; data: EffectPayload };

export type KeyframeEasingPreset =
  | 'linear'
  | 'ease-in'
  | 'ease-out'
  | 'ease-in-out'
  | 'hold'
  | 'bezier';

export interface KeyframePoint {
  id: string;
  /** Time offset in seconds relative to element timeline start. */
  time: number;
  value: number;
  easing: KeyframeEasingPreset;
  /** Normalized cubic-bezier handles `[x1, y1, x2, y2]` used when `easing === 'bezier'`. */
  bezier?: [number, number, number, number];
}

export type KeyframeTrackProperty =
  | 'posX'
  | 'posY'
  | 'scale'
  | 'rotation'
  | 'opacity'
  | 'volume'
  | 'speed'
  | 'brightness'
  | 'contrast'
  | 'saturation'
  | 'temperature'
  | 'hueRotate'
  | 'blur'
  | 'vignette';

export interface ElementColorGrading {
  brightness?: number;
  contrast?: number;
  saturation?: number;
  temperature?: number;
  hueRotate?: number;
  blur?: number;
  vignette?: number;
  preset?: string;
}

export type ClipMaskMode =
  | 'none'
  | 'rect'
  | 'ellipse'
  | 'polygon'
  | 'brush'
  | 'auto-human'
  | 'ai-subject-brush'
  /** Keep one chosen person (picked with a box/click) and make everything else transparent. */
  | 'person';

/** One tracked position of the kept person, in raw source-frame coordinates [0..1]. */
export interface PersonTrackSample {
  /** Source media time in seconds (the frame of the video file, independent of trims/moves). */
  srcTime: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** True when the person could not be found on this frame and the box was predicted. */
  lost?: boolean;
}

export interface ClipMaskShape {
  /** Normalized horizontal center [0..1] in frame space. */
  cx: number;
  /** Normalized vertical center [0..1] in frame space. */
  cy: number;
  /** Normalized width [0..1] of frame width. */
  w: number;
  /** Normalized height [0..1] of frame height. */
  h: number;
  rotation?: number;
  cornerRadius?: number;
  /** Normalized polygon vertices [0..1] when `mode === 'polygon'`. */
  points?: Array<{ x: number; y: number }>;
}

export interface ClipMaskKeyframeSample {
  /** Offset in seconds relative to element timeline start. */
  time: number;
  cx: number;
  cy: number;
  w?: number;
  h?: number;
  scale?: number;
}

export interface ClipMaskPromptPoint {
  x: number;
  y: number;
  label: 1 | 0;
}

export interface ClipMaskConfig {
  enabled: boolean;
  mode: ClipMaskMode;
  shape: ClipMaskShape;
  /** Compact PNG alpha mask data URL painted by brush/eraser or extracted by AI Subject segmentation. */
  brushMaskDataUrl?: string;
  brushMaskWidth?: number;
  brushMaskHeight?: number;
  /** Initial bounding box `(cx, cy, w, h)` at paint/segmentation time so motion keyframes offset cleanly. */
  brushAnchor?: { cx: number; cy: number; w: number; h: number };
  featherPx: number;
  expansionPx?: number;
  invert: boolean;
  opacity?: number;
  humanThreshold?: number;
  subjectPrompts?: ClipMaskPromptPoint[];
  aiBackend?: 'mediapipe' | 'sam';
  keyframes?: ClipMaskKeyframeSample[];
  /** `mode === 'person'`: box around the person to keep, in raw source-frame coordinates [0..1]. */
  personBox?: { cx: number; cy: number; w: number; h: number };
  /** `mode === 'person'`: source media time (seconds) at which `personBox` was drawn. */
  personAnchorSrcTime?: number;
  /** `mode === 'person'`: the chosen person's tracked box across the clip, sorted by `srcTime`. */
  personTrack?: PersonTrackSample[];
}

export type MotionTrackerEngine = 'hybrid-ai' | 'ai-human' | 'ai-object' | 'optical-flow';
export type MotionTrackSourceType =
  | 'box'
  | 'brush'
  | 'pixel-patch'
  | 'plane'
  | 'ai-person'
  | 'ai-object';

export interface PlanarQuadPoint {
  x: number;
  y: number;
}

export interface MotionTrackSample {
  /** Time offset in seconds relative to element start. */
  time: number;
  /** Normalized horizontal center [0..1] in canvas/frame space. */
  cx: number;
  /** Normalized vertical center [0..1] in canvas/frame space. */
  cy: number;
  /** Normalized bounding box width [0..1]. */
  w: number;
  /** Normalized bounding box height [0..1]. */
  h: number;
  confidence: number;
  isCut?: boolean;
  /** Planar rotation delta in degrees relative to anchor frame (used when tracking planes/patches). */
  rotationDeg?: number;
  /** Planar / patch scale factor relative to anchor frame (default 1). */
  scaleMul?: number;
  /** Optional 4-corner planar quad [TL, TR, BR, BL] in normalized coordinates. */
  corners?: PlanarQuadPoint[];
}

export interface MotionTrackData {
  id: string;
  name: string;
  engine: MotionTrackerEngine;
  sourceType: MotionTrackSourceType;
  /** Whether sample coordinates live in raw source media `[0..1]` or preview canvas `[0..1]` (default `'source'`). */
  coordinateSpace?: 'source' | 'canvas';
  roi: { cx: number; cy: number; w: number; h: number };
  planeCorners?: PlanarQuadPoint[];
  defaultFollowSpeed?: number;
  label?: string;
  sampleFps: number;
  anchorTime: number;
  samples: MotionTrackSample[];
  createdAt: number;
}

export interface MotionTrackBinding {
  sourceClipId: string;
  trackId: string;
  trackPosition?: boolean;
  trackScale?: boolean;
  trackRotation?: boolean;
  followSpeed?: number;
  smoothingWindow?: number;
  offsetX?: number;
  offsetY?: number;
}

export interface ElementTransformAndFx {
  /** Normalized horizontal center offset (-1.5..1.5 of frame width; 0 = natural position). */
  posX?: number;
  /** Normalized vertical center offset (-1.5..1.5 of frame height; 0 = natural position). */
  posY?: number;
  /** Uniform scale multiplier (1 = 100%). */
  scale?: number;
  /** Rotation angle in degrees (-360..360). */
  rotation?: number;
  flipX?: boolean;
  flipY?: boolean;
  /** Playback speed multiplier (0.25..4) for video/audio elements. */
  speed?: number;
  /** Color grading adjustments & quick preset. */
  color?: ElementColorGrading;
  /** Per-property keyframe curves. */
  keyframes?: Partial<Record<KeyframeTrackProperty, KeyframePoint[]>>;
  /** Optional shape, freehand brush, or AI human/subject mask matte. */
  mask?: ClipMaskConfig;
  /** Active/primary motion tracking path (mirrored for legacy compatibility). */
  motionTrack?: MotionTrackData;
  /** Multiple named & renamable motion tracks recorded on this element. */
  motionTracks?: MotionTrackData[];
  /** Currently selected track ID inside `motionTracks`. */
  activeMotionTrackId?: string;
  /** Active binding describing which named track this element follows and its follow speed/attributes. */
  trackBinding?: MotionTrackBinding;
}

export interface Clip extends ElementTransformAndFx {
  id: string;
  track: TrackType;
  trackId?: string;
  /** Optional media clip ID this overlay/caption follows when dragged or rippled. */
  linkedMediaClipId?: string;
  start: number;
  end: number;
  opacity?: number;
  blendMode?: BlendMode;
  payload: TrackPayload;
  status: ClipStatus;
  confidence: number;
  source: ClipSource;
  warnings: ClipWarning[];
  evidence?: string;
  conflictReason?: string;
}

export interface Cut {
  id: string;
  start: number;
  end: number;
  startWord?: number;
  endWord?: number;
  words: string;
  category: string;
  risk: DatedRisk;
  suggestion: DatedSuggestion;
  reason: string;
  status: ClipStatus;
  applied: boolean;
  inClipRange: boolean;
}

export interface StartCandidate {
  wordIndex: number;
  time: number;
  reason: string;
  preview: string;
  confidence: number;
}

export interface EndCandidate {
  wordIndex: number;
  time: number;
  pauseDuration: number;
  score: number;
  reason: string;
  preview: string;
}

export interface BrandConfig {
  churchName: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  backgroundColor: string;
  textColor: string;
  headingFont: string;
  bodyFont: string;
  monoFont: string;
  gradientAngle: number;
}

export interface SpeakerMediaMeta {
  blobRef: string;
  mediaType: 'image' | 'video';
  name: string;
}

export interface ProjectMeta {
  title: string;
  speakerName: string;
  speakerMedia: SpeakerMediaMeta | null;
  brand: BrandConfig;
}

export interface AudioMeta {
  blobRef: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
  duration: number;
  sampleRate: number;
  channels: number;
  peaksReady: boolean;
}

export interface AutoFillSettings {
  titleDuration: number;
  titleIntervalSec: number;
  nowMinisteringDelay: number;
  nowMinisteringDuration: number;
  nowMinisteringIntervalSec: number;
  minGapSec: number;
  minClipSec: number;
}

export interface InstalledBibleVersion {
  id: string;
  name: string;
  format: 'json' | 'xml';
  sourceUrl?: string;
  installedAt: number;
  /** Set for versions downloaded from the online catalog. */
  language?: string;
  /** Copyright / status line from the source file, when it has one. */
  copyright?: string;
  dataset: { books: Array<{ name: string; abbr: string; chapters: string[][] }> };
}

export interface OverlayVisibilitySettings {
  churchWatermark: boolean;
  title: boolean;
  nowMinistering: boolean;
  scripture: boolean;
  punchline: boolean;
  broll: boolean;
  caption?: boolean;
  text?: boolean;
  shape?: boolean;
  points?: boolean;
  effect?: boolean;
}

export type SegmentTransitionType =
  | 'cut'
  | 'crossfade'
  | 'additive-dissolve'
  | 'luma-dissolve'
  | 'fade-black'
  | 'fade-white'
  | 'fade-orange'
  | 'blur-dissolve'
  | 'slide-left'
  | 'slide-right'
  | 'slide-up'
  | 'slide-down'
  | 'cover-left'
  | 'cover-right'
  | 'cover-up'
  | 'reveal-left'
  | 'flip-horizontal'
  | 'flip-vertical'
  | 'wipe'
  | 'wipe-right'
  | 'wipe-up'
  | 'wipe-down'
  | 'wipe-diagonal-tl'
  | 'wipe-diagonal-tr'
  | 'barn-door-open'
  | 'barn-door-close'
  | 'curtain-open'
  | 'venetian-h'
  | 'venetian-v'
  | 'checkerboard'
  | 'iris-in'
  | 'iris-out'
  | 'diamond-iris'
  | 'starburst'
  | 'clock-wipe'
  | 'clock-double'
  | 'box-grow'
  | 'inset-frame'
  | 'zoom-in'
  | 'zoom-out'
  | 'whip-pan-left'
  | 'whip-pan-right'
  | 'spin-cw'
  | 'spin-ccw'
  | 'light-leak'
  | 'film-burn'
  | 'glitch-rgb'
  | 'scanline-slice'
  | 'pixelate'
  | 'letterbox-snap';

export interface SegmentTransition {
  type: SegmentTransitionType;
  durationSec: number;
}

export type AudioTransitionType =
  | 'none'
  | 'micro-declick'
  | 'linear-fade'
  | 'equal-power'
  | 'exponential-cross'
  | 's-curve-smooth'
  | 'dip-silence'
  | 'quick-duck'
  | 'overlap-swell'
  | 'logarithmic-tail'
  | 'lowpass-muffle'
  | 'highpass-thin'
  | 'bandpass-radio'
  | 'telephone-eq'
  | 'sub-bass-drop'
  | 'air-shelf-shimmer'
  | 'notch-scoop'
  | 'tilt-warm-to-bright'
  | 'vowel-formant-sweep'
  | 'muffled-underwater'
  | 'delay-throw'
  | 'slapback-echo'
  | 'ping-pong-echo'
  | 'cathedral-wash'
  | 'room-bloom'
  | 'shimmer-tail'
  | 'dub-feedback'
  | 'reverse-preverb'
  | 'ghost-pre-echo'
  | 'gated-verb-snap'
  | 'tape-stop'
  | 'tape-start'
  | 'vinyl-brake'
  | 'vinyl-spinback'
  | 'pitch-dip'
  | 'wow-flutter-fade'
  | 'bitcrush-fade'
  | 'sample-hold-freeze'
  | 'cassette-click-fade'
  | 'saturation-warmth'
  | 'pan-left-to-right'
  | 'pan-right-to-left'
  | 'stereo-widen-in'
  | 'stereo-collapse'
  | 'tremolo-pulse'
  | 'trance-gate'
  | 'noise-whoosh'
  | 'sub-boom-impact'
  | 'reverse-cymbal-swell'
  | 'whisper-duet';

export interface AudioSegmentTransition {
  type: AudioTransitionType;
  durationSec: number;
}

export interface MediaItemTranscript {
  wordCount: number;
  durationSec: number;
  words: WordToken[];
  lines: TranscriptLine[];
  transcribedAt: number;
}

export interface SubprojectDef {
  id: string;
  name: string;
  durationSec: number;
  reelDraftId: string;
  segments: ReelSegment[];
  title?: string;
  caption?: string;
  ctaOverlay?: string;
  showCta?: boolean;
  showContextBridge?: boolean;
  updatedAt: number;
}

export interface MediaLibraryItem {
  id: string;
  kind: 'video' | 'audio' | 'image' | 'subproject';
  name: string;
  blobRef: string;
  subprojectId?: string;
  mimeType: string;
  fileSize: number;
  durationSec: number;
  width?: number;
  height?: number;
  audioBlobRef?: string;
  /** Optional individual transcript generated or linked for this media item so dragging it onto the timeline auto-creates captions. */
  transcript?: MediaItemTranscript;
  addedAt: number;
}

export interface ProjectTranscriptAsset {
  id: string;
  name: string;
  wordCount: number;
  durationSec: number;
  words: WordToken[];
  lines: TranscriptLine[];
  linkedMediaId?: string;
  addedAt: number;
}

export type TimelineTrackKind = 'visual' | 'audio';

export interface TimelineTrackDef {
  id: string;
  kind: TimelineTrackKind;
  name: string;
  muted?: boolean;
  hidden?: boolean;
  solo?: boolean;
  locked?: boolean;
  volume?: number;
}

export interface TimelineMediaClip extends ElementTransformAndFx {
  id: string;
  trackId: string;
  kind: 'video' | 'audio' | 'image' | 'subproject';
  mediaId: string;
  subprojectId?: string;
  name: string;
  timelineStart: number;
  sourceStart: number;
  sourceEnd: number;
  mediaDurationSec: number;
  linkGroupId?: string;
  audioDetached?: boolean;
  /** References the original video clip ID if this audio clip was detached from a video. */
  detachedFromClipId?: string;
  gain?: number;
  muted?: boolean;
  opacity?: number;
  blendMode?: BlendMode;
  transitionIn?: SegmentTransition;
  transitionOut?: SegmentTransition;
  audioTransitionIn?: AudioSegmentTransition;
  audioTransitionOut?: AudioSegmentTransition;
}

export interface SourceVideoClip {
  id: string;
  start: number;
  end: number;
  transitionIn?: SegmentTransition;
  audioTransitionIn?: AudioSegmentTransition;
}

export interface ProjectSettings {
  llmProvider: 'gemini' | 'claude';
  geminiModel: string;
  claudeModel: string;
  geminiFreeTierSafe: boolean;
  rpmLimit: number;
  punchlineDensity: PunchlineDensity;
  brollCoverage: BrollCoverage;
  includeOptionalBroll: boolean;
  endFinderWindow: { start: number; end: number };
  targetClipMinutes?: { min: number; max: number };
  useRelativeEndWindow?: boolean;
  autoFill: AutoFillSettings;
  defaultBlendMode: BlendMode;
  defaultTrackingAmplitude: number;
  scriptureWordSyncDefault: boolean;
  audioSyncOffsetSec?: number;
  overlayVisibility?: OverlayVisibilitySettings;
  scriptureDesign?: OverlayDesignDefaults;
  quoteDesign?: OverlayDesignDefaults;
  titleDesign?: OverlayDesignDefaults;
  nowMinisteringDesign?: OverlayDesignDefaults;
  pointsDesign?: OverlayDesignDefaults;
  /**
   * Project theme style shared by every overlay family (titles, now ministering, scriptures, quotes,
   * points). Unset = follow the scripture style (older projects).
   */
  themePack?: OverlayDesignStyle;
  /** Imported theme templates this project uses, kept with it so it renders the same anywhere. */
  customThemes?: CustomThemeSpec[];
  /** Theme colour shared by every overlay family (unset = the theme style's own colour). */
  themeColor?: string;
  /** Default profile picture for Now Ministering (Media Library image). */
  speakerPhotoBlobRef?: string;
  /** Backdrop behind everything when no full-frame video covers it (replaces the old forced gradient). */
  baseBackground?: OverlayBackground;
  /**
   * Speed of the exported video and audio (1 = normal, 1.25 = 25% faster). Voices keep their
   * natural pitch. Unset means 1.
   */
  outputSpeed?: number;
  flags: {
    enableDeepgramV2: boolean;
  };
}

export interface AnalysisRun {
  id: string;
  startedAt: number;
  completedAt: number;
  mode: 'deterministic' | 'gemini' | 'claude';
  passes: string[];
  requestsUsed: number;
  summary: string;
}

export type ReelPillar = 'sermon' | 'testimony' | 'worship' | 'prayer';

export type ReelBeatRole =
  | 'hook'
  | 'build'
  | 'climax'
  | 'atmosphere'
  | 'high-point'
  | 'declaration';

export interface ReelSegment {
  id: string;
  role: ReelBeatRole;
  /** Source audio/video start & end in seconds. Ordered segments may be non-chronological. */
  sourceStart: number;
  sourceEnd: number;
  startWord?: number;
  endWord?: number;
  quoteText: string;
  /** Context bridge text overlay shown when segment is moved out of chronological order or mid-sentence. */
  contextBridgeOverlay?: string;
  transitionIn?: SegmentTransition;
  audioTransitionIn?: AudioSegmentTransition;
  reason?: string;
}

export interface ReelDraft {
  id: string;
  title: string;
  pillar: ReelPillar;
  caption: string;
  ctaOverlay?: string;
  showCta?: boolean;
  showContextBridge?: boolean;
  youtubeSourceUrl?: string;
  segments: ReelSegment[];
  totalDurationSec: number;
  createdAt: number;
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  meta: ProjectMeta;
  audio: AudioMeta;
  words: WordToken[];
  lines: TranscriptLine[];
  clipRange: { start: number; end: number };
  /** `aspectRatio` is the frame shape last chosen for this project, restored when it opens. */
  settings: ProjectSettings & { customAspectSize?: CustomAspectSize; aspectRatio?: AspectRatio };
  clips: Clip[];
  cuts: Cut[];
  mediaLibrary?: MediaLibraryItem[];
  subprojects?: SubprojectDef[];
  transcripts?: ProjectTranscriptAsset[];
  activeTranscriptId?: string | null;
  tracks?: TimelineTrackDef[];
  mediaClips?: TimelineMediaClip[];
  linkVideoAudio?: boolean;
  snappingEnabled?: boolean;
  magnetEnabled?: boolean;
  sourceVideoClips?: SourceVideoClip[];
  startCandidate: StartCandidate | null;
  endCandidates: EndCandidate[];
  analysisRuns: AnalysisRun[];
  reelDrafts?: ReelDraft[];
}

export interface ApiKeysState {
  geminiKey: string;
  claudeKey: string;
  deepgramKey: string;
}

export interface WaveformPeaksData {
  projectId: string;
  peaksPerSecond: number;
  min: Float32Array;
  max: Float32Array;
  duration: number;
}

export type ChatEditorAction =
  | {
      type: 'set_clip_range';
      startSec?: number;
      endSec?: number;
      reason?: string;
    }
  | {
      type: 'add_cut';
      startSec: number;
      endSec: number;
      reason: string;
      applyImmediately?: boolean;
    }
  | {
      type: 'remove_cut';
      cutId?: string;
      aroundSec?: number;
    }
  | {
      type: 'expand_cut';
      cutId?: string;
      startSec?: number;
      endSec?: number;
    }
  | {
      type: 'add_clip';
      track: TrackType;
      startSec: number;
      endSec: number;
      text?: string;
      reference?: string;
      book?: string;
      chapter?: number;
      verseStart?: number;
      verseEnd?: number;
      version?: string;
      verses?: Array<{ verse: number; text: string }>;
      summary?: string;
    }
  | {
      type: 'update_clip';
      clipId: string;
      startSec?: number;
      endSec?: number;
      status?: ClipStatus;
      text?: string;
    }
  | {
      type: 'reject_clip';
      clipId?: string;
      track?: TrackType;
      aroundSec?: number;
    }
  | {
      type: 'seek_to';
      timeSec: number;
    };

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  actionsApplied?: string[];
  jumpSec?: number;
}
