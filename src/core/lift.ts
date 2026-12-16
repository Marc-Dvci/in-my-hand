/**
 * Lifts letters out of a photo of old handwriting.
 *
 * The photo is read first (the transcript gives the text of each line). This module then finds the
 * ink, the lines and the words, cuts each word into its letters where the pen joins them, and turns
 * the ink of each letter into pen paths along the middle of the stroke. Nothing is drawn: every path
 * follows ink that is in the photo. The family checks each letter before it enters the bank.
 *
 * Pure functions on an RGBA pixel buffer, so the same code runs in the browser and in tests.
 */
import { chars } from './charset';
import type { Stroke } from './types';

export interface RGBAImage {
  width: number;
  height: number;
  /** RGBA bytes, row by row. */
  data: ArrayLike<number>;
}

export type Box4 = [x0: number, y0: number, x1: number, y1: number];

export interface LiftedLetter {
  ch: string;
  /** 1-based line of the transcript. */
  line: number;
  /** Index of the word in its line, from 0. */
  wordIndex: number;
  word: string;
  /** Index of the letter in its word, from 0. */
  index: number;
  /** Pen paths in photo pixels, in writing order. */
  strokes: Stroke[];
  /**
   * The same ink before the lead-in from the letter before is shortened: what the letter looks like
   * when it is written again beside its own neighbours, as part of a run of the word.
   */
  whole: Stroke[];
  /** Guide lines in photo pixels, for `normalizeCapture`. */
  guides: { baselineY: number; xHeightPx: number };
  /** Ink box in photo pixels. */
  box: Box4;
  /** 0 to 1: how well the cut and the shape fit the letter. */
  score: number;
}

export interface LiftedWord {
  text: string;
  /** Index of the word in its line, from 0. */
  index: number;
  box: Box4;
  /** How sure the cut into letters is (0 to 1). */
  fit: number;
  /**
   * The word's width against the width this hand usually gives the same letters (1 is usual). Far from 1, the
   * ink found for the word is probably not that word: a neighbour's ink was taken, or part of its own was lost.
   */
  size: number;
}

export interface LiftedLine {
  text: string;
  box: Box4;
  /** Baseline as y = a + b x, in photo pixels. */
  baseline: [a: number, b: number];
  xHeight: number;
  words: LiftedWord[];
}

export interface LiftResult {
  letters: LiftedLetter[];
  lines: LiftedLine[];
  /** Median ink width in photo pixels. */
  penPx: number;
  /** Median x-height in photo pixels. */
  xHeight: number;
}

/* ------------------------------------------------------------------ ink */

/**
 * Marks the ink: pixels clearly darker than the paper around them. The paper's brightness is
 * estimated in blocks, so shadows and yellowed corners do not turn into ink. Light ruled lines
 * (blue or grey) fall below the threshold; strokes keep their faint ends by hysteresis.
 */
export function inkMask(img: RGBAImage): Uint8Array {
  return inkMap(img).mask;
}

export interface InkMap {
  mask: Uint8Array;
  /** Darkness against the local paper, 0 (paper) to 1 (black). */
  dark: Float32Array;
  /** Darkness threshold of clear ink. */
  strong: number;
}

/** The ink mask with the darkness it was cut from (see `inkMask`). */
export function inkMap(img: RGBAImage): InkMap {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const lum = new Float32Array(n);
  const blue = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    lum[i] = 0.3 * r + 0.59 * g + 0.11 * b;
    blue[i] = b - r > 14 && b - g > -4 ? 1 : 0;
  }
  // Paper brightness: a high percentile in blocks, smoothed.
  const B = Math.max(12, Math.round(Math.max(w, h) / 60));
  const bw = Math.ceil(w / B);
  const bh = Math.ceil(h / B);
  const blocks = new Float32Array(bw * bh);
  const hist = new Uint32Array(256);
  for (let by = 0; by < bh; by += 1) {
    for (let bx = 0; bx < bw; bx += 1) {
      hist.fill(0);
      let count = 0;
      for (let y = by * B; y < Math.min(h, (by + 1) * B); y += 1)
        for (let x = bx * B; x < Math.min(w, (bx + 1) * B); x += 1) {
          hist[Math.min(255, Math.max(0, Math.round(lum[y * w + x])))] += 1;
          count += 1;
        }
      let acc = 0;
      let v = 255;
      for (let k = 255; k >= 0; k -= 1) {
        acc += hist[k];
        if (acc >= count * 0.25) {
          v = k;
          break;
        }
      }
      blocks[by * bw + bx] = v;
    }
  }
  const smooth = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by += 1)
    for (let bx = 0; bx < bw; bx += 1) {
      let s = 0;
      let c = 0;
      for (let dy = -1; dy <= 1; dy += 1)
        for (let dx = -1; dx <= 1; dx += 1) {
          const yy = by + dy;
          const xx = bx + dx;
          if (yy < 0 || xx < 0 || yy >= bh || xx >= bw) continue;
          s = Math.max(s, blocks[yy * bw + xx]);
          c += 1;
        }
      smooth[by * bw + bx] = c ? s : 255;
    }
  const dark = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    const fy = Math.min(bh - 1.001, Math.max(0, y / B - 0.5));
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    for (let x = 0; x < w; x += 1) {
      const fx = Math.min(bw - 1.001, Math.max(0, x / B - 0.5));
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const a = smooth[y0 * bw + x0];
      const b = smooth[y0 * bw + Math.min(bw - 1, x0 + 1)];
      const c = smooth[Math.min(bh - 1, y0 + 1) * bw + x0];
      const d = smooth[Math.min(bh - 1, y0 + 1) * bw + Math.min(bw - 1, x0 + 1)];
      const bg = Math.max(40, (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty);
      dark[y * w + x] = Math.max(0, (bg - lum[y * w + x]) / bg);
    }
  }
  // Otsu on darkness, among pixels that are not plain paper.
  const H = new Float64Array(101);
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    if (dark[i] < 0.06) continue;
    H[Math.min(100, Math.round(dark[i] * 100))] += 1;
    total += 1;
  }
  let sum = 0;
  for (let k = 0; k <= 100; k += 1) sum += k * H[k];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let t = 30;
  for (let k = 0; k <= 100; k += 1) {
    wB += H[k];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += k * H[k];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      t = k;
    }
  }
  const strong = Math.max(0.22, t / 100);
  const weak = strong * 0.62;
  const mask = new Uint8Array(n);
  const stack: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const s = dark[i] >= strong && !(blue[i] && dark[i] < strong * 1.5);
    if (s) {
      mask[i] = 1;
      stack.push(i);
    }
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    const y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy += 1)
      for (let dx = -1; dx <= 1; dx += 1) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (mask[j] || dark[j] < weak || (blue[j] && dark[j] < strong * 1.5)) continue;
        mask[j] = 1;
        stack.push(j);
      }
  }
  return { mask: closeHoles(mask, w, h), dark, strong };
}

/** Fills single-pixel holes in strokes, so a stroke does not thin into two paths. */
function closeHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = mask.slice();
  for (let y = 1; y < h - 1; y += 1)
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      if (mask[i]) continue;
      const n4 = mask[i - 1] + mask[i + 1] + mask[i - w] + mask[i + w];
      if (n4 >= 3) out[i] = 1;
    }
  return out;
}

/* ----------------------------------------------------------- components */

export interface Component {
  id: number;
  area: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Median y of the component's pixels. */
  my: number;
  pixels: number[];
}

/** Connected pieces of ink (8-connected), largest first is not guaranteed. */
export function components(mask: Uint8Array, w: number, h: number, minArea = 4): Component[] {
  const seen = new Uint8Array(mask.length);
  const out: Component[] = [];
  const stack: number[] = [];
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i] || seen[i]) continue;
    seen[i] = 1;
    stack.push(i);
    const pixels: number[] = [];
    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    while (stack.length) {
      const j = stack.pop()!;
      pixels.push(j);
      const x = j % w;
      const y = (j - x) / w;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy += 1)
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const k = yy * w + xx;
          if (mask[k] && !seen[k]) {
            seen[k] = 1;
            stack.push(k);
          }
        }
    }
    if (pixels.length < minArea) continue;
    const ys = pixels.map((p) => Math.floor(p / w)).sort((a, b) => a - b);
    out.push({ id: out.length, area: pixels.length, x0, y0, x1: x1 + 1, y1: y1 + 1, my: ys[ys.length >> 1], pixels });
  }
  return out;
}

