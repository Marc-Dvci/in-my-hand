/**
 * Shared types for the handwriting engine.
 *
 * Glyph coordinates are in x-height units: the baseline is y = 0, the top of a lowercase "x"
 * is y = -1, and y grows downwards as in SVG. A glyph's ink starts at x = 0.
 */

/**
 * One pen point: [x, y], or [x, y, width of the ink] for a letter found in a photo. On its way from the writing
 * surface, a captured point carries time and pressure as [x, y, t, p].
 */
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
  /**
   * For a letter kept inside a word of an old letter: where it stood. Such a letter is written only
   * beside its own neighbours from that word, so a card can say a whole word, or part of one, as the
   * writer joined it.
   */
  origin?: GlyphOrigin;
}

/** Where a letter stood in a word of an old letter. */
export interface GlyphOrigin {
  /** The word it was cut from: page, line and word number, as `page.line.word`. */
  w: string;
  /** Its place in that word, from 0. */
  i: number;
  /** The number of letters in that word. */
  n: number;
  /** Where its ink starts, in x-heights from the start of the word's ink. */
  x: number;
  /** How well the cut around it fits, 0 to 1. */
  q: number;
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
  /** Pen width in millimetres, for ink whose own width is not known. */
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
  /** The word it belongs to, counting every word of the card from 0. */
  word?: number;
}

/** A run of letters written as they stand in a word of an old letter (`CardLayout.runs`). */
export interface PlacedRun {
  /** The old letter's word, as `GlyphOrigin.w`. */
  w: string;
  /** The letters of that word used, from `from` up to (not including) `to`. */
  from: number;
  to: number;
  /** Indexes into `placed` of the run's letters. */
  first: number;
  count: number;
}

export type InkKind = 'glyph' | 'join' | 'mark';

/** A pen path on the card, as a polyline in millimetres. */
export interface InkPath {
  kind: InkKind;
  points: number[][];
  /** Width of the ink at each point, in mm, where the bank knows it (letters found in a photo). Else `penMm`. */
  w?: number[];
}

export type InkLengths = Record<GlyphSource | 'added', number> & { sampleWriters?: string[] };

export interface CardLayout {
  /** Length in mm by recorded source. Historical cards may lack the split. */
  inkMm?: InkLengths;
  widthMm: number;
  heightMm: number;
  xHeightMm: number;
  penMm: number;
  /** Ink colour, as #rrggbb (blue-black when absent). */
  ink?: string;
  placed: PlacedGlyph[];
  paths: InkPath[];
  /** Runs of two or more letters, or whole words, written as they stand in an old letter. */
  runs?: PlacedRun[];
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
