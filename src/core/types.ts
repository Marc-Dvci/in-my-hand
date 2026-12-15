/**
 * Shared types for the handwriting engine.
 *
 * Glyph coordinates are in x-height units: the baseline is y = 0, the top of a lowercase "x"
 * is y = -1, and y grows downwards as in SVG. A glyph's ink starts at x = 0.
 */

/** One pen point: [x, y]. Captured points may carry time and pressure as [x, y, t, p]. */
export type Point = number[];
/** One pen-down to pen-up movement. */
export type Stroke = Point[];

export type GlyphSource = 'written' | 'traced' | 'sample';

/** One letter the person really wrote, as stored in the bank. */
export interface Glyph {
  id: string;
  ch: string;
  strokes: Stroke[];
  /** Ink width in x-height units. */
  width: number;
  /** Highest ink point (most negative y). */
  top: number;
  /** Lowest ink point. */
  bottom: number;
  /** Total pen path length in x-height units. */
  inkLength: number;
  source: GlyphSource;
  sampleWriter?: string;
}

/** The writer's own words, as confirmed on the reading screen. */
export interface CardWord {
  text: string;
  crossed?: boolean;
  underlined?: boolean;
}

export interface CardLine {
  words: CardWord[];
  /** Left offset of the line as a share of the writing width (0 to 0.6). */
  indent?: number;
  /** Extra space before the line, in line heights (a blank line is 1). */
  gapBefore?: number;
}

export interface LayoutOptions {
  /** Seed for the choice of letter variants and baseline drift. */
  seed: number;
  widthMm: number;
  heightMm: number;
  marginMm: number;
  /** Largest x-height used on the card, in millimetres. */
  maxXHeightMm: number;
  /** Smallest x-height before the text counts as too long for the card. */
  minXHeightMm: number;
  /** Gap between letters, in x-height units. */
  letterGap: number;
  /** Gap between words, in x-height units. */
  wordGap: number;
  /** Distance between baselines, in x-height units. */
  lineSpacing: number;
  /** Join consecutive lowercase letters with short connecting strokes. */
  joined: boolean;
  /** Vertical wander of words around the baseline, in x-height units. */
  driftAmp: number;
  /** Pen width in millimetres. */
  penMm: number;
  /**
   * When an accented letter cannot be built (no banked accent), write its base letter and
   * report it in `fallbacks`, instead of leaving a gap.
   */
  accentFallback: boolean;
  /**
   * When the writer's longest line would bring the x-height under this size, lines wrap between
   * words so the letters stay at least this big (or as big as the card allows). 0 never wraps.
   */
  wrapBelowMm: number;
}

/** A letter placed on the card: glyph origin at (x, y) in mm, scaled by s mm per unit. */
export interface PlacedGlyph {
  glyphId: string;
  ch: string;
  x: number;
  y: number;
  s: number;
}

export type InkKind = 'glyph' | 'join' | 'mark';

/** A pen path on the card, as a polyline in millimetres. */
export interface InkPath {
  kind: InkKind;
  points: number[][];
}

export type InkLengths = Record<GlyphSource | 'added', number> & { sampleWriters?: string[] };

export interface CardLayout {
  /** Length in mm by recorded source. Historical cards may lack the split. */
  inkMm?: InkLengths;
  widthMm: number;
  heightMm: number;
  xHeightMm: number;
  penMm: number;
  placed: PlacedGlyph[];
  paths: InkPath[];
  /** Characters the bank cannot write yet. */
  missing: string[];
  /** Accented letters written without their accent (accentFallback). */
  fallbacks: string[];
  /** True when the text needs a smaller x-height than minXHeightMm. */
  overflow: boolean;
  /** Length of ink drawn from stored letters, in mm. */
  realLength: number;
  /** Length of all ink, joins and marks included, in mm. */
  totalLength: number;
  /** realLength / totalLength. */
  realShare: number;
  text: string;
}