/* ------------------------------------------------------------- thinning */

/** Zhang-Suen thinning: the middle line of each stroke, one pixel wide. */
export function thin(mask: Uint8Array, w: number, h: number): Uint8Array {
  const m = mask.slice();
  const del: number[] = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (let pass = 0; pass < 2; pass += 1) {
      del.length = 0;
      for (let y = 1; y < h - 1; y += 1)
        for (let x = 1; x < w - 1; x += 1) {
          const i = y * w + x;
          if (!m[i]) continue;
          const p2 = m[i - w];
          const p3 = m[i - w + 1];
          const p4 = m[i + 1];
          const p5 = m[i + w + 1];
          const p6 = m[i + w];
          const p7 = m[i + w - 1];
          const p8 = m[i - 1];
          const p9 = m[i - w - 1];
          const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (b < 2 || b > 6) continue;
          const seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
          let a = 0;
          for (let k = 0; k < 8; k += 1) if (seq[k] === 0 && seq[k + 1] === 1) a += 1;
          if (a !== 1) continue;
          if (pass === 0 ? p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0 : p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
          del.push(i);
        }
      for (const i of del) m[i] = 0;
      if (del.length) changed = true;
    }
  }
  return m;
}

/** Distance from each ink pixel to the paper (chamfer 3-4), in pixels. */
export function inkDepth(mask: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e9;
  const d = new Float32Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) d[i] = mask[i] ? INF : 0;
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (!d[i]) continue;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 3);
      if (y > 0) v = Math.min(v, d[i - w] + 3);
      if (x > 0 && y > 0) v = Math.min(v, d[i - w - 1] + 4);
      if (x < w - 1 && y > 0) v = Math.min(v, d[i - w + 1] + 4);
      d[i] = v;
    }
  for (let y = h - 1; y >= 0; y -= 1)
    for (let x = w - 1; x >= 0; x -= 1) {
      const i = y * w + x;
      if (!d[i]) continue;
      let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + 3);
      if (y < h - 1) v = Math.min(v, d[i + w] + 3);
      if (x < w - 1 && y < h - 1) v = Math.min(v, d[i + w + 1] + 4);
      if (x > 0 && y < h - 1) v = Math.min(v, d[i + w - 1] + 4);
      d[i] = v;
    }
  for (let i = 0; i < d.length; i += 1) d[i] /= 3;
  return d;
}

/* ---------------------------------------------------- skeleton to paths */

const N8 = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

/**
 * Turns a one-pixel skeleton (a set of pixel indices) into pen paths: pieces between ends and
 * crossings are followed pixel by pixel, short spurs are dropped, and pieces meeting at a crossing
 * are chained along the straightest continuation, as a pen goes through a loop or a cross.
 */
export function skeletonPaths(pixels: Set<number>, w: number, spur: number): Stroke[] {
  const nb = (i: number): number[] => {
    const x = i % w;
    const out: number[] = [];
    for (const [dx, dy] of N8) {
      if ((dx === -1 && x === 0) || (dx === 1 && x === w - 1)) continue;
      const j = i + dy * w + dx;
      if (pixels.has(j)) out.push(j);
    }
    return out;
  };
  // Remove pixels that only make a corner thicker (keeps degree counts honest).
  for (const i of [...pixels]) {
    const x = i % w;
    const has = (dx: number, dy: number) => ((dx === -1 && x === 0) || (dx === 1 && x === w - 1) ? false : pixels.has(i + dy * w + dx));
    const corner =
      (has(1, 0) && has(0, 1) && !has(1, 1) && !has(-1, 0) && !has(0, -1)) ||
      (has(-1, 0) && has(0, 1) && !has(-1, 1) && !has(1, 0) && !has(0, -1)) ||
      (has(1, 0) && has(0, -1) && !has(1, -1) && !has(-1, 0) && !has(0, 1)) ||
      (has(-1, 0) && has(0, -1) && !has(-1, -1) && !has(1, 0) && !has(0, 1));
    if (corner && nb(i).length === 2) pixels.delete(i);
  }
  const neigh = new Map<number, number[]>();
  for (const i of pixels) neigh.set(i, nb(i));
  // A pixel is an end (one way out) or a crossing (three or more) by the number of separate runs of
  // skeleton around it, not by its neighbour count: a stair step on a diagonal is still a plain path.
  const RING = [
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
  ];
  const runs = new Map<number, number>();
  for (const i of pixels) {
    const x = i % w;
    const on = RING.map(([dx, dy]) => ((dx === -1 && x === 0) || (dx === 1 && x === w - 1) ? false : pixels.has(i + dy * w + dx)));
    let r = 0;
    for (let k = 0; k < 8; k += 1) if (!on[k] && on[(k + 1) % 8]) r += 1;
    if (r === 0 && on.every(Boolean)) r = 0;
    runs.set(i, r);
  }
  const isNode = (i: number) => runs.get(i) !== 2;
  const is4 = (a: number, b: number) => Math.abs(a - b) === 1 || Math.abs(a - b) === w;

  interface Edge {
    a: number;
    b: number;
    pts: number[];
    live: boolean;
  }
  const edges: Edge[] = [];
  const used = new Set<number>();
  const K = 1 << 26;
  const key = (a: number, b: number) => (a < b ? a * K + b : b * K + a);
  const stepped = new Set<number>();
  const walk = (start: number, next: number): Edge | null => {
    if (stepped.has(key(start, next)) || (!isNode(next) && used.has(next))) return null;
    stepped.add(key(start, next));
    const pts = [start];
    const inPath = new Set<number>([start]);
    let prev = start;
    let cur = next;
    for (let guard = 0; guard < 200000; guard += 1) {
      pts.push(cur);
      inPath.add(cur);
      if (isNode(cur) || (cur === start && pts.length > 2)) break;
      used.add(cur);
      const options = neigh.get(cur)!.filter((j) => j !== prev && (j === start ? pts.length > 3 : !inPath.has(j)) && (isNode(j) || !used.has(j)));
      if (options.length === 0) break;
      // A crossing next door ends the piece there; otherwise the straight (4-neighbour) step first.
      options.sort((p, q) => Number(!isNode(p)) - Number(!isNode(q)) || Number(!is4(cur, p)) - Number(!is4(cur, q)));
      const step = options[0];
      stepped.add(key(cur, step));
      prev = cur;
      cur = step;
    }
    return { a: start, b: pts[pts.length - 1], pts, live: true };
  };
  for (const i of pixels)
    if (isNode(i))
      for (const j of neigh.get(i)!) {
        const e = walk(i, j);
        if (e) edges.push(e);
      }
  // Closed loops with no end and no crossing (an o written as one ring).
  for (const i of pixels) {
    if (isNode(i) || used.has(i)) continue;
    const n = neigh.get(i)!;
    if (n.length === 0) continue;
    used.add(i);
    const e = walk(i, n[0]);
    if (e) edges.push({ ...e, b: i, pts: e.pts[e.pts.length - 1] === i ? e.pts : [...e.pts, i] });
  }
  const at = new Map<number, Edge[]>();
  for (const e of edges) {
    at.set(e.a, [...(at.get(e.a) ?? []), e]);
    if (e.b !== e.a) at.set(e.b, [...(at.get(e.b) ?? []), e]);
  }
  const liveAt = (p: number) => (at.get(p) ?? []).filter((e) => e.live);
  // Drop spurs: short pieces that end in the open and leave from a crossing.
  for (let round = 0; round < 3; round += 1) {
    for (const e of edges) {
      if (!e.live || e.pts.length > spur || e.a === e.b) continue;
      const endA = liveAt(e.a).length === 1;
      const endB = liveAt(e.b).length === 1;
      if (endA !== endB) e.live = false;
    }
  }
  for (const e of edges) if (e.pts.length < 2) e.live = false;
  const xy = (i: number): [number, number] => [i % w, Math.floor(i / w)];
  const dir = (pts: number[], fromStart: boolean): [number, number] => {
    const k = Math.min(pts.length - 1, 6);
    const [ax, ay] = xy(fromStart ? pts[0] : pts[pts.length - 1]);
    const [bx, by] = xy(fromStart ? pts[k] : pts[pts.length - 1 - k]);
    const l = Math.hypot(bx - ax, by - ay) || 1;
    return [(bx - ax) / l, (by - ay) / l];
  };
  const strokes: Stroke[] = [];
  let left = edges.filter((e) => e.live).length;
  while (left > 0) {
    // Start at an open end, leftmost first; else the leftmost piece.
    let start: Edge | null = null;
    let from = 0;
    let best = Infinity;
    for (const e of edges) {
      if (!e.live) continue;
      for (const p of [e.a, e.b]) {
        const open = liveAt(p).length === 1;
        const [x, y] = xy(p);
        const score = x + y * 0.15 - (open ? 1e6 : 0);
        if (score < best) {
          best = score;
          start = e;
          from = p;
        }
      }
    }
    if (!start) break;
    let pts = start.a === from ? start.pts.slice() : start.pts.slice().reverse();
    start.live = false;
    left -= 1;
    let end = pts[pts.length - 1];
    for (let guard = 0; guard < 1000; guard += 1) {
      const out = liveAt(end);
      if (out.length === 0) break;
      const [ix, iy] = dir(pts, false);
      let next: Edge | null = null;
      let bestCos = -2;
      for (const e of out) {
        const seq = e.a === end ? e.pts : e.pts.slice().reverse();
        const d = dir(seq, true);
        const c = -(d[0] * ix + d[1] * iy);
        if (c > bestCos) {
          bestCos = c;
          next = e;
        }
      }
      // A sharp turn at a crossing ends the stroke unless it is the only way on.
      if (!next || (bestCos < -0.2 && out.length > 1) || bestCos < -0.6) break;
      const seq = next.a === end ? next.pts : next.pts.slice().reverse();
      pts = pts.concat(seq.slice(1));
      next.live = false;
      left -= 1;
      end = pts[pts.length - 1];
    }
    if (pts.length >= 2) strokes.push(pts.map((i) => xy(i)));
  }
  return strokes.map((s) => simplify(smoothPoints(s, 2), 0.45)).filter((s) => s.length >= 2);
}

