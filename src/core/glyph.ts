import { bounds, dedupe, inkLength, roundStroke } from './geometry';
import type { Glyph, GlyphOrigin, GlyphSource, Stroke } from './types';

/** Guide lines of the box a letter was written in, in the box's own pixel coordinates. */
export interface CaptureGuides {
  /** y of the baseline. */
  baselineY: number;
  /** Distance from the baseline up to the x-height line, in pixels. */
  xHeightPx: number;
}

export interface NormalizedGlyph {
  strokes: Stroke[];
  width: number;
  top: number;
  bottom: number;
  inkLength: number;
}

/**
 * Turns strokes written inside a ruled box into bank units: divides by the box's x-height,
 * puts the baseline at y = 0 and the leftmost ink at x = 0. The strokes keep their shape,
 * order and direction; only scale and position change. Ink found in a photo keeps its width at each point.
 */
export function normalizeCapture(strokes: Stroke[], guides: CaptureGuides): NormalizedGlyph {
  if (guides.xHeightPx <= 0) throw new Error('xHeightPx must be positive');
  const kept = strokes.filter((s) => s.length > 0);
  if (kept.length === 0) throw new Error('No ink to bank');
  const box = bounds(kept);
  const scaled = kept.map((s) =>
    roundStroke(
      dedupe(
        s.map((p) => [
          (p[0] - box.minX) / guides.xHeightPx,
          (p[1] - guides.baselineY) / guides.xHeightPx,
          ...(p.length === 3 ? [p[2] / guides.xHeightPx] : []),
        ]),
        0.01,
      ),
    ),
  );
  const b = bounds(scaled);
  const length = inkLength(scaled);
  return {
    strokes: scaled,
    width: b.maxX - b.minX,
    top: b.minY,
    bottom: b.maxY,
    // A single tap (a dot) still counts as ink.
    inkLength: length > 0 ? length : 0.02,
  };
}

/** Builds a bank glyph from normalised strokes. */
export function makeGlyph(id: string, ch: string, n: NormalizedGlyph, source: GlyphSource): Glyph {
  return { id, ch, strokes: n.strokes, width: n.width, top: n.top, bottom: n.bottom, inkLength: n.inkLength, source };
}

/** Database row shape of a glyph (snake case). */
export interface GlyphRow {
  id: number | string;
  ch: string;
  strokes: Stroke[];
  width: number;
  top: number;
  bottom: number;
  ink_length: number;
  source: GlyphSource;
  source_note?: string | null;
  origin?: GlyphOrigin | null;
}

export function glyphFromRow(r: GlyphRow): Glyph {
  return {
    id: String(r.id),
    ch: r.ch,
    strokes: r.strokes,
    width: r.width,
    top: r.top,
    bottom: r.bottom,
    inkLength: r.ink_length,
    source: r.source,
    sampleWriter: r.source === 'sample' ? /writer (UJI-W02|UJI-W11|UPV-W18|UPV-W21) /.exec(r.source_note ?? '')?.[1] : undefined,
    ...(r.origin ? { origin: r.origin } : {}),
  };
}

/** Removes the dot of an i or j (a short stroke entirely above the x-height), keeping the rest. */
export function withoutDot(g: Glyph): Glyph | null {
  const kept = g.strokes.filter((s) => {
    const b = bounds([s]);
    const isDot = b.maxY < -1.02 && b.maxY - b.minY < 0.6 && b.maxX - b.minX < 0.6;
    return !isDot;
  });
  if (kept.length === g.strokes.length || kept.length === 0) return null;
  const b = bounds(kept);
  const shifted = kept.map((s) => s.map((p) => [p[0] - b.minX, ...p.slice(1)]));
  return {
    ...g,
    id: `${g.id}~`,
    strokes: shifted,
    width: b.maxX - b.minX,
    top: b.minY,
    bottom: b.maxY,
    inkLength: inkLength(shifted),
  };
}
