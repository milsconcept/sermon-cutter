import type { CaptionAnimationStyle, CaptionPayload } from '../types/project';

export type CaptionAnimationCategory =
  | 'Directional & Smooth Fades'
  | 'Creator Impact & Viral Hooks'
  | 'Cinematic & Film FX'
  | 'Cyberpunk, Retro & Gaming'
  | 'Fluid Physics & Kinetic Motion'
  | 'Editorial, Fashion & Graphic Design'
  | 'Clean';

export interface CaptionAnimationDescriptor {
  id: CaptionAnimationStyle;
  label: string;
  badge?: string;
  category: CaptionAnimationCategory;
  previewText: string;
}

export const CAPTION_ANIMATION_CATALOG: CaptionAnimationDescriptor[] = [
  // Directional & Smooth Fades (11)
  { id: 'fade_bottom_right', label: 'Slide Bottom-Right', badge: 'HOT', category: 'Directional & Smooth Fades', previewText: 'DIAGONAL RISE' },
  { id: 'fade_bottom_left', label: 'Slide Bottom-Left', badge: 'HOT', category: 'Directional & Smooth Fades', previewText: 'DIAGONAL RISE' },
  { id: 'fade_top_right', label: 'Slide Top-Right', badge: 'NEW', category: 'Directional & Smooth Fades', previewText: 'DIAGONAL DROP' },
  { id: 'fade_top_left', label: 'Slide Top-Left', badge: 'NEW', category: 'Directional & Smooth Fades', previewText: 'DIAGONAL DROP' },
  { id: 'fade_zoom', label: 'Minimal Zoom Fade', badge: 'PRO', category: 'Directional & Smooth Fades', previewText: 'SMOOTH ZOOM' },
  { id: 'fade_in', label: 'Smooth Fade', badge: 'PRO', category: 'Directional & Smooth Fades', previewText: 'SMOOTH FADE' },
  { id: 'fade_left', label: 'Fade Left', badge: 'NEW', category: 'Directional & Smooth Fades', previewText: 'LEFT SLIDE' },
  { id: 'fade_right', label: 'Fade Right', badge: 'NEW', category: 'Directional & Smooth Fades', previewText: 'RIGHT SLIDE' },
  { id: 'fade_top', label: 'Drop Top', badge: 'NEW', category: 'Directional & Smooth Fades', previewText: 'TOP DROP' },
  { id: 'fade_bottom', label: 'Rise Bottom', badge: 'NEW', category: 'Directional & Smooth Fades', previewText: 'BOTTOM RISE' },
  { id: 'slide', label: 'Slide Up', category: 'Directional & Smooth Fades', previewText: 'FLOAT UP' },

  // Creator Impact & Viral Hooks (18)
  { id: 'bounce', label: 'TikTok Bounce', badge: 'HOT', category: 'Creator Impact & Viral Hooks', previewText: 'POP BOUNCE' },
  { id: 'hormozi', label: 'Hormozi Impact', badge: 'VIRAL', category: 'Creator Impact & Viral Hooks', previewText: 'BOLD PUNCH' },
  { id: 'shockwave_pop', label: 'Shockwave Pop', badge: 'BEAST', category: 'Creator Impact & Viral Hooks', previewText: 'SHOCKWAVE' },
  { id: 'giant_pop', label: 'Giant Blast (1.6x)', badge: 'BIG', category: 'Creator Impact & Viral Hooks', previewText: 'GIANT IMPACT' },
  { id: 'elastic_snap', label: 'Elastic Snap', badge: 'SNAP', category: 'Creator Impact & Viral Hooks', previewText: 'RUBBER SNAP' },
  { id: 'magnify_lens', label: 'Magnify Lens', badge: 'ZOOM', category: 'Creator Impact & Viral Hooks', previewText: 'LENS POP' },
  { id: 'double_take', label: 'Double-Take Hop', badge: 'HOP', category: 'Creator Impact & Viral Hooks', previewText: 'DOUBLE HOP' },
  { id: 'laser_underline', label: 'Laser Tracker', badge: 'FIRE', category: 'Creator Impact & Viral Hooks', previewText: 'LASER BEAM' },
  { id: 'speed_warp', label: 'Speed Warp', badge: 'FAST', category: 'Creator Impact & Viral Hooks', previewText: 'WARP SPEED' },
  { id: 'target_lock', label: 'Target HUD Lock', badge: 'HUD', category: 'Creator Impact & Viral Hooks', previewText: 'LOCKED ON' },
  { id: 'stock_spike', label: 'Stock Spike', badge: 'SURGE', category: 'Creator Impact & Viral Hooks', previewText: 'SURGE UP' },
  { id: 'stencil_stamp', label: 'Stencil Stamp', badge: 'SLAM', category: 'Creator Impact & Viral Hooks', previewText: 'STAMP SLAM' },
  { id: 'pop_out_3d', label: '3D Pop-Out', badge: '3D', category: 'Creator Impact & Viral Hooks', previewText: 'POP OUT 3D' },
  { id: 'electric_sparks', label: 'Electric Sparks', badge: 'BOLT', category: 'Creator Impact & Viral Hooks', previewText: 'HIGH VOLT' },
  { id: 'zoom_punch', label: 'Zoom Punch', badge: 'FAST', category: 'Creator Impact & Viral Hooks', previewText: 'SPEED ZOOM' },
  { id: 'stomp_impact', label: 'Heavy Stomp', badge: 'SLAM', category: 'Creator Impact & Viral Hooks', previewText: 'STOMP SLAM' },
  { id: 'tilt', label: 'Angle Tilt Pop', category: 'Creator Impact & Viral Hooks', previewText: 'TILT POP' },
  { id: 'flash', label: 'Flash Hit', category: 'Creator Impact & Viral Hooks', previewText: 'FLASH BOOM' },

  // Cinematic & Film FX (11)
  { id: 'shimmer_sweep', label: 'Shimmer Sweep', badge: 'LUX', category: 'Cinematic & Film FX', previewText: 'SHIMMER' },
  { id: 'smoke_disperse', label: 'Smoke Dissolve', badge: 'MYST', category: 'Cinematic & Film FX', previewText: 'SMOKE FOG' },
  { id: 'film_burn', label: '35mm Film Burn', badge: 'WARM', category: 'Cinematic & Film FX', previewText: 'FILM BURN' },
  { id: 'rack_focus', label: 'Bokeh Rack Focus', badge: 'BOKEH', category: 'Cinematic & Film FX', previewText: 'FOCUS PULL' },
  { id: 'spotlight_beam', label: 'Noir Spotlight', badge: 'NOIR', category: 'Cinematic & Film FX', previewText: 'SPOTLIGHT' },
  { id: 'anamorphic_flare', label: 'Anamorphic Flare', badge: 'SCI-FI', category: 'Cinematic & Film FX', previewText: 'LENS FLARE' },
  { id: 'letterbox_unfold', label: 'Letterbox Fold', badge: 'CINE', category: 'Cinematic & Film FX', previewText: 'UNFOLD 16:9' },
  { id: 'shutter_strobe', label: '24fps Shutter Strobe', badge: 'HIT', category: 'Cinematic & Film FX', previewText: 'STROBE 24F' },
  { id: 'ink_bleed', label: 'Organic Ink Bleed', badge: 'ARTS', category: 'Cinematic & Film FX', previewText: 'INK BLEED' },
  { id: 'projector_8mm', label: '8mm Projector', badge: 'RETRO', category: 'Cinematic & Film FX', previewText: '8MM VINTAGE' },
  { id: 'blur_in', label: 'Cinema Blur Focus', badge: 'PRO', category: 'Cinematic & Film FX', previewText: 'BLUR FOCUS' },

  // Cyberpunk, Retro & Gaming (12)
  { id: 'matrix_cascade', label: 'Matrix Rain', badge: 'NEO', category: 'Cyberpunk, Retro & Gaming', previewText: '01011001' },
  { id: 'pixel_decrypt', label: '8-Bit Pixel Decrypt', badge: '8-BIT', category: 'Cyberpunk, Retro & Gaming', previewText: 'DECRYPTING' },
  { id: 'crt_scanline', label: 'Amber CRT Scanlines', badge: 'AMBER', category: 'Cyberpunk, Retro & Gaming', previewText: 'SCANLINE' },
  { id: 'neon_ignition', label: 'Neon Ignition', badge: 'PULSE', category: 'Cyberpunk, Retro & Gaming', previewText: 'NEON BUZZ' },
  { id: 'vhs_tracking', label: 'VHS Tape Glitch', badge: 'TAPE', category: 'Cyberpunk, Retro & Gaming', previewText: 'PLAY > VHS' },
  { id: 'holo_projector', label: 'Holo Projector', badge: 'CYAN', category: 'Cyberpunk, Retro & Gaming', previewText: 'HOLOGRAM' },
  { id: 'coin_blink', label: 'Insert Coin Blink', badge: 'ARCADE', category: 'Cyberpunk, Retro & Gaming', previewText: '1P INSERT' },
  { id: 'terminal_ascii', label: 'ASCII Terminal >_', badge: 'CLI', category: 'Cyberpunk, Retro & Gaming', previewText: '>_ ROOT' },
  { id: 'synthwave_warp', label: 'Synthwave 80s Warp', badge: '1984', category: 'Cyberpunk, Retro & Gaming', previewText: 'OUTRUN 80S' },
  { id: 'packet_burst', label: 'Data Packet Burst', badge: 'SLICE', category: 'Cyberpunk, Retro & Gaming', previewText: 'PKT BURST' },
  { id: 'glitch', label: 'Glitch Chromatic RGB', category: 'Cyberpunk, Retro & Gaming', previewText: 'CYBER GLITCH' },
  { id: 'glow', label: 'Neon Cyber Glow', category: 'Cyberpunk, Retro & Gaming', previewText: 'NEON ENERGY' },

  // Fluid Physics & Kinetic Motion (12)
  { id: 'jelly_jiggle', label: 'Jelly Jiggle Squish', badge: 'SQUISH', category: 'Fluid Physics & Kinetic Motion', previewText: 'JELLY POP' },
  { id: 'liquid_drop', label: 'Liquid Drip Splash', badge: 'SPLASH', category: 'Fluid Physics & Kinetic Motion', previewText: 'WATER DRIP' },
  { id: 'pendulum_swing', label: 'Pendulum Swing', badge: 'SWING', category: 'Fluid Physics & Kinetic Motion', previewText: 'PENDULUM' },
  { id: 'magnet_snap', label: 'Magnet Snap', badge: 'SNAP', category: 'Fluid Physics & Kinetic Motion', previewText: 'MAGNET SNAP' },
  { id: 'helium_float', label: 'Helium Zero-G Float', badge: 'ZERO G', category: 'Fluid Physics & Kinetic Motion', previewText: 'BALLOON' },
  { id: 'slingshot_pull', label: 'Slingshot Pull', badge: 'SPRING', category: 'Fluid Physics & Kinetic Motion', previewText: 'SLINGSHOT' },
  { id: 'vortex_swirl', label: 'Vortex Inward Swirl', badge: 'SWIRL', category: 'Fluid Physics & Kinetic Motion', previewText: 'VORTEX IN' },
  { id: 'wind_gust', label: 'Wind Breeze Gust', badge: 'BREEZE', category: 'Fluid Physics & Kinetic Motion', previewText: 'WIND BLOW' },
  { id: 'boomerang_toss', label: 'Boomerang Arc Toss', badge: 'SWOOP', category: 'Fluid Physics & Kinetic Motion', previewText: 'BOOMERANG' },
  { id: 'spring_recoil', label: 'Spring Squash Recoil', badge: 'BOUNCE', category: 'Fluid Physics & Kinetic Motion', previewText: 'SPRING RECOIL' },
  { id: 'wave', label: 'Harmonic Wave Ripple', category: 'Fluid Physics & Kinetic Motion', previewText: 'WAVE FLOW' },
  { id: 'shake', label: 'Fire Shake / Earthquake', category: 'Fluid Physics & Kinetic Motion', previewText: 'SHAKE IT!' },

  // Editorial, Fashion & Graphic Design (17)
  { id: 'marker_sweep', label: 'Highlighter Marker', badge: 'EDITORIAL', category: 'Editorial, Fashion & Graphic Design', previewText: 'HIGHLIGHT' },
  { id: 'headline_slam', label: 'Headline Spin Slam', badge: 'NEWS', category: 'Editorial, Fashion & Graphic Design', previewText: 'EXTRA EXTRA' },
  { id: 'negative_invert', label: 'Negative B&W Invert', badge: 'INVERT', category: 'Editorial, Fashion & Graphic Design', previewText: 'B&W INVERT' },
  { id: 'swiss_split', label: 'Swiss Modern Split', badge: 'SWISS', category: 'Editorial, Fashion & Graphic Design', previewText: 'SWISS SPLIT' },
  { id: 'ribbon_unroll', label: 'Skewed Ribbon Bar', badge: 'RIBBON', category: 'Editorial, Fashion & Graphic Design', previewText: 'RIBBON BAR' },
  { id: 'weight_morph', label: 'Variable Weight Morph', badge: 'VARIABLE', category: 'Editorial, Fashion & Graphic Design', previewText: 'BOLD MORPH' },
  { id: 'sticker_peel', label: 'Vinyl Sticker Press', badge: 'VINYL', category: 'Editorial, Fashion & Graphic Design', previewText: 'STICKER' },
  { id: 'tower_drop', label: 'Block Tower Drop', badge: 'DROP', category: 'Editorial, Fashion & Graphic Design', previewText: 'TOWER DROP' },
  { id: 'gold_foil', label: 'Gold Foil Shimmer', badge: 'GOLD', category: 'Editorial, Fashion & Graphic Design', previewText: 'GOLD FOIL' },
  { id: 'paper_cutout', label: 'Paper Cutout Collages', badge: 'COLLAGE', category: 'Editorial, Fashion & Graphic Design', previewText: 'PAPER CUT' },
  { id: 'typewriter', label: 'Typewriter Reveal', badge: 'RETRO', category: 'Editorial, Fashion & Graphic Design', previewText: 'TYPING WORDS' },
  { id: 'spin_pop', label: 'Spin Pop 360°', badge: '360°', category: 'Editorial, Fashion & Graphic Design', previewText: 'SPIN REVEAL' },
  { id: 'rainbow_cycle', label: 'Rainbow RGB Wave', badge: 'RGB', category: 'Editorial, Fashion & Graphic Design', previewText: 'RGB PULSE' },
  { id: 'ghost_echo', label: 'Ghost Echo Dual Aura', badge: '3D', category: 'Editorial, Fashion & Graphic Design', previewText: 'ECHO TRAIL' },
  { id: 'karaoke', label: 'Karaoke Spotlight', badge: 'SMOOTH', category: 'Editorial, Fashion & Graphic Design', previewText: 'SING EVERY WORD' },
  { id: 'boxjump', label: 'Box Jumper Highlight', badge: 'NEW', category: 'Editorial, Fashion & Graphic Design', previewText: 'HIGHLIGHT BOX' },
  { id: 'flip', label: '3D Perspective Flip', category: 'Editorial, Fashion & Graphic Design', previewText: '3D ROLL' },

  // Clean (1)
  { id: 'none', label: 'Classic Cinema (Clean)', category: 'Clean', previewText: 'CLEAN CRISP' },
];