function smoothPoints(s: Stroke, r: number): Stroke {
  if (s.length < 5) return s.map((p) => [p[0], p[1]]);
  return s.map((p, i) => {
    if (i === 0 || i === s.length - 1) return [p[0], p[1]];
    let x = 0;
    let y = 0;
    let c = 0;
    for (let k = Math.max(0, i - r); k <= Math.min(s.length - 1, i + r); k += 1) {
      x += s[k][0];
      y += s[k][1];
      c += 1;
    }
    return [x / c, y / c];
  });
}

/** Ramer-Douglas-Peucker. */
export function simplify(s: Stroke, eps: number): Stroke {
  if (s.length < 3) return s;
  const keep = new Uint8Array(s.length);
  keep[0] = 1;
  keep[s.length - 1] = 1;
  const stack: [number, number][] = [[0, s.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = s[a];
    const [bx, by] = s[b];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    let far = -1;
    let fd = eps;
    for (let i = a + 1; i < b; i += 1) {
      const d = Math.abs((bx - ax) * (ay - s[i][1]) - (ax - s[i][0]) * (by - ay)) / len;
      if (d > fd) {
        fd = d;
        far = i;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return s.filter((_, i) => keep[i]);
}

/* ------------------------------------------------------- letter widths */

/** Typical width of a joined letter, in x-heights, entry and exit strokes included. */
const WIDTH: Record<string, number> = {
  a: 1.05, b: 0.95, c: 0.8, d: 1.05, e: 0.8, f: 0.75, g: 1.0, h: 1.1, i: 0.55, j: 0.6, k: 1.05, l: 0.6, m: 1.75,
  n: 1.2, o: 0.95, p: 1.1, q: 1.0, r: 0.9, s: 0.8, t: 0.65, u: 1.15, v: 1.0, w: 1.5, x: 1.0, y: 1.05, z: 0.95,
  '.': 0.3, ',': 0.35, ':': 0.35, ';': 0.35, '-': 0.7, "'": 0.3, '!': 0.45, '?': 0.85, '(': 0.5, ')': 0.5,
};
const ASCENDERS = new Set([...'bdfhklt']);
const DESCENDERS = new Set([...'fgjpqyz']);
const SMALL = new Set([...'acemnorsuvwx']);
const DOTTED = new Set([...'ij']);
const TOP_EXIT = new Set([...'obvw']);

function expectedWidth(ch: string, learned?: Map<string, number>): number {
  const l = learned?.get(ch);
  if (l) return l;
  if (WIDTH[ch] !== undefined) return WIDTH[ch];
  if (/[A-Z]/.test(ch)) return 1.7;
  if (/[0-9]/.test(ch)) return 0.95;
  return 1;
}

/* ------------------------------------------------------- the main pass */

export interface WordDebug {
  line: number;
  word: string;
  k: number;
  cx0: number;
  cy0: number;
  CW: number;
  CH: number;
  mask: Uint8Array;
  skel: Uint8Array;
  cuts: number[];
  cutPx: number[];
  cands: number[];
  candPx: number[];
  slant: number;
  baseline: [number, number];
  xh: number;
}

interface WordInk {
  comps: Component[];
  x0: number;
  x1: number;
}

/**
 * Finds every letter of the transcript in the photo. `lines` is the text of each handwritten line,
 * top to bottom, as read and corrected.
 */
export function liftLetters(img: RGBAImage, lines: string[], debug?: (d: WordDebug) => void): LiftResult {
  const { width: w, height: h } = img;
  const map = inkMap(img);
  const mask = map.mask;
  const depth = inkDepth(mask, w, h);
  let comps = components(mask, w, h, 3);
  // Specks: far smaller than a stroke dot.
  const areas = comps.map((c) => c.area).sort((a, b) => a - b);
  const big = areas[Math.floor(areas.length * 0.9)] ?? 0;
  comps = comps.filter((c) => c.area >= Math.max(6, big * 0.004));

  const n = Math.max(1, lines.length);
  const bands = lineBands(comps, mask, w, h, n);
  const byLine: Component[][] = bands.map(() => []);
  for (const c of comps) {
    let best = -1;
    let bestD = Infinity;
    bands.forEach((b, k) => {
      const d = c.my < b.y0 ? b.y0 - c.my : c.my > b.y1 ? c.my - b.y1 : 0;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    });
    if (best >= 0 && bestD < (bands[best].y1 - bands[best].y0) * 0.8) byLine[best].push(c);
  }

  // Pen width from the depth along the middle of the strokes.
  const depths: number[] = [];
  for (let i = 0; i < mask.length; i += 7) if (mask[i] && depth[i] >= 1) depths.push(depth[i]);
  depths.sort((a, b) => a - b);
  const penPx = Math.max(1.5, 2 * (depths[Math.floor(depths.length * 0.75)] ?? 1));

  const result: LiftResult = { letters: [], lines: [], penPx, xHeight: 0 };
  const lineData = byLine.map((cs, li) => measureLine(cs, w, mask, lines[li] ?? ''));
  const xhs = lineData.map((l) => l.xHeight).filter((v) => v > 0).sort((a, b) => a - b);
  const xhAll = xhs[xhs.length >> 1] || 20;
  result.xHeight = xhAll;

  // First pass with typical widths, then again with this hand's own median widths.
  let learned: Map<string, number> | undefined;
  for (let pass = 0; pass < 2; pass += 1) {
    result.letters = [];
    result.lines = [];
    const widths = new Map<string, number[]>();
    byLine.forEach((cs, li) => {
      const text = (lines[li] ?? '').trim();
      const L = lineData[li];
      const xh = Math.min(xhAll * 1.25, Math.max(xhAll * 0.8, L.xHeight || xhAll));
      const words = text.split(/\s+/).filter(Boolean);
      const inks = splitWords(cs, words, xh, w, L.baseline);
      const lineOut: LiftedLine = {
        text,
        box: L.box,
        baseline: L.baseline,
        xHeight: xh,
        words: [],
      };
      words.forEach((word, wi) => {
        const ink = inks[wi];
        if (!ink) return;
        const cutAt = (shift: number) =>
          cutWord(ink, word, map, w, h, L.baseline, xh, penPx, learned, pass === 1 && debug ? (d) => debug({ ...d, line: li + 1, word }) : undefined, shift);
        // The cut depends a little on where the enlargement grid falls: a word that fits poorly or loses a letter
        // is cut again on two shifted grids in the final pass, and the best cut is kept.
        let cut = cutAt(0);
        const n = chars(word).length;
        for (let shift = 1; pass === 1 && shift <= 2 && (cut.fit < 0.7 || cut.letters.length < n); shift += 1) {
          const again = cutAt(shift);
          if (again.letters.length > cut.letters.length || (again.letters.length === cut.letters.length && again.fit > cut.fit)) cut = again;
        }
        lineOut.words.push({ text: word, index: wi, box: cut.box, fit: cut.fit, size: cut.scale });
        for (const letter of cut.letters) {
          result.letters.push({ ...letter, line: li + 1, wordIndex: wi, word });
          if (letter.score > 0.45) {
            const list = widths.get(letter.ch) ?? [];
            list.push((letter.box[2] - letter.box[0]) / xh);
            widths.set(letter.ch, list);
          }
        }
      });
      result.lines.push(lineOut);
    });
    learned = new Map();
    for (const [ch, list] of widths) {
      if (list.length < 2) continue;
      list.sort((a, b) => a - b);
      const med = list[list.length >> 1];
      learned.set(ch, 0.5 * med + 0.5 * expectedWidth(ch));
    }
  }
  // Each word's width against the hand's usual width for its letters.
  const scales = result.lines.flatMap((l) => l.words.filter((x) => x.fit > 0.5 && x.size > 0).map((x) => x.size)).sort((a, b) => a - b);
  const usual = scales[scales.length >> 1] || 1;
  for (const l of result.lines) for (const x of l.words) x.size = Math.round((x.size / usual) * 100) / 100;
  rankByLikeness(result.letters, xhAll);
  return result;
}

interface Band {
  y0: number;
  y1: number;
}

/** n horizontal bands of writing, from the profile of the ink, cut at its faintest rows. */
function lineBands(comps: Component[], mask: Uint8Array, w: number, h: number, n: number): Band[] {
  const rows = new Float64Array(h);
  for (let y = 0; y < h; y += 1) {
    let s = 0;
    for (let x = 0; x < w; x += 1) s += mask[y * w + x];
    rows[y] = s;
  }
  let top0 = 0;
  let bottom0 = h - 1;
  while (top0 < h && rows[top0] === 0) top0 += 1;
  while (bottom0 > 0 && rows[bottom0] === 0) bottom0 -= 1;
  // Smooth over a quarter of a line pitch, so ascenders and descenders fold into their line's peak.
  const r = Math.max(2, Math.round((bottom0 - top0) / n / 4));
  const sm = new Float64Array(h);
  for (let y = 0; y < h; y += 1) {
    let s = 0;
    for (let d = -r; d <= r; d += 1) s += rows[Math.min(h - 1, Math.max(0, y + d))];
    sm[y] = s;
  }
  // Peaks: the n strongest local maxima at least 0.45 of a line pitch apart.
  let top = 0;
  let bottom = h - 1;
  while (top < h && rows[top] === 0) top += 1;
  while (bottom > 0 && rows[bottom] === 0) bottom -= 1;
  const pitch = Math.max(4, (bottom - top) / n);
  const cand: number[] = [];
  for (let y = 1; y < h - 1; y += 1) if (sm[y] > 0 && sm[y] >= sm[y - 1] && sm[y] >= sm[y + 1]) cand.push(y);
  cand.sort((a, b) => sm[b] - sm[a]);
  const peaks: number[] = [];
  for (const y of cand) {
    if (peaks.every((p) => Math.abs(p - y) > pitch * 0.6)) peaks.push(y);
    if (peaks.length === n) break;
  }
  peaks.sort((a, b) => a - b);
  while (peaks.length < n) peaks.push(Math.min(h - 1, (peaks[peaks.length - 1] ?? top) + pitch));
  const cuts = [Math.max(0, top - 1)];
  for (let k = 0; k < n - 1; k += 1) {
    let best = peaks[k];
    for (let y = peaks[k]; y <= peaks[k + 1]; y += 1) if (sm[y] < sm[best]) best = y;
    cuts.push(best);
  }
  cuts.push(Math.min(h, bottom + 1));
  void comps;
  return peaks.map((_, k) => ({ y0: cuts[k], y1: cuts[k + 1] }));
}

interface LineMeasure {
  box: Box4;
  baseline: [number, number];
  xHeight: number;
}

/** Baseline (a straight line fitted through the word bottoms) and x-height of one line. */
function measureLine(cs: Component[], w: number, mask: Uint8Array, text: string): LineMeasure {
  void text;
  if (cs.length === 0) return { box: [0, 0, 0, 0], baseline: [0, 0], xHeight: 0 };
  const x0 = Math.min(...cs.map((c) => c.x0));
  const x1 = Math.max(...cs.map((c) => c.x1));
  const y0 = Math.min(...cs.map((c) => c.y0));
  const y1 = Math.max(...cs.map((c) => c.y1));
  // Core band in vertical slices: where the slice's ink is densest.
  const slices = Math.max(1, Math.round((x1 - x0) / Math.max(40, (y1 - y0) * 1.5)));
  const pts: [number, number, number][] = [];
  const hs: number[] = [];
  const own = new Uint8Array(mask.length);
  for (const c of cs) for (const p of c.pixels) own[p] = 1;
  for (let s = 0; s < slices; s += 1) {
    const a = Math.floor(x0 + ((x1 - x0) * s) / slices);
    const b = Math.floor(x0 + ((x1 - x0) * (s + 1)) / slices);
    const prof = new Float64Array(y1 - y0 + 1);
    let any = 0;
    for (let y = y0; y <= y1; y += 1)
      for (let x = a; x < b; x += 1)
        if (own[y * w + x]) {
          prof[y - y0] += 1;
          any += 1;
        }
    if (any < 20) continue;
    const max = Math.max(...prof);
    let lo = -1;
    let hi = -1;
    // The longest run of rows above 40% of the peak.
    let runStart = -1;
    let bestLen = 0;
    for (let i = 0; i <= prof.length; i += 1) {
      const on = i < prof.length && prof[i] >= max * 0.4;
      if (on && runStart < 0) runStart = i;
      if (!on && runStart >= 0) {
        if (i - runStart > bestLen) {
          bestLen = i - runStart;
          lo = runStart;
          hi = i - 1;
        }
        runStart = -1;
      }
    }
    if (lo < 0) continue;
    pts.push([(a + b) / 2, y0 + hi + 0.5, any]);
    hs.push(hi - lo + 1);
  }
  hs.sort((a, b) => a - b);
  const xHeight = hs.length ? hs[hs.length >> 1] : (y1 - y0) / 3;
  let A = y1 - xHeight * 0.6;
  let Bs = 0;
  if (pts.length >= 3) {
    // Weighted least squares, then once more without the worst residuals.
    const fit = (ps: [number, number, number][]) => {
      let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (const [x, y, wt] of ps) {
        sw += wt; sx += wt * x; sy += wt * y; sxx += wt * x * x; sxy += wt * x * y;
      }
      const d = sw * sxx - sx * sx;
      const b = Math.abs(d) < 1e-9 ? 0 : (sw * sxy - sx * sy) / d;
      const a = (sy - b * sx) / sw;
      return [a, b] as [number, number];
    };
    let [a, b] = fit(pts);
    const kept = pts.filter(([x, y]) => Math.abs(y - (a + b * x)) < xHeight * 0.45);
    if (kept.length >= 3) [a, b] = fit(kept);
    A = a;
    Bs = Math.max(-0.08, Math.min(0.08, b));
  } else if (pts.length) {
    A = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  }
  return { box: [x0, y0, x1, y1], baseline: [A, Bs], xHeight };
}

/** Groups a line's ink into `count` words at the widest gaps. */
function splitWords(cs: Component[], words: string[], xh: number, w: number, baseline: [number, number]): WordInk[] {
  const count = words.length;
  if (cs.length === 0 || count === 0) return [];
  // Each piece's extent in the middle of the x-height band, where words stay apart even when
  // loops of f, g or capitals reach under or over their neighbours.
  const core = cs.map((c) => {
    let x0 = Infinity;
    let x1 = -Infinity;
    for (const p of c.pixels) {
      const x = p % w;
      const y = (p - x) / w;
      const z = (baseline[0] + baseline[1] * x - y) / xh;
      if (z < 0.12 || z > 0.88) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
    }
    return x0 <= x1 ? { c, x0, x1: x1 + 1 } : null;
  });
  const spans = core.filter((v): v is { c: Component; x0: number; x1: number } => v !== null).sort((a, b) => a.x0 - b.x0);
  if (spans.length === 0) return [{ comps: cs.slice(), x0: Math.min(...cs.map((c) => c.x0)), x1: Math.max(...cs.map((c) => c.x1)) }];
  const runs: { x0: number; x1: number }[] = [];
  for (const s of spans) {
    const last = runs[runs.length - 1];
    if (last && s.x0 <= last.x1 + xh * 0.12) last.x1 = Math.max(last.x1, s.x1);
    else runs.push({ x0: s.x0, x1: s.x1 });
  }
  let groups: { x0: number; x1: number }[];
  if (runs.length <= count) groups = runs;
  else {
    // Choose the word breaks among the gaps: wide gaps, and words as long as their letters say.
    const R = runs.length;
    const gapAfter = runs.slice(0, -1).map((r, i) => runs[i + 1].x0 - r.x1);
    const widest = gapAfter.slice().sort((a, b) => b - a).slice(0, count - 1).reduce((a, b) => a + b, 0);
    const exp = words.map((t) => chars(t).reduce((a, c) => a + expectedWidth(c), 0));
    const scale = Math.max(1, runs[R - 1].x1 - runs[0].x0 - widest) / exp.reduce((a, b) => a + b, 0);
    const wordCost = (k: number, i: number, j: number) => {
      const e = exp[k] * scale;
      return ((runs[j].x1 - runs[i].x0 - e) / (0.3 * e + 0.6 * xh)) ** 2;
    };
    const gapCost = (g: number) => 3 * Math.max(0, 0.9 - g / xh) ** 2;
    const INF = 1e18;
    const dp = Array.from({ length: count + 1 }, () => new Float64Array(R + 1).fill(INF));
    const back = Array.from({ length: count + 1 }, () => new Int32Array(R + 1).fill(-1));
    dp[0][0] = 0;
    for (let k = 1; k <= count; k += 1)
      for (let j = k; j <= R; j += 1)
        for (let i = k - 1; i < j; i += 1) {
          if (dp[k - 1][i] >= INF) continue;
          const v = dp[k - 1][i] + wordCost(k - 1, i, j - 1) + (i > 0 ? gapCost(gapAfter[i - 1]) : 0);
          if (v < dp[k][j]) {
            dp[k][j] = v;
            back[k][j] = i;
          }
        }
    const starts: number[] = [];
    let j = R;
    for (let k = count; k > 0; k -= 1) {
      const i = back[k][j];
      starts.unshift(i);
      j = i;
    }
    groups = starts.map((i, k) => ({ x0: runs[i].x0, x1: Math.max(...runs.slice(i, k + 1 < starts.length ? starts[k + 1] : R).map((r) => r.x1)) }));
  }
  const out: WordInk[] = groups.map((g) => ({ comps: [], x0: g.x0, x1: g.x1 }));
  cs.forEach((c, i) => {
    const k = core[i];
    const cx = k ? (k.x0 + k.x1) / 2 : (c.x0 + c.x1) / 2;
    let best = 0;
    let bestD = Infinity;
    out.forEach((g, j) => {
      const d = cx < g.x0 ? g.x0 - cx : cx > g.x1 ? cx - g.x1 : 0;
      if (d < bestD) {
        bestD = d;
        best = j;
      }
    });
    out[best].comps.push(c);
  });
  while (out.length < count) out.push({ comps: [], x0: out[out.length - 1].x1, x1: out[out.length - 1].x1 });
  return out;
}

interface CutResult {
  box: Box4;
  fit: number;
  /** The word's width over the sum of its letters' expected widths, in x-heights. */
  scale: number;
  letters: Omit<LiftedLetter, 'line' | 'wordIndex' | 'word'>[];
}

/**
 * Cuts one word into its letters. The word is first straightened (slant removed), then a cut is
 * allowed where the pen crosses a column once, low or in the middle (a join between two letters),
 * or not at all (a gap). Dynamic programming picks the cuts whose letter widths and heights best
 * fit the word's text: an l must reach up, a g must reach down, an e must stay small.
 */
function cutWord(
  ink: WordInk,
  word: string,
  map: InkMap,
  w: number,
  h: number,
  baseline: [number, number],
  xh: number,
  penPx: number,
  learned?: Map<string, number>,
  debug?: (d: Omit<WordDebug, 'line' | 'word'>) => void,
  shift = 0,
): CutResult {
  const text = chars(word);
  let bx0 = w, by0 = h, bx1 = 0, by1 = 0;
  let count = 0;
  for (const c of ink.comps) {
    count += c.area;
    bx0 = Math.min(bx0, c.x0);
    by0 = Math.min(by0, c.y0);
    bx1 = Math.max(bx1, c.x1);
    by1 = Math.max(by1, c.y1);
  }
  const box: Box4 = [bx0, by0, bx1, by1];
  if (count === 0 || text.length === 0) return { box, fit: 0, scale: 0, letters: [] };

  const k = Math.min(4, Math.max(1, 40 / xh));
  // The word's ink, enlarged so a small hand keeps its loops when thinned. The enlargement grid is anchored a few
  // pixels from the ink; `shift` moves it.
  const pad = 3 + shift;
  const cx0 = Math.max(0, bx0 - pad);
  const cy0 = Math.max(0, by0 - pad);
  const cw = Math.min(w, bx1 + pad) - cx0;
  const ch = Math.min(h, by1 + pad) - cy0;
  const member = new Uint8Array(cw * ch);
  for (const c of ink.comps)
    for (const p of c.pixels) {
      const x = (p % w) - cx0;
      const y = Math.floor(p / w) - cy0;
      for (let dy = -1; dy <= 1; dy += 1)
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < cw && yy < ch) member[yy * cw + xx] = 1;
        }
    }
  const CW = Math.ceil(cw * k);
  const CH = Math.ceil(ch * k);
  const up = new Uint8Array(CW * CH);
  const thr = map.strong * 0.75;
  const D = map.dark;
  for (let Y = 0; Y < CH; Y += 1) {
    const fy = Math.min(ch - 1, Math.max(0, (Y + 0.5) / k - 0.5));
    const iy = Math.floor(fy);
    const ty = fy - iy;
    const iy1 = Math.min(ch - 1, iy + 1);
    for (let X = 0; X < CW; X += 1) {
      const fx = Math.min(cw - 1, Math.max(0, (X + 0.5) / k - 0.5));
      const ix = Math.floor(fx);
      if (!member[Math.round(fy) * cw + Math.round(fx)]) continue;
      const tx = fx - ix;
      const ix1 = Math.min(cw - 1, ix + 1);
      const g = (xx: number, yy: number) => D[(yy + cy0) * w + xx + cx0];
      const d = (g(ix, iy) * (1 - tx) + g(ix1, iy) * tx) * (1 - ty) + (g(ix, iy1) * (1 - tx) + g(ix1, iy1) * tx) * ty;
      if (d >= thr) up[Y * CW + X] = 1;
    }
  }
  fillSmallHoles(up, CW, CH, Math.max(4, k * k * 2.5));
  const smooth = majority(up, CW, CH);
  const skel = thin(smooth, CW, CH);
  const toX = (X: number) => cx0 + (X + 0.5) / k - 0.5;
  const toY = (Y: number) => cy0 + (Y + 0.5) / k - 0.5;
  const base = (x: number) => baseline[0] + baseline[1] * x;

  const skIdx: number[] = [];
  for (let i = 0; i < skel.length; i += 1) if (skel[i]) skIdx.push(i);
  if (skIdx.length < 3) return { box, fit: 0, scale: 0, letters: [] };
  const sk = skIdx.map((i) => [toX(i % CW), toY(Math.floor(i / CW))] as [number, number]);

  // Slant: the median lean of the steep stroke edges (downstrokes), from the mask's gradient.
  const slant = Math.tan(strokeLean(smooth, CW, CH));
  const U = (x: number, y: number) => x - (base(x) - y) * slant;
  // Height above the baseline in x-heights (positive up).
  const Z = (x: number, y: number) => (base(x) - y) / xh;

  // Column statistics in straightened space, in bins of one enlarged pixel.
  let u0 = Infinity;
  let u1 = -Infinity;
  const us = sk.map(([x, y]) => U(x, y));
  for (const u of us) {
    if (u < u0) u0 = u;
    if (u > u1) u1 = u;
  }
  u1 += 1 / k;
  const ncol = Math.ceil((u1 - u0) * k) + 1;
  const col = (u: number) => Math.min(ncol - 1, Math.max(0, Math.floor((u - u0) * k)));
  const colZ: number[][] = Array.from({ length: ncol }, () => []);
  // Only the band where letters join counts: a t-bar or an i-dot above, or a loop below, does not stop a cut.
  const zs0 = sk.map(([x, y]) => Z(x, y));
  const allTop = new Float64Array(ncol).fill(-Infinity);
  const allBot = new Float64Array(ncol).fill(Infinity);
  sk.forEach((_, i) => {
    const c0 = col(us[i]);
    const z = zs0[i];
    if (z > allTop[c0]) allTop[c0] = z;
    if (z < allBot[c0]) allBot[c0] = z;
    if (z >= -0.35 && z <= 1.15) colZ[c0].push(z);
  });
  const top = new Float64Array(ncol).fill(-Infinity);
  const bot = new Float64Array(ncol).fill(Infinity);
  const crossings = new Int32Array(ncol);
  const crossZ = new Float64Array(ncol).fill(NaN);
  const runLen = new Float64Array(ncol);
  const gapZ = 2.2 / xh;
  for (let c = 0; c < ncol; c += 1) {
    top[c] = allTop[c];
    bot[c] = allBot[c];
    const zs = colZ[c].sort((a, b) => b - a);
    if (zs.length === 0) continue;
    let runs = 1;
    let start = zs[0];
    let longest = 0;
    for (let q = 1; q < zs.length; q += 1)
      if (zs[q - 1] - zs[q] > gapZ) {
        runs += 1;
        longest = Math.max(longest, start - zs[q - 1]);
        start = zs[q];
      }
    longest = Math.max(longest, start - zs[zs.length - 1]);
    crossings[c] = runs;
    crossZ[c] = runs === 1 ? (zs[0] + zs[zs.length - 1]) / 2 : NaN;
    runLen[c] = longest;
  }
  // Places a cut may go: a gap between pieces of ink, or a point on a joining stroke, low or in the
  // middle of the x-height band, on a simple stretch of the path that runs across rather than down,
  // and whose removal splits the path (a point on a loop does not).
  interface Cand {
    u: number;
    cost: number;
    px: number;
    z: number;
  }
  const cands: Cand[] = [];
  for (let c = 1; c < ncol - 1; c += 1) {
    if (allTop[c] !== -Infinity) continue;
    let e = c;
    while (e + 1 < ncol - 1 && allTop[e + 1] === -Infinity) e += 1;
    // A real gap, not a column the straightened path stepped over.
    if ((e - c + 1) / k >= 0.12 * xh) cands.push({ u: u0 + ((c + e) / 2 + 0.5) / k, cost: 0, px: -1, z: NaN });
    c = e;
  }
  const degOf = new Uint8Array(skel.length);
  for (const i of skIdx) {
    const x = i % CW;
    let d = 0;
    for (const [dx, dy] of N8) {
      const xx = x + dx;
      const j = i + dy * CW + dx;
      if (xx >= 0 && xx < CW && j >= 0 && j < skel.length && skel[j]) d += 1;
    }
    degOf[i] = d;
  }
  const R = Math.max(2, Math.round(0.12 * xh * k));
  const nearJ = new Uint8Array(skel.length);
  for (const i of skIdx) {
    if (degOf[i] < 3) continue;
    const x = i % CW;
    const y = (i - x) / CW;
    for (let dy = -R; dy <= R; dy += 1)
      for (let dx = -R; dx <= R; dx += 1) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < CW && yy < CH) nearJ[yy * CW + xx] = 1;
      }
  }
  const bridges = (i: number): boolean => {
    const x = i % CW;
    const nbs: number[] = [];
    for (const [dx, dy] of N8) {
      const xx = x + dx;
      const j = i + dy * CW + dx;
      if (xx >= 0 && xx < CW && j >= 0 && j < skel.length && skel[j]) nbs.push(j);
    }
    if (nbs.length !== 2) return false;
    const [a, b] = nbs;
    const limit = Math.round(5 * xh * k);
    const seenB = new Set<number>([i, a]);
    const queue = [a];
    for (let head = 0; head < queue.length && queue.length < limit; head += 1) {
      const p = queue[head];
      const px = p % CW;
      for (const [dx, dy] of N8) {
        const xx = px + dx;
        const q = p + dy * CW + dx;
        if (xx < 0 || xx >= CW || q < 0 || q >= skel.length || !skel[q] || seenB.has(q)) continue;
        if (q === b && p !== a) return false;
        if (q === b) continue;
        seenB.add(q);
        queue.push(q);
      }
    }
    return true;
  };
  const pts: Cand[] = [];
  skIdx.forEach((i, t) => {
    if (degOf[i] !== 2 || nearJ[i]) return;
    const z = zs0[t];
    if (z < -0.3 || z > 1.1) return;
    const x = i % CW;
    const y = (i - x) / CW;
    let m = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (let dy = -R; dy <= R; dy += 1)
      for (let dx = -R; dx <= R; dx += 1) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= CW || yy >= CH || !skel[yy * CW + xx]) continue;
        m += 1; sx += dx; sy += dy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
      }
    if (m < 3) return;
    const cxx = sxx / m - (sx / m) ** 2;
    const cyy = syy / m - (sy / m) ** 2;
    const cxy = sxy / m - (sx / m) * (sy / m);
    const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const ddx = Math.cos(theta);
    const ddy = Math.sin(theta);
    // Across, not down the slant of the hand.
    if (Math.abs(ddx + ddy * slant) < 0.55 * Math.abs(ddy)) return;
    const cost = z < 0.5 ? 0.2 + 0.4 * Math.max(0, z) : 0.4 + 0.8 * (z - 0.5);
    pts.push({ u: us[t], cost, px: i, z });
  });
  pts.sort((a, b) => a.u - b.u);
  // One candidate per short stretch along the word: the cheapest point that splits the path.
  const step = 0.09 * xh;
  for (let s = 0; s < pts.length; ) {
    let e = s;
    while (e + 1 < pts.length && pts[e + 1].u - pts[s].u < step) e += 1;
    const group = pts.slice(s, e + 1).sort((a, b) => a.cost - b.cost);
    const pick = group.find((g) => bridges(g.px));
    if (pick) cands.push(pick);
    s = e + 1;
  }
  cands.sort((a, b) => a.u - b.u);
  const n = text.length;
  const exp = text.map((t) => expectedWidth(t, learned));
  const sumE = exp.reduce((a, b) => a + b, 0);
  const scale = (u1 - u0) / xh / sumE;
  const pos = [u0, ...cands.map((d) => d.u), u1];
  const cost = [0, ...cands.map((d) => d.cost), 0];
  const zAt = [NaN, ...cands.map((d) => d.z), NaN];
  // The price of cutting at candidate j after letter q: o, b, v and w leave from the top of the
  // x-height, every other letter from the bottom.
  const cutCost = (j: number, q: number) => {
    const z = zAt[j];
    if (Number.isNaN(z)) return cost[j];
    if (TOP_EXIT.has(text[q])) return z > 0.55 ? 0.2 + 0.3 * Math.abs(z - 0.9) : 0.9 + 0.4 * (0.55 - z);
    return cost[j];
  };
  const topQ = rangeQuery(top, Math.max);
  const botQ = rangeQuery(bot, Math.min);
  const zoneCost = (q: number, a: number, b: number) => {
    const t = text[q];
    const ca = col(a);
    const cb = Math.max(ca, Math.min(ncol - 1, col(b)));
    const upZ = topQ(ca, cb);
    const down = botQ(ca, cb);
    if (upZ === -Infinity) return 6;
    let s = 0;
    const tall = /[A-Z0-9!?(){}]/.test(t) || ASCENDERS.has(t);
    if (tall && upZ < 1.45) s += 2.5 * (1.45 - upZ);
    if (SMALL.has(t) && upZ > 1.6) s += 2.5 * (upZ - 1.6);
    if (DOTTED.has(t) && upZ > 2.2) s += 2 * (upZ - 2.2);
    if (DESCENDERS.has(t) && down > -0.35) s += 2.5 * (down + 0.35);
    if (!DESCENDERS.has(t) && !/[,;()]/.test(t) && down < -0.55) s += 1.5 * (-0.55 - down);
    if (t === ',' && upZ > 0.7) s += 2;
    if (t === '.' && upZ > 0.6) s += 2;
    return s;
  };
  const widthCost = (q: number, a: number, b: number) => {
    const e = exp[q] * scale;
    const wdt = (b - a) / xh;
    return ((wdt - e) / (0.32 * e + 0.12)) ** 2;
  };
  const P = pos.length;
  const INF = 1e18;
  const maxSpan = Math.max(...exp) * scale * 3 + 1;
  const dp: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(P).fill(INF));
  const back: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(P).fill(-1));
  dp[0][0] = 0;
  for (let q = 1; q <= n; q += 1) {
    for (let j = 1; j < P; j += 1) {
      if (q === n && j !== P - 1) continue;
      if (q < n && j === P - 1) continue;
      for (let i = j - 1; i >= 0; i -= 1) {
        if ((pos[j] - pos[i]) / xh > maxSpan) break;
        if (dp[q - 1][i] >= INF) continue;
        const v = dp[q - 1][i] + widthCost(q - 1, pos[i], pos[j]) + zoneCost(q - 1, pos[i], pos[j]) + (q < n ? cutCost(j, q - 1) : 0);
        if (v < dp[q][j]) {
          dp[q][j] = v;
          back[q][j] = i;
        }
      }
    }
  }
  const cuts: number[] = [];
  const cutPx: number[] = [];
  const pxAt = [-1, ...cands.map((d) => d.px), -1];
  let j = P - 1;
  if (dp[n][j] >= INF) {
    let acc = u0;
    cuts.push(u0);
    for (let q = 0; q < n; q += 1) {
      acc += ((u1 - u0) * exp[q]) / sumE;
      cuts.push(acc);
    }
  } else {
    const seq = [j];
    for (let q = n; q > 0; q -= 1) {
      j = back[q][j];
      seq.push(j);
    }
    seq.reverse();
    for (const s of seq) {
      cuts.push(pos[s]);
      cutPx.push(pxAt[s]);
    }
  }
  const total = dp[n][P - 1] < INF ? dp[n][P - 1] / n : 9;
  debug?.({ k, cx0, cy0, CW, CH, mask: smooth, skel, cuts, cutPx, cands: cands.map((d) => d.u), candPx: cands.map((d) => d.px), slant, baseline, xh });
  const fit = Math.exp(-total / 2.5);

  // Assign skeleton pixels to letters: the path is cut at the chosen points, then each connected
  // piece goes whole to the letter most of it lies in; a piece that spreads evenly is split by column.
  const seg = (u: number) => {
    let q = 0;
    while (q < n - 1 && u >= cuts[q + 1]) q += 1;
    return q;
  };
  const uOf = new Float64Array(skel.length);
  const owner = new Int16Array(skel.length).fill(-1);
  skIdx.forEach((i, t) => {
    uOf[i] = us[t];
    owner[i] = seg(us[t]);
  });
  const removed = new Uint8Array(skel.length);
  for (const px of cutPx) {
    if (px < 0) continue;
    const x = px % CW;
    const y = (px - x) / CW;
    for (let dy = -1; dy <= 1; dy += 1)
      for (let dx = -1; dx <= 1; dx += 1) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < CW && yy < CH) removed[yy * CW + xx] = 1;
      }
  }
  const isCut = (i: number) => removed[i] === 1;
  const seen = new Uint8Array(skel.length);
  const small = xh * 1.2 * k;
  for (const i of skIdx) {
    if (seen[i] || isCut(i)) continue;
    const piece: number[] = [];
    const st = [i];
    seen[i] = 1;
    while (st.length) {
      const p = st.pop()!;
      piece.push(p);
      const x = p % CW;
      const y = (p - x) / CW;
      for (const [dx, dy] of N8) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= CW || yy >= CH) continue;
        const q = yy * CW + xx;
        if (skel[q] && !seen[q] && !isCut(q)) {
          seen[q] = 1;
          st.push(q);
        }
      }
    }
    const votes = new Map<number, number>();
    for (const p of piece) votes.set(owner[p], (votes.get(owner[p]) ?? 0) + 1);
    let bestK = owner[i];
    let bestV = 0;
    for (const [q, v] of votes)
      if (v > bestV) {
        bestV = v;
        bestK = q;
      }
    // A free piece (a dot, a cross) goes to the dotted letter or t beside it.
    if (piece.length < small) {
      const near = [bestK, bestK - 1, bestK + 1].filter((q) => q >= 0 && q < n && (DOTTED.has(text[q]) || text[q] === 't'));
      if (near.length) bestK = near[0];
    }
    if (bestV >= piece.length * 0.5 || piece.length < small) for (const p of piece) owner[p] = bestK;
  }

  const letters: CutResult['letters'] = [];
  for (let q = 0; q < n; q += 1) {
    const set = new Set<number>();
    for (const i of skIdx) if (owner[i] === q) set.add(i);
    if (set.size < 3) continue;
    const local = skeletonPaths(set, CW, Math.max(3, Math.round(penPx * k * 1.2)));
    // A piece wholly where this letter cannot reach is ink from a neighbour (a descender of the line above,
    // the loop of the word before): far above a small letter, very far above any small-case letter, or under
    // the line for a letter that has no descender.
    const t = text[q];
    const lower = /\p{Ll}/u.test(t);
    const ownInk = (s: Stroke) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (const [x, y] of s) {
        const z = Z(x, y);
        lo = Math.min(lo, z);
        hi = Math.max(hi, z);
      }
      if (lower && lo > 2.3) return false;
      if (SMALL.has(t) && lo > 1.4) return false;
      if (lower && !DESCENDERS.has(t) && hi < -0.5) return false;
      return true;
    };
    let inPhoto = local.map((s) => s.map(([x, y]) => [toX(x), toY(y)])).filter(ownInk);
    // At the edge of a word, a short low mark wholly outside the letter belongs to the next word over (a comma
    // before it, the end of a flourish). Dots and bars sit higher and are kept.
    if (q === 0 || q === n - 1) {
      const spanU = (st: Stroke) => st.reduce((m, [x, y]) => [Math.min(m[0], U(x, y)), Math.max(m[1], U(x, y))], [Infinity, -Infinity]);
      inPhoto = inPhoto.filter((st, i) => {
        if (inPhoto.length === 1 || strokeLen(st) > 0.8 * xh || st.some(([x, y]) => Z(x, y) > 1.1)) return true;
        const [a, b] = spanU(st);
        const others = inPhoto.filter((_, j) => j !== i).map(spanU);
        const lo = Math.min(...others.map((o) => o[0]));
        const hi = Math.max(...others.map((o) => o[1]));
        return !((q === 0 && b < lo + 0.05 * xh) || (q === n - 1 && a > hi - 0.05 * xh));
      });
    }
    if (inPhoto.length === 0) continue;
    const kept = (s: Stroke) => s.length >= 2 && strokeLen(s) > penPx * 0.5;
    const strokes = trimTails(inPhoto, (x, y) => Z(x, y), (x, y) => U(x, y), xh).filter(kept);
    if (strokes.length === 0) continue;
    const whole = dropScraps(inPhoto, (x, y) => Z(x, y), (x, y) => U(x, y), xh).filter(kept);
    let lx0 = Infinity, ly0 = Infinity, lx1 = -Infinity, ly1 = -Infinity;
    for (const s of strokes)
      for (const [x, y] of s) {
        lx0 = Math.min(lx0, x);
        ly0 = Math.min(ly0, y);
        lx1 = Math.max(lx1, x);
        ly1 = Math.max(ly1, y);
      }
    const midX = (lx0 + lx1) / 2;
    const local1 = widthCost(q, cuts[q], cuts[q + 1]) + zoneCost(q, cuts[q], cuts[q + 1]);
    letters.push({
      ch: text[q],
      index: q,
      strokes,
      whole: whole.length ? whole : strokes,
      guides: { baselineY: base(midX), xHeightPx: xh },
      box: [lx0, ly0, lx1, ly1],
      score: Math.exp(-local1 / 2) * (0.5 + 0.5 * fit),
    });
  }
  return { box, fit, scale, letters };
}

