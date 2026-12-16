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

/** Rounds coordinates to a fixed number of decimals. Keeps the ink's width, drops time and pressure. */
export function roundStroke(stroke: Stroke, decimals = 3): Stroke {
  const f = 10 ** decimals;
  return stroke.map((p) => (p.length === 3 ? p : [p[0], p[1]]).map((v) => Math.round(v * f) / f));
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

/**
 * The shape of ink of changing width along the smooth curve through `points`: closed polygons, all wound the same
 * way, whose union is the stroke. A stroke is cut at sharp turns, each piece with round ends, so no polygon folds
 * over itself.
 */
export function brush(points: Stroke, widths: number[]): number[][][] {
  if (points.length === 0) return [];
  const xs: number[][] = [];
  if (points.length === 1) xs.push([points[0][0], points[0][1], widths[0]], [points[0][0] + 0.01, points[0][1], widths[0]]);
  else {
    xs.push([points[0][0], points[0][1], widths[0]]);
    smoothSegments(points).forEach(([ax, ay, bx, by, x, y], i) => {
      const [x0, y0] = points[i];
      const w0 = widths[i];
      const w1 = widths[i + 1];
      const n = Math.max(1, Math.min(10, Math.ceil(Math.hypot(x - x0, y - y0) / Math.max(1e-6, 0.45 * Math.max(w0, w1)))));
      for (let k = 1; k <= n; k += 1) {
        const t = k / n;
        const u = 1 - t;
        const q = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
        const p = [q[0] * x0 + q[1] * ax + q[2] * bx + q[3] * x, q[0] * y0 + q[1] * ay + q[2] * by + q[3] * y, w0 + (w1 - w0) * t];
        const last = xs[xs.length - 1];
        if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-6) xs.push(p);
      }
    });
    if (xs.length === 1) xs.push([xs[0][0] + 0.01, xs[0][1], xs[0][2]]);
  }
  const dir = xs.slice(1).map((p, i) => Math.atan2(p[1] - xs[i][1], p[0] - xs[i][0]));
  const turn = (i: number) => Math.atan2(Math.sin(dir[i] - dir[i - 1]), Math.cos(dir[i] - dir[i - 1]));
  const out: number[][][] = [];
  const CAP = 6;
  let from = 0;
  const piece = (to: number) => {
    const left: number[][] = [];
    const right: number[][] = [];
    for (let i = from; i <= to; i += 1) {
      const a = i === from ? dir[i] : i === to ? dir[i - 1] : dir[i - 1] + turn(i) / 2;
      const r = xs[i][2] / 2;
      left.push([xs[i][0] - Math.sin(a) * r, xs[i][1] + Math.cos(a) * r]);
      right.push([xs[i][0] + Math.sin(a) * r, xs[i][1] - Math.cos(a) * r]);
    }
    const cap = (i: number, a: number) => {
      const arc: number[][] = [];
      for (let k = 1; k < CAP; k += 1) {
        const b = a - (Math.PI * k) / CAP;
        arc.push([xs[i][0] + (Math.cos(b) * xs[i][2]) / 2, xs[i][1] + (Math.sin(b) * xs[i][2]) / 2]);
      }
      return arc;
    };
    out.push([...left, ...cap(to, dir[to - 1] + Math.PI / 2), ...right.reverse(), ...cap(from, dir[from] - Math.PI / 2)]);
  };
  for (let i = 1; i < xs.length - 1; i += 1) {
    const step = Math.min(Math.hypot(xs[i][0] - xs[i - 1][0], xs[i][1] - xs[i - 1][1]), Math.hypot(xs[i + 1][0] - xs[i][0], xs[i + 1][1] - xs[i][1]));
    const bend = Math.abs(turn(i));
    if (bend > 0.6 || (bend > 0.05 && step / bend < 0.55 * xs[i][2])) {
      piece(i);
      from = i;
    }
  }
  piece(xs.length - 1);
  return out;
}

/** SVG path data of `brush`. */
export function brushPathData(points: Stroke, widths: number[], decimals = 2): string {
  const f = (v: number) => (Math.round(v * 10 ** decimals) / 10 ** decimals).toString();
  return brush(points, widths)
    .map((poly) => `M${poly.map((p) => `${f(p[0])} ${f(p[1])}`).join('L')}Z`)
    .join('');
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