export const LEGACY_ANIM_ALIASES: Record<string, CaptionAnimationStyle> = {
  'pop-word': 'bounce',
  'highlight-pill': 'boxjump',
  'slide-up-reveal': 'slide',
  'fade-smooth': 'fade_in',
  'karaoke-fill': 'karaoke',
  'glitch-jitter': 'glitch',
  'uppercase-slam': 'hormozi',
  tilt_pop: 'tilt',
  neon_glow: 'glow',
  shake_fire: 'shake',
  box_pill: 'boxjump',
  flip_3d: 'flip',
  static: 'none',
};

export function normalizeCaptionAnimId(id?: CaptionAnimationStyle | null): CaptionAnimationStyle {
  if (!id) return 'bounce';
  return LEGACY_ANIM_ALIASES[id] ?? id;
}

export interface CaptionQuickStylePreset {
  id: string;
  label: string;
  patch: Partial<CaptionPayload>;
}

export const CAPTION_STYLE_PRESETS: CaptionQuickStylePreset[] = [
  {
    id: 'tiktok-bounce',
    label: 'TikTok Bounce',
    patch: {
      animationStyle: 'bounce',
      fontFamily: 'Montserrat',
      fontSize: 52,
      fontWeight: 900,
      textTransform: 'uppercase',
      uppercase: true,
      textColor: '#FFFFFF',
      activeWordColor: '#FACC15',
      strokeColor: '#000000',
      strokeWidth: 10,
      bgStyle: 'solid',
      backgroundColor: '#000000',
      backgroundOpacity: 0.8,
      shadowBlur: 12,
      shadowOffsetY: 4,
      shadowOpacity: 0.9,
    },
  },
  {
    id: 'orange-impact',
    label: 'Champions Orange',
    patch: {
      animationStyle: 'bounce',
      fontFamily: 'Montserrat',
      fontSize: 54,
      fontWeight: 900,
      textTransform: 'uppercase',
      uppercase: true,
      textColor: '#FFFFFF',
      activeWordColor: '#FF6B2B',
      strokeColor: '#000000',
      strokeWidth: 10,
      bgStyle: 'pill',
      backgroundColor: '#09090B',
      backgroundOpacity: 0.78,
      shadowColor: '#000000',
      shadowBlur: 14,
      shadowOffsetY: 4,
      shadowOpacity: 0.9,
    },
  },
  {
    id: 'hormozi',
    label: 'Hormozi Impact',
    patch: {
      animationStyle: 'hormozi',
      fontFamily: 'Impact',
      fontSize: 56,
      fontWeight: 900,
      textTransform: 'uppercase',
      uppercase: true,
      textColor: '#FFFFFF',
      activeWordColor: '#22C55E',
      strokeColor: '#000000',
      strokeWidth: 12,
      bgStyle: 'none',
      backgroundOpacity: 0,
      shadowColor: '#000000',
      shadowBlur: 16,
      shadowOffsetY: 6,
      shadowOpacity: 0.95,
    },
  },
  {
    id: 'neon-karaoke',
    label: 'Neon Karaoke',
    patch: {
      animationStyle: 'karaoke',
      fontFamily: 'Outfit',
      fontSize: 48,
      fontWeight: 800,
      textTransform: 'uppercase',
      uppercase: true,
      textColor: '#FFFFFF',
      activeWordColor: '#22C55E',
      strokeColor: '#052E16',
      strokeWidth: 6,
      shadowColor: '#22C55E',
      shadowBlur: 18,
      shadowOpacity: 0.95,
      bgStyle: 'pill',
      backgroundColor: '#0F172A',
      backgroundOpacity: 0.9,
    },
  },
  {
    id: 'box-jumper',
    label: 'Box Jumper',
    patch: {
      animationStyle: 'boxjump',
      fontFamily: 'Montserrat',
      fontSize: 50,
      fontWeight: 900,
      textTransform: 'uppercase',
      uppercase: true,
      textColor: '#FFFFFF',
      activeWordColor: '#FF6B2B',
      strokeColor: '#000000',
      strokeWidth: 0,
      bgStyle: 'none',
      backgroundOpacity: 0,
    },
  },
  {
    id: 'clean-cinema',
    label: 'Clean Cinema',
    patch: {
      animationStyle: 'none',
      fontFamily: 'Inter',
      fontSize: 40,
      fontWeight: 700,
      textTransform: 'none',
      uppercase: false,
      textColor: '#FFFFFF',
      activeWordColor: '#FFFFFF',
      strokeColor: '#000000',
      strokeWidth: 4,
      shadowColor: '#000000',
      shadowBlur: 8,
      shadowOpacity: 0.9,
      bgStyle: 'none',
      backgroundOpacity: 0,
    },
  },
  {
    id: 'cyber-glow',
    label: 'Cyber Glow',
    patch: {
      animationStyle: 'glow',
      fontFamily: 'Bebas Neue',
      fontSize: 60,
      fontWeight: 900,
      textTransform: 'uppercase',
      uppercase: true,
      textColor: '#FDF2F8',
      activeWordColor: '#EC4899',
      strokeColor: '#831843',
      strokeWidth: 6,
      shadowColor: '#EC4899',
      shadowBlur: 24,
      shadowOpacity: 1,
      bgStyle: 'pill',
      backgroundColor: '#180928',
      backgroundOpacity: 0.85,
    },
  },
];