/**
 * The lean of a hand's downstrokes, in radians from vertical (positive leans right): the weighted
 * median direction of the steep edges of the ink.
 */
export function strokeLean(m: Uint8Array, w: number, h: number): number {
  const angles: [number, number][] = [];
  for (let y = 1; y < h - 1; y += 1)
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const gx = m[i - w + 1] + 2 * m[i + 1] + m[i + w + 1] - m[i - w - 1] - 2 * m[i - 1] - m[i + w - 1];
      const gy = m[i + w - 1] + 2 * m[i + w] + m[i + w + 1] - m[i - w - 1] - 2 * m[i - w] - m[i - w + 1];
      const mag = Math.hypot(gx, gy);
      if (mag < 2) continue;
      // Edge direction, pointed upwards.
      let dx = -gy;
      let dy = gx;
      if (dy > 0) {
        dx = -dx;
        dy = -dy;
      }
      const phi = Math.atan2(dx, -dy);
      if (Math.abs(phi) < (50 * Math.PI) / 180) angles.push([phi, mag]);
    }
  if (angles.length < 10) return 0;
  angles.sort((a, b) => a[0] - b[0]);
  const total = angles.reduce((s, a) => s + a[1], 0);
  let acc = 0;
  for (const [phi, wt] of angles) {
    acc += wt;
    if (acc >= total / 2) return Math.max(-0.2, Math.min(0.75, phi));
  }
  return 0;
}

