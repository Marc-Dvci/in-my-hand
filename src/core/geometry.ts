import type { Point, Stroke } from './types';

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Length of a polyline. */
export function strokeLength(stroke: Stroke): number {
  let total = 0;
  for (let i = 1; i < stroke.length; i += 1) {
    total += Math.hypot(stroke[i][0] - stroke[i - 1][0], stroke[i][1] - stroke[i - 1][1]);
  }
  return total;
}

/** Total length of several polylines. */
export function inkLength(strokes: Stroke[]): number {
  return strokes.reduce((sum, s) => sum + strokeLength(s), 0);
}

/** Bounding box of every point of every stroke. Empty input gives a zero box. */
export function bounds(strokes: Stroke[]): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
  }
  if (minX === Infinity) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

/** Rounds coordinates to a fixed number of decimals and drops time and pressure. */
export function roundStroke(stroke: Stroke, decimals = 3): Stroke {
  const f = 10 ** decimals;
  return stroke.map((p) => [Math.round(p[0] * f) / f, Math.round(p[1] * f) / f]);
}

/** Drops points closer than minDist to the last kept point; keeps the last point. */
export function dedupe(stroke: Stroke, minDist: number): Stroke {
  if (stroke.length <= 2) return stroke.slice();
  const out: Stroke = [stroke[0]];
  for (let i = 1; i < stroke.length - 1; i += 1) {
    const last = out[out.length - 1];
    if (Math.hypot(stroke[i][0] - last[0], stroke[i][1] - last[1]) >= minDist) out.push(stroke[i]);
  }
  out.push(stroke[stroke.length - 1]);
  return out;
}

/** Applies x' = x * s + dx, y' = y * s + dy to every point. */
export function transform(stroke: Stroke, s: number, dx: number, dy: number): Stroke {
  return stroke.map((p) => [p[0] * s + dx, p[1] * s + dy]);
}

/** Unit direction of the first or last few points of a stroke. */
export function endTangent(stroke: Stroke, atEnd: boolean, span = 3): Point {
  if (stroke.length < 2) return [1, 0];
  const n = Math.min(span, stroke.length - 1);
  const a = atEnd ? stroke[stroke.length - 1 - n] : stroke[0];
  const b = atEnd ? stroke[stroke.length - 1] : stroke[n];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  return len === 0 ? [1, 0] : [dx / len, dy / len];
}

/** Samples a cubic Bezier into a polyline of `steps` segments. */
export function cubic(p0: Point, c1: Point, c2: Point, p1: Point, steps = 10): Stroke {
  const out: Stroke = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    const x = u * u * u * p0[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * p1[0];
    const y = u * u * u * p0[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * p1[1];
    out.push([x, y]);
  }
  return out;
}

/**
 * Converts a polyline into SVG path data that passes through every point, using
 * Catmull-Rom splines turned into cubic Beziers. A single point becomes a dot.
 */
export function smoothPathData(points: Stroke, decimals = 2): string {
  const f = (v: number) => (Math.round(v * 10 ** decimals) / 10 ** decimals).toString();
  if (points.length === 0) return '';
  if (points.length === 1) {
    const [x, y] = points[0];
    return `M${f(x)} ${f(y)}l0.01 0`;
  }
  let d = `M${f(points[0][0])} ${f(points[0][1])}`;
  if (points.length === 2) return `${d}L${f(points[1][0])} ${f(points[1][1])}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i === 0 ? 0 : i - 1];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2 < points.length ? i + 2 : i + 1];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C${f(c1x)} ${f(c1y)} ${f(c2x)} ${f(c2y)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}

/** The same curve as smoothPathData, as cubic segments [c1x, c1y, c2x, c2y, x, y]. */
export function smoothSegments(points: Stroke): number[][] {
  const segs: number[][] = [];
  if (points.length < 2) return segs;
  if (points.length === 2) {
    const [a, b] = points;
    return [[a[0], a[1], b[0], b[1], b[0], b[1]]];
  }
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i === 0 ? 0 : i - 1];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2 < points.length ? i + 2 : i + 1];
    segs.push([
      p1[0] + (p2[0] - p0[0]) / 6,
      p1[1] + (p2[1] - p0[1]) / 6,
      p2[0] - (p3[0] - p1[0]) / 6,
      p2[1] - (p3[1] - p1[1]) / 6,
      p2[0],
      p2[1],
    ]);
  }
  return segs;
}
