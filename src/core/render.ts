import { brushPathData, smoothPathData } from './geometry';
import type { CardLayout, InkKind, InkPath, Stroke } from './types';

export const INK = '#1b2f6b';

/** Inks a card can be written in. */
export const INKS = {
  blue: { label: 'Blue-black', hex: INK },
  black: { label: 'Black', hex: '#1d1d20' },
  sepia: { label: 'Brown, like the ink of an old letter', hex: '#4a3820' },
} as const;
export type InkName = keyof typeof INKS;

/** The thinnest line drawn or printed, in mm: a hairline in the old ink still shows on paper. */
export const THINNEST_MM = 0.16;

/** The widths of a path's ink, kept printable. */
export function inkWidths(p: InkPath): number[] | null {
  return p.w ? p.w.map((v) => Math.max(THINNEST_MM, v)) : null;
}

export interface SvgOptions {
  ink?: string;
  /** Colour for joins and marks, to show which ink is not from the bank. */
  otherInk?: string;
  background?: string | null;
}

/** SVG path data per ink kind, in millimetres: lines to draw at the layout's pen width. */
export function pathsByKind(layout: CardLayout): Record<InkKind, string> {
  const out: Record<InkKind, string> = { glyph: '', join: '', mark: '' };
  for (const p of layout.paths) if (!p.w) out[p.kind] += smoothPathData(p.points);
  return out;
}

/** SVG path data per ink kind, in millimetres: shapes to fill, for ink that keeps the width the writer gave it. */
export function shapesByKind(layout: CardLayout): Record<InkKind, string> {
  const out: Record<InkKind, string> = { glyph: '', join: '', mark: '' };
  for (const p of layout.paths) {
    const w = inkWidths(p);
    if (w) out[p.kind] += brushPathData(p.points, w, 3);
  }
  return out;
}

/** SVG path data to fill for a letter's strokes: at the width of their ink where it is known, else at `pen`. */
export function strokesShape(strokes: Stroke[], pen: number, decimals = 3): string {
  return strokes.map((s) => brushPathData(s, s.map((p) => (p.length === 3 ? p[2] : pen)), decimals)).join('');
}

/** A complete SVG document of the card at true size (width and height in mm). */
export function layoutToSvg(layout: CardLayout, options: SvgOptions = {}): string {
  const ink = options.ink ?? layout.ink ?? INK;
  const other = options.otherInk ?? ink;
  const d = pathsByKind(layout);
  const f = shapesByKind(layout);
  const w = layout.widthMm;
  const h = layout.heightMm;
  const bg = options.background === undefined ? '#ffffff' : options.background;
  const stroke = (colour: string, data: string) =>
    data
      ? `<path d="${data}" fill="none" stroke="${colour}" stroke-width="${layout.penMm}" stroke-linecap="round" stroke-linejoin="round"/>`
      : '';
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">`,
    bg ? `<rect width="${w}" height="${h}" fill="${bg}"/>` : '',
    stroke(ink, d.glyph),
    stroke(other, d.join),
    stroke(other, d.mark),
    f.glyph ? `<path d="${f.glyph}" fill="${ink}"/>` : '',
    f.join ? `<path d="${f.join}" fill="${other}"/>` : '',
    '</svg>',
  ].join('');
}

/**
 * Orders paths to shorten pen-up travel: nearest neighbour from the corner, kept only when
 * it beats the order the person wrote in. Glyph strokes keep their writing direction.
 */
export function orderForPlotter(paths: InkPath[]): InkPath[] {
  const greedy = nearestNeighbour(paths);
  const written = paths.filter((p) => p.points.length > 0);
  return travel(greedy) < travel(written) ? greedy : written;
}

function nearestNeighbour(paths: InkPath[]): InkPath[] {
  const left = paths.filter((p) => p.points.length > 0).slice();
  const out: InkPath[] = [];
  let at = [0, 0];
  while (left.length > 0) {
    let best = 0;
    let bestRev = false;
    let bestD = Infinity;
    left.forEach((p, i) => {
      const a = p.points[0];
      const b = p.points[p.points.length - 1];
      const da = Math.hypot(a[0] - at[0], a[1] - at[1]);
      const db = Math.hypot(b[0] - at[0], b[1] - at[1]);
      if (da < bestD) {
        bestD = da;
        best = i;
        bestRev = false;
      }
      if (p.kind !== 'glyph' && db < bestD) {
        bestD = db;
        best = i;
        bestRev = true;
      }
    });
    const [p] = left.splice(best, 1);
    const pts = bestRev ? [...p.points].reverse() : p.points;
    out.push({ ...p, points: pts });
    at = pts[pts.length - 1];
  }
  return out;
}

/** Total pen-up travel between consecutive paths, in mm. */
export function travel(paths: InkPath[]): number {
  let total = 0;
  let at = [0, 0];
  for (const p of paths) {
    const a = p.points[0];
    total += Math.hypot(a[0] - at[0], a[1] - at[1]);
    at = p.points[p.points.length - 1];
  }
  return total;
}

/**
 * An SVG for a pen plotter: one single-line path per stroke, in millimetres, no fill,
 * ordered to keep pen-up travel short. Glyph strokes keep the direction the person wrote them.
 */
export function layoutToPlotterSvg(layout: CardLayout): string {
  const ordered = orderForPlotter(layout.paths);
  const body = ordered
    .map((p) => `<path d="${smoothPathData(p.points, 3)}"/>`)
    .join('');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.widthMm}mm" height="${layout.heightMm}mm" viewBox="0 0 ${layout.widthMm} ${layout.heightMm}">`,
    `<g fill="none" stroke="#000" stroke-width="${layout.penMm}" stroke-linecap="round" stroke-linejoin="round">`,
    body,
    '</g></svg>',
  ].join('');
}