/** O(1) range max or min after an O(n log n) table. */
function rangeQuery(a: Float64Array, f: (x: number, y: number) => number): (i: number, j: number) => number {
  const levels: Float64Array[] = [a];
  for (let k = 1; 1 << k <= a.length; k += 1) {
    const prev = levels[k - 1];
    const half = 1 << (k - 1);
    const cur = new Float64Array(a.length - (1 << k) + 1);
    for (let i = 0; i < cur.length; i += 1) cur[i] = f(prev[i], prev[i + half]);
    levels.push(cur);
  }
  return (i, j) => {
    const k = Math.floor(Math.log2(j - i + 1));
    return f(levels[k][i], levels[k][j - (1 << k) + 1]);
  };
}

/** Fills enclosed specks of paper smaller than maxArea (light spots inside a stroke). */
function fillSmallHoles(m: Uint8Array, w: number, h: number, maxArea: number): void {
  const seen = new Uint8Array(m.length);
  const st: number[] = [];
  for (let i = 0; i < m.length; i += 1) {
    if (m[i] || seen[i]) continue;
    const piece: number[] = [];
    let border = false;
    st.push(i);
    seen[i] = 1;
    while (st.length) {
      const p = st.pop()!;
      piece.push(p);
      const x = p % w;
      const y = (p - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const q = yy * w + xx;
        if (!m[q] && !seen[q]) {
          seen[q] = 1;
          st.push(q);
        }
      }
    }
    if (!border && piece.length <= maxArea) for (const p of piece) m[p] = 1;
  }
}