export const CREATOR_FONT_OPTIONS: Array<{ value: string; label: string; group: 'Creator' | 'System' }> = [
  { value: 'Montserrat', label: 'Montserrat (Bold Modern)', group: 'Creator' },
  { value: 'Bebas Neue', label: 'Bebas Neue (Tall Punchy)', group: 'Creator' },
  { value: 'Anton', label: 'Anton (Heavy Impact)', group: 'Creator' },
  { value: 'Poppins', label: 'Poppins (Clean Geometric)', group: 'Creator' },
  { value: 'Bangers', label: 'Bangers (Comic / Cartoon)', group: 'Creator' },
  { value: 'Outfit', label: 'Outfit (Minimalist Tech)', group: 'Creator' },
  { value: 'Oswald', label: 'Oswald (Compact Headline)', group: 'Creator' },
  { value: 'Roboto Condensed', label: 'Roboto Condensed', group: 'Creator' },
  { value: 'Inter', label: 'Inter', group: 'Creator' },
  { value: 'DM Sans', label: 'DM Sans', group: 'Creator' },
  { value: 'Impact', label: 'Impact', group: 'System' },
  { value: 'Arial Black', label: 'Arial Black', group: 'System' },
  { value: 'Trebuchet MS', label: 'Trebuchet MS', group: 'System' },
  { value: 'Comic Sans MS', label: 'Comic Sans MS', group: 'System' },
  { value: 'Georgia', label: 'Georgia', group: 'System' },
];
