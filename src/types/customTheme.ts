/**
 * Importable theme templates ("sermon-cutter-theme@1").
 *
 * A custom theme is plain JSON — colours, fonts and a handful of layout choices — so any large
 * language model can write one from a reference image and the user can paste it into the app.
 * Nothing in it is executed; the app's own renderer draws every card type from these tokens.
 */

export const CUSTOM_THEME_FORMAT = 'sermon-cutter-theme@1';

/** Fonts a theme may use (the first five ship with the app and always work offline). */
export const THEME_FONTS = [
  'DM Sans',
  'Syne',
  'Anton',
  'Playfair Display',
  'JetBrains Mono',
  'Georgia',
  'Inter',
  'Montserrat',
  'Oswald',
  'Poppins',
  'Bebas Neue',
  'Outfit',
] as const;
export type ThemeFont = (typeof THEME_FONTS)[number];

export interface CustomThemeSpec {
  format: typeof CUSTOM_THEME_FORMAT;
  /** Lower-case slug, unique per theme (a-z, 0-9, dashes). */
  id: string;
  name: string;
  description?: string;
  colors: {
    /** Signature colour (the user can still swap it for their brand colour). */
    accent: string;
    /** Full-screen backdrop when no background picture is chosen. */
    background: string;
    /** Cards / panels / lower-third bars. */
    surface: string;
    /** Main text. */
    text: string;
    /** Secondary text (references, roles, details). */
    muted: string;
  };
  type: {
    heading: ThemeFont;
    headingWeight: number;
    headingItalic: boolean;
    uppercase: boolean;
    body: ThemeFont;
    bodyWeight: number;
    /** How the emphasised end of a verse / quote is styled. */
    emphasis: 'accent' | 'italic' | 'highlight' | 'underline' | 'none';
  };
  surface: {
    style: 'none' | 'solid' | 'glass' | 'outline';
    /** Corner radius, 0 (square) … 6 (very round), in layout units. */
    radius: number;
    shadow: boolean;
  };
  fullscreen: {
    align: 'left' | 'center';
    /** What fills the screen when the user has no background picked. */
    backdrop: 'background' | 'accent' | 'deep';
    /** Put the words on a card (surface) instead of straight on the backdrop. */
    card: boolean;
    /** Shape of the preacher's picture on title / now-ministering cards. */
    picture: 'none' | 'circle' | 'rounded' | 'arch';
    picturePosition: 'left' | 'right';
  };
  lowerThird: {
    style: 'bar' | 'card' | 'pill' | 'minimal';
    accentEdge: 'left' | 'top' | 'bottom' | 'none';
  };
  decor: {
    /** Small label above the main words (scripture reference, "Now ministering"…). */
    kicker: 'pill' | 'text' | 'none';
    rule: 'none' | 'short' | 'full';
    /** Big faded verse number / quote mark behind full-screen cards. */
    ghost: boolean;
    shapes: 'none' | 'dots' | 'rings' | 'squares' | 'sparkles' | 'grid' | 'corners';
  };
  motion: {
    entrance: 'rise' | 'fade' | 'slide' | 'scale';
    /** Words appear one by one. */
    wordReveal: boolean;
  };
}