/** 3x3 majority vote: smooths the stair steps of an enlarged mask. */
function majority(m: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(m.length);
  for (let y = 1; y < h - 1; y += 1)
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const s = m[i - w - 1] + m[i - w] + m[i - w + 1] + m[i - 1] + m[i] + m[i + 1] + m[i + w - 1] + m[i + w] + m[i + w + 1];
      out[i] = s >= 5 ? 1 : 0;
    }
  return out;
}

/**
 * Shortens the flat lead-in a letter cut from the middle of a word carries from the join before it, so
 * the letter starts with a short stroke, as at the start of a word. Only the low, rightward run at the
 * start of the leftmost stroke is shortened, to a third of an x-height; the rest of the ink is untouched.
 */
function trimTails(all: Stroke[], Z: (x: number, y: number) => number, U: (x: number, y: number) => number, xh: number): Stroke[] {
  if (all.length === 0) return all;
  const strokes = dropScraps(all, Z, U, xh);
  let first = 0;
  strokes.forEach((s, i) => {
    if (U(s[0][0], s[0][1]) < U(strokes[first][0][0], strokes[first][0][1])) first = i;
  });
  const s = strokes[first];
  if (Z(s[0][0], s[0][1]) > 0.3) return strokes;
  // The low run that moves right from the start.
  let run = 0;
  let end = 0;
  for (let i = 1; i < s.length; i += 1) {
    const [x, y] = s[i];
    if (Z(x, y) > 0.3 || U(x, y) < U(s[i - 1][0], s[i - 1][1]) - 0.05 * xh) break;
    run += Math.hypot(x - s[i - 1][0], y - s[i - 1][1]);
    end = i;
  }
  const keep = 0.33 * xh;
  if (run < keep + 0.3 * xh) return strokes;
  // Walk back from the end of the run until `keep` is left, and start the stroke there.
  let left = keep;
  let i = end;
  while (i > 0) {
    const d = Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
    if (d >= left) {
      const f = left / d;
      const p = [s[i][0] + (s[i - 1][0] - s[i][0]) * f, s[i][1] + (s[i - 1][1] - s[i][1]) * f];
      const out = strokes.slice();
      out[first] = [p, ...s.slice(i)];
      return out;
    }
    left -= d;
    i -= 1;
  }
  return strokes;
}

/** Drops a short low scrap left or right of the letter: a piece of the join that the cut left behind. */
function dropScraps(all: Stroke[], Z: (x: number, y: number) => number, U: (x: number, y: number) => number, xh: number): Stroke[] {
  const low = (st: Stroke) => st.every(([x, y]) => Z(x, y) < 0.35) && strokeLen(st) < 0.7 * xh;
  const span = (st: Stroke) => st.reduce((m, [x, y]) => [Math.min(m[0], U(x, y)), Math.max(m[1], U(x, y))], [Infinity, -Infinity]);
  const kept = all.filter((st, i) => {
    if (all.length === 1 || !low(st)) return true;
    const [a, b] = span(st);
    const others = all.filter((_, j) => j !== i).map(span);
    const lo = Math.min(...others.map((o) => o[0]));
    const hi = Math.max(...others.map((o) => o[1]));
    return !(b < lo + 0.1 * xh || a > hi - 0.1 * xh);
  });
  return kept.length ? kept : all;
}

function strokeLen(s: Stroke): number {
  let t = 0;
  for (let i = 1; i < s.length; i += 1) t += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
  return t;
}

/**
 * Compares each letter with the other copies of the same character in the photo and lowers the
 * score of the odd ones out: a cut that went wrong rarely looks like the writer's other a's.
 */
function rankByLikeness(letters: LiftedLetter[], xh: number): void {
  const G = 16;
  const pic = (l: LiftedLetter) => {
    const g = new Float32Array(G * G);
    const cx = (l.box[0] + l.box[2]) / 2;
    const base = l.guides.baselineY;
    for (const s of l.strokes)
      for (let i = 1; i < s.length; i += 1) {
        const steps = Math.ceil(Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]));
        for (let t = 0; t <= steps; t += 1) {
          const x = s[i - 1][0] + ((s[i][0] - s[i - 1][0]) * t) / Math.max(1, steps);
          const y = s[i - 1][1] + ((s[i][1] - s[i - 1][1]) * t) / Math.max(1, steps);
          const gx = Math.floor(((x - cx) / xh / 3.2 + 0.5) * G);
          const gy = Math.floor(((y - base) / xh / 3.2 + 0.62) * G);
          if (gx >= 0 && gy >= 0 && gx < G && gy < G) g[gy * G + gx] = 1;
        }
      }
    // Blur once.
    const b = new Float32Array(G * G);
    for (let y = 0; y < G; y += 1)
      for (let x = 0; x < G; x += 1) {
        let s = 0;
        for (let dy = -1; dy <= 1; dy += 1)
          for (let dx = -1; dx <= 1; dx += 1) {
            const xx = x + dx;
            const yy = y + dy;
            if (xx >= 0 && yy >= 0 && xx < G && yy < G) s += g[yy * G + xx];
          }
        b[y * G + x] = s / 9;
      }
    return b;
  };
  const byCh = new Map<string, LiftedLetter[]>();
  for (const l of letters) byCh.set(l.ch, [...(byCh.get(l.ch) ?? []), l]);
  for (const list of byCh.values()) {
    if (list.length < 3) continue;
    const pics = list.map(pic);
    const dist = list.map((_, i) =>
      list.reduce((s, __, j) => {
        let d = 0;
        for (let k = 0; k < G * G; k += 1) d += (pics[i][k] - pics[j][k]) ** 2;
        return s + Math.sqrt(d);
      }, 0) / (list.length - 1),
    );
    const sorted = dist.slice().sort((a, b) => a - b);
    const med = sorted[sorted.length >> 1] || 1;
    list.forEach((l, i) => {
      l.score *= Math.min(1, Math.exp(-(dist[i] / med - 1) * 1.2));
    });
  }
}
