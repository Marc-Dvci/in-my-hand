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
  /** Pen paths in photo pixels, in writing order: [x, y, width of the ink there]. */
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
  /** The colour of the ink, as #rrggbb. */
  ink: string;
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
  let live: number[] = [];
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) if (m[y * w + x]) live.push(y * w + x);
  let changed = true;
  while (changed) {
    changed = false;
    for (let pass = 0; pass < 2; pass += 1) {
      del.length = 0;
      for (const i of live) {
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
      if (del.length) {
        changed = true;
        live = live.filter((i) => m[i]);
      }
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
 * `k` is the enlargement the skeleton was made at; `widthAt` gives the width of the ink at a pixel, kept with each point.
 */
export function skeletonPaths(pixels: Set<number>, w: number, spur: number, k = 1.5, widthAt?: (i: number) => number): Stroke[] {
  return skeletonPixels(pixels, w, spur)
    .map((pts) => {
      const s = pts.map((i) => (widthAt ? [i % w, Math.floor(i / w), widthAt(i)] : [i % w, Math.floor(i / w)]));
      return simplify(smoothPoints(s, Math.max(1, Math.round(1.35 * k))), 0.3 * k);
    })
    .filter((s) => s.length >= 2);
}

/** The pen paths of a skeleton as chains of its pixels (see `skeletonPaths`). */
function skeletonPixels(pixels: Set<number>, w: number, spur: number): number[][] {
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
  const chains: number[][] = [];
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
    if (pts.length >= 2) chains.push(pts);
  }
  return chains;
}

/** Averages each point with its neighbours along the path; the ink's width, when kept, over twice as many. */
function smoothPoints(s: Stroke, r: number): Stroke {
  const widthAt = (i: number) => {
    let v = 0;
    let c = 0;
    for (let k = Math.max(0, i - 2 * r); k <= Math.min(s.length - 1, i + 2 * r); k += 1) {
      v += s[k][2];
      c += 1;
    }
    return v / c;
  };
  const tail = (i: number) => (s[i].length > 2 ? [widthAt(i)] : []);
  if (s.length < 5) return s.map((p, i) => [p[0], p[1], ...tail(i)]);
  return s.map((p, i) => {
    // Near an end the window shrinks, so the end stays where the pen stopped.
    const reach = Math.min(r, i, s.length - 1 - i);
    let x = 0;
    let y = 0;
    let c = 0;
    for (let k = i - reach; k <= i + reach; k += 1) {
      x += s[k][0];
      y += s[k][1];
      c += 1;
    }
    void p;
    return [x / c, y / c, ...tail(i)];
  });
}

/** Ramer-Douglas-Peucker, keeping a point too where the width of the ink changes. */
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
    const wide = s[a].length > 2;
    for (let i = a + 1; i < b; i += 1) {
      let d = Math.abs((bx - ax) * (ay - s[i][1]) - (ax - s[i][0]) * (by - ay)) / len;
      if (wide) {
        const t = Math.min(1, Math.hypot(s[i][0] - ax, s[i][1] - ay) / len);
        d = Math.max(d, 0.6 * Math.abs(s[i][2] - s[a][2] - (s[b][2] - s[a][2]) * t));
      }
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
/** How far each letter reaches, worked out once. */
const REACH = new Map<string, { tall: boolean; small: boolean; dotted: boolean; deep: boolean; low: boolean }>();

function expectedWidth(ch: string, learned?: Map<string, number>): number {
  const l = learned?.get(ch);
  if (l) return l;
  if (WIDTH[ch] !== undefined) return WIDTH[ch];
  if (ch === 'M' || ch === 'W') return 2.7;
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

  const bands = lineBands(mask, w, h, countLines(mask, w, h, Math.max(1, lines.length)));
  const intoLines = (cs: Component[]) => {
    const out: Component[][] = bands.map(() => []);
    for (const c of cs) {
      let best = -1;
      let bestD = Infinity;
      bands.forEach((b, k) => {
        const d = c.my < b.y0 ? b.y0 - c.my : c.my > b.y1 ? c.my - b.y1 : 0;
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      });
      if (best >= 0 && bestD < (bands[best].y1 - bands[best].y0) * 0.8) out[best].push(c);
    }
    return out;
  };
  let byLine = intoLines(comps);
  // A dot of an i stands high over its own line, often nearer the line above: small pieces that touch no letters and
  // hang where dots are go to the line under them.
  const dotsDown = (ls: LineMeasure[], xh: number) => {
    const at = (k: number, c: Component) => (ls[k].baseline[0] + (ls[k].baseline[1] * (c.x0 + c.x1)) / 2 - (c.y0 + c.y1) / 2) / xh;
    byLine.forEach((cs, k) => {
      if (k + 1 >= byLine.length || !ls[k].xHeight || !ls[k + 1].xHeight) return;
      byLine[k] = cs.filter((c) => {
        if (c.x1 - c.x0 > 1.1 * xh || c.y1 - c.y0 > 1.1 * xh || at(k, c) > -0.3) return true;
        const z = at(k + 1, c);
        if (z < 1.2 || z > 3.7) return true;
        byLine[k + 1].push(c);
        return false;
      });
    });
  };

  // Pen width from the depth along the middle of the strokes.
  const depths: number[] = [];
  for (let i = 0; i < mask.length; i += 7) if (mask[i] && depth[i] >= 1) depths.push(depth[i]);
  depths.sort((a, b) => a - b);
  const penPx = Math.max(1.5, 2 * (depths[Math.floor(depths.length * 0.75)] ?? 1));

  const result: LiftResult = { letters: [], lines: [], penPx, xHeight: 0, ink: inkColour(img, mask, depth, map) };
  const medianXh = (ls: LineMeasure[]) => {
    const xhs = ls.map((l) => l.xHeight).filter((v) => v > 0).sort((a, b) => a - b);
    return xhs[xhs.length >> 1] || 20;
  };
  // First measured on the pieces that hold one line, where there are enough of them.
  const pitch = (bands[bands.length - 1].y1 - bands[0].y0) / bands.length;
  let lineData = byLine.map((cs) => {
    const single = cs.filter((c) => c.y1 - c.y0 < 1.4 * pitch);
    const area = (list: Component[]) => list.reduce((t, c) => t + c.area, 0);
    return measureLine(area(single) > 0.3 * area(cs) ? single : cs, w, mask);
  });
  // A loop of a y or g often runs into an l or t of the line below: one piece of ink, two lines. Such a
  // piece is shared out, each pixel to the line whose letters it reaches first along the ink.
  const rough = medianXh(lineData);
  const shared = splitByLine(comps, lineData, rough, penPx, w);
  if (shared.length !== comps.length) {
    byLine = intoLines(shared);
    lineData = byLine.map((cs) => measureLine(cs, w, mask));
  }
  dotsDown(lineData, medianXh(lineData));
  const xhAll = medianXh(lineData);
  const slant = Math.tan(strokeLean(mask, w, h, Math.max(1, Math.floor(h / 600))));
  result.xHeight = xhAll;

  // Each line of text goes with a line of ink. A reader can miss a line, or read one twice: when the counts differ,
  // the text that fits the ink decides.
  const inkLines = byLine.map((cs, k) => {
    const L = lineData[k];
    const xh = Math.min(xhAll * 1.25, Math.max(xhAll * 0.8, L.xHeight || xhAll));
    return { L, xh, ink: lineInk(cs, xh, w, L.baseline, slant, penPx) };
  });
  const wordsOf = lines.map((t) => t.split(/\s+/).filter(Boolean));
  const inkFor =
    lines.length === inkLines.length ? lines.map((_, i) => i) : matchLines(lines.length, inkLines.length, (i, k) => alignWords(inkLines[k].ink, wordsOf[i], inkLines[k].xh, w, penPx)?.cost ?? 9);
  // The words of each line, found with typical letter widths, then again with this hand's own median widths.
  const none = { L: { box: [0, 0, 0, 0], baseline: [0, 0], xHeight: 0 } as LineMeasure, xh: xhAll, ink: { comps: [], us: [], zs: [] } as LineInk };
  const lineOf = lines.map((t, i) => ({ text: t.trim(), words: wordsOf[i], ...(inkLines[inkFor[i]] ?? none) }));
  const widths = new Map<string, number[]>();
  for (const { words, xh, ink } of lineOf)
    for (const [ch, v] of alignWords(ink, words, xh, w, penPx)?.widths ?? []) widths.set(ch, [...(widths.get(ch) ?? []), v]);
  const learned = new Map<string, number>();
  for (const [ch, list] of widths) {
    if (list.length < 2) continue;
    list.sort((a, b) => a - b);
    learned.set(ch, 0.5 * list[list.length >> 1] + 0.5 * expectedWidth(ch));
  }

  // Each word is cut into its letters, the shapes this hand gives each letter are learned from all the cuts, and the
  // words are cut again with them: an a must look like the writer's other a's.
  const found = lineOf.flatMap(({ L, xh, words, ink }, li) => {
    const inks = alignWords(ink, words, xh, w, penPx, learned)?.inks ?? [];
    return words.flatMap((word, wi) => {
      const own = inks[wi];
      if (!own) return [];
      const open = (shift: number) => openWord(own, map, w, h, L.baseline, xh, penPx, shift);
      return [{ li, wi, word, text: chars(word), open, ready: open(0) }];
    });
  });
  let shapes: Shapes | undefined;
  for (let round = 0; round < 2; round += 1)
    shapes = learnShapes(found.flatMap(({ ready, text }) => (ready ? placeCuts(ready, text, learned, shapes).pictures.map((pic, q): [string, Float32Array] => [text[q], pic]) : [])));
  result.lines = lineOf.map(({ text, L, xh }) => ({ text, box: L.box, baseline: L.baseline, xHeight: xh, words: [] }));
  for (const { li, wi, word, text, open, ready } of found) {
    const cutOn = (o: OpenWord | null) => {
      if (!o) return null;
      const cuts = placeCuts(o, text, learned, shapes);
      debug?.({ k: o.k, cx0: o.cx0, cy0: o.cy0, CW: o.CW, CH: o.CH, mask: o.mask, skel: o.skel, cuts: cuts.cuts, cutPx: cuts.cutPx, cands: o.cands.map((d) => d.u), candPx: o.cands.map((d) => d.px), slant: o.slant, baseline: o.baseline, xh: o.xh, line: li + 1, word });
      return { ...cuts, letters: cutLetters(o, text, cuts) };
    };
    // The cut depends a little on where the enlargement grid falls: a word that fits poorly or loses a letter is cut
    // again on a shifted grid, and the better cut is kept.
    let cut = cutOn(ready);
    if (!cut || cut.fit < 0.6 || cut.letters.length < text.length) {
      const again = cutOn(open(1));
      if (again && (!cut || again.letters.length > cut.letters.length || (again.letters.length === cut.letters.length && again.fit > cut.fit))) cut = again;
    }
    if (!cut) continue;
    result.lines[li].words.push({ text: word, index: wi, box: ready?.box ?? [0, 0, 0, 0], fit: cut.fit, size: cut.scale });
    for (const letter of cut.letters) result.letters.push({ ...letter, line: li + 1, wordIndex: wi, word });
  }
  // Each word's width against the hand's usual width for its letters.
  const scales = result.lines.flatMap((l) => l.words.filter((x) => x.fit > 0.5 && x.size > 0).map((x) => x.size)).sort((a, b) => a - b);
  const usual = scales[scales.length >> 1] || 1;
  for (const l of result.lines) for (const x of l.words) x.size = Math.round((x.size / usual) * 100) / 100;
  rankByLikeness(result.letters, xhAll);
  return result;
}

/** The ink's colour where the pen left enough of it: each channel's lower fifth over the middle of the strokes. */
function inkColour(img: RGBAImage, mask: Uint8Array, depth: Float32Array, map: InkMap): string {
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let count = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i] || depth[i] < 2 || map.dark[i] < map.strong * 1.3) continue;
    for (let c = 0; c < 3; c += 1) hist[c][img.data[i * 4 + c]] += 1;
    count += 1;
  }
  if (count === 0) return '#000000';
  const mid = hist.map((h) => {
    let acc = 0;
    for (let v = 0; v < 256; v += 1) if ((acc += h[v]) >= count / 5) return v;
    return 0;
  });
  return `#${mid.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

interface Band {
  y0: number;
  y1: number;
}

/** Ink in each row of the photo. */
function inkRows(mask: Uint8Array, w: number, h: number): Float64Array {
  const rows = new Float64Array(h);
  for (let y = 0; y < h; y += 1) {
    let s = 0;
    for (let x = 0; x < w; x += 1) s += mask[y * w + x];
    rows[y] = s;
  }
  return rows;
}

/**
 * The number of lines written in the photo, near the number read. Lines follow each other at an even pitch: it is the
 * shift at which the ink's profile best matches itself. The lines are the peaks of the profile about that far apart.
 */
function countLines(mask: Uint8Array, w: number, h: number, read: number): number {
  if (read < 4) return read;
  const rows = inkRows(mask, w, h);
  let top = 0;
  let bottom = h - 1;
  while (top < h && rows[top] === 0) top += 1;
  while (bottom > top && rows[bottom] === 0) bottom -= 1;
  const span = bottom - top;
  const mean = rows.reduce((a, b) => a + b, 0) / Math.max(1, span);
  let pitch = 0;
  let best = 0;
  for (let lag = Math.max(4, Math.floor(span / (read * 1.3 + 1))); lag <= span / Math.max(1, read * 0.75 - 1); lag += 1) {
    let s = 0;
    for (let y = top; y + lag <= bottom; y += 1) s += (rows[y] - mean) * (rows[y + lag] - mean);
    s /= span - lag + 1;
    if (s > best) {
      best = s;
      pitch = lag;
    }
  }
  if (!pitch) return read;
  const r = Math.max(2, Math.round(pitch / 4));
  const sm = rows.map((_, y) => {
    let s = 0;
    for (let d = -r; d <= r; d += 1) s += rows[Math.min(h - 1, Math.max(0, y + d))];
    return s;
  });
  const peaks: number[] = [];
  const order = Array.from(sm.keys()).filter((y) => y > 0 && y < h - 1 && sm[y] > 0 && sm[y] >= sm[y - 1] && sm[y] >= sm[y + 1]).sort((a, b) => sm[b] - sm[a]);
  for (const y of order) if (peaks.every((p) => Math.abs(p - y) > pitch * 0.6)) peaks.push(y);
  // A short last line has less ink than the others; a fold or a smudge has far less.
  const usual = peaks.map((y) => sm[y]).sort((a, b) => a - b)[peaks.length >> 1];
  const count = peaks.filter((y) => sm[y] > usual * 0.16).length;
  return Math.abs(count - read) <= Math.max(2, read * 0.25) ? count : read;
}

/**
 * Which line of ink each line of text stands on, in order, or -1. `cost` says how badly a text fits a line of ink, per
 * letter; leaving out a line of text or of ink costs as much as a poor fit.
 */
function matchLines(texts: number, inks: number, cost: (text: number, ink: number) => number): number[] {
  const SKIP = 2.2;
  // A text stands as far down the ink as down the reading, give or take the lines that differ.
  const extra = inks - texts;
  const near = (i: number, k: number) => k - i >= Math.min(0, extra) - 1 && k - i <= Math.max(0, extra) + 1;
  const dp = Array.from({ length: texts + 1 }, (_, i) => new Float64Array(inks + 1).fill(i === 0 ? 0 : Infinity));
  const from = Array.from({ length: texts + 1 }, () => new Int8Array(inks + 1));
  for (let i = 0; i <= texts; i += 1)
    for (let k = 0; k <= inks; k += 1) {
      if (i === 0) {
        dp[i][k] = k * SKIP;
        from[i][k] = 2;
        continue;
      }
      dp[i][k] = dp[i - 1][k] + SKIP;
      from[i][k] = 1;
      if (k > 0 && dp[i][k - 1] + SKIP < dp[i][k]) {
        dp[i][k] = dp[i][k - 1] + SKIP;
        from[i][k] = 2;
      }
      if (k > 0 && near(i, k)) {
        const v = dp[i - 1][k - 1] + cost(i - 1, k - 1);
        if (v < dp[i][k]) {
          dp[i][k] = v;
          from[i][k] = 3;
        }
      }
    }
  const out = new Array<number>(texts).fill(-1);
  for (let i = texts, k = inks; i > 0; ) {
    if (from[i][k] === 3) {
      out[i - 1] = k - 1;
      i -= 1;
      k -= 1;
    } else if (from[i][k] === 2) k -= 1;
    else i -= 1;
  }
  return out;
}

/** n horizontal bands of writing, from the profile of the ink, cut at its faintest rows. */
function lineBands(mask: Uint8Array, w: number, h: number, n: number): Band[] {
  const rows = inkRows(mask, w, h);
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
  return peaks.map((_, k) => ({ y0: cuts[k], y1: cuts[k + 1] }));
}

interface LineMeasure {
  box: Box4;
  baseline: [number, number];
  xHeight: number;
}

/** Baseline (a straight line fitted through the word bottoms) and x-height of one line. */
function measureLine(cs: Component[], w: number, mask: Uint8Array): LineMeasure {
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

/**
 * Shares one piece of ink between labels (lines, or words). `seed` gives the label of the pixels that surely belong
 * to one, or -1. The pen's paths through the piece are followed: a path that holds one label takes it whole, so the
 * loop of a y keeps its tail where it crosses an l of the line below; a path that runs from one label into another
 * is cut at the crossing nearest the border between them. Where two paths cross, both keep the ink.
 */
function shareInk(
  c: Component,
  w: number,
  seed: (p: number) => number,
  /** How far a pixel is from the fair border between two labels. */
  skew: (p: number, a: number, b: number) => number,
): Map<number, Component> {
  const bw = c.x1 - c.x0 + 2;
  const bh = c.y1 - c.y0 + 2;
  const own = new Uint8Array(bw * bh);
  const toBox = (p: number) => (Math.floor(p / w) - c.y0 + 1) * bw + (p % w) - c.x0 + 1;
  const toPhoto = (b: number) => (Math.floor(b / bw) + c.y0 - 1) * w + (b % bw) + c.x0 - 1;
  for (const p of c.pixels) own[toBox(p)] = 1;
  const skel = thin(own, bw, bh);
  const depth = inkDepth(own, bw, bh);
  const set = new Set<number>();
  for (let b = 0; b < skel.length; b += 1) if (skel[b]) set.add(b);
  const uses = new Map<number, number>();
  const paths = skeletonPixels(set, bw, 3);
  for (const path of paths) for (const b of new Set(path)) uses.set(b, (uses.get(b) ?? 0) + 1);

  const label = new Int32Array(own.length).fill(-1);
  const inkOf = new Map<number, Set<number>>();
  const give = (b: number, k: number) => {
    label[b] = k;
    let mine = inkOf.get(k);
    if (!mine) inkOf.set(k, (mine = new Set()));
    const r = depth[b];
    const x = b % bw;
    const y = (b - x) / bw;
    for (let dy = -Math.floor(r); dy <= r; dy += 1)
      for (let dx = -Math.floor(r); dx <= r; dx += 1) {
        if (dx * dx + dy * dy > r * r + 0.5) continue;
        const q = (y + dy) * bw + x + dx;
        if (q >= 0 && q < own.length && own[q]) mine.add(q);
      }
  };
  for (const path of paths) {
    const at = path.map((b) => seed(toPhoto(b)));
    let last = -1;
    const of = new Int32Array(path.length).fill(-1);
    for (let i = 0; i < path.length; i += 1) {
      if (at[i] < 0) continue;
      if (last < 0) of.fill(at[i], 0, i + 1);
      else if (at[i] === at[last]) of.fill(at[i], last, i + 1);
      else {
        // From one label to another: cut at the crossing nearest the border between them.
        let cut = Math.round((last + i) / 2);
        let best = Infinity;
        for (let q = last + 1; q < i; q += 1) {
          if ((uses.get(path[q]) ?? 0) < 2) continue;
          const off = skew(toPhoto(path[q]), at[last], at[i]);
          if (off < best) {
            best = off;
            cut = q;
          }
        }
        of.fill(at[last], last, cut);
        of.fill(at[i], cut, i + 1);
      }
      last = i;
    }
    if (last >= 0) of.fill(at[last], last);
    of.forEach((k, i) => {
      if (k >= 0) give(path[i], k);
    });
  }
  // Ink no labelled path covers goes to the label it reaches first.
  const near = new Int32Array(own.length).fill(-1);
  let front: number[] = [];
  for (const [k, mine] of inkOf)
    for (const b of mine)
      if (near[b] < 0) {
        near[b] = k;
        front.push(b);
      }
  while (front.length) {
    const next: number[] = [];
    for (const b of front)
      for (const [dx, dy] of N8) {
        const q = b + dy * bw + dx;
        if (q < 0 || q >= own.length || !own[q] || near[q] >= 0) continue;
        near[q] = near[b];
        inkOf.get(near[b])!.add(q);
        next.push(q);
      }
    front = next;
  }
  const out = new Map<number, Component>();
  for (const [k, mine] of inkOf) {
    const pixels = [...mine].map(toPhoto);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pixels) {
      const x = p % w;
      const y = (p - x) / w;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    const ys = pixels.map((p) => Math.floor(p / w)).sort((a, b) => a - b);
    out.set(k, { id: c.id, area: pixels.length, x0, y0, x1: x1 + 1, y1: y1 + 1, my: ys[ys.length >> 1], pixels });
  }
  return out;
}

/** Cuts pieces of ink that hold letters of more than one line where the lines touch. */
function splitByLine(comps: Component[], lines: LineMeasure[], xh: number, penPx: number, w: number): Component[] {
  const inCore = (p: number) => {
    const x = p % w;
    const y = (p - x) / w;
    for (let k = 0; k < lines.length; k += 1) {
      if (!lines[k].xHeight) continue;
      const z = (lines[k].baseline[0] + lines[k].baseline[1] * x - y) / xh;
      if (z >= 0.05 && z <= 0.95) return k;
    }
    return -1;
  };
  const out: Component[] = [];
  for (const c of comps) {
    if (c.y1 - c.y0 < 2.4 * xh) {
      out.push(c);
      continue;
    }
    const count = new Map<number, number>();
    for (const p of c.pixels) {
      const k = inCore(p);
      if (k >= 0) count.set(k, (count.get(k) ?? 0) + 1);
    }
    const held = new Set([...count].filter(([, n]) => n >= 0.7 * penPx * xh).map(([k]) => k));
    if (held.size < 2) {
      out.push(c);
      continue;
    }
    const height = (p: number, k: number) => lines[k].baseline[0] + lines[k].baseline[1] * (p % w) - Math.floor(p / w);
    const parts = shareInk(
      c,
      w,
      (p) => {
        const k = inCore(p);
        return held.has(k) ? k : -1;
      },
      // A tail hangs about as far under its baseline as a tall letter of the next line stands over its own.
      (p, a, b) => Math.abs(height(p, a) + height(p, b)),
    );
    out.push(...parts.values());
  }
  return out;
}

interface LineInk {
  comps: Component[];
  /** For each piece, each pixel's place along the line with the slant of the hand removed, in pixels. */
  us: Float32Array[];
  /** And its height above the baseline, in x-heights. */
  zs: Float32Array[];
}

/**
 * A line's ink, straightened. Left out: specks far from the writing (a stain in the margin, the page's edge), and ink
 * that hangs wholly below the line or above its tallest letters (the top of a line that is not in the reading).
 */
function lineInk(all: Component[], xh: number, w: number, baseline: [number, number], slant: number, penPx: number): LineInk {
  const solid = all.filter((c) => c.area > 0.8 * penPx * xh);
  const reach = 1.6 * xh;
  const height = (c: Component, y: number) => (baseline[0] + (baseline[1] * (c.x0 + c.x1)) / 2 - y) / xh;
  const comps = all.filter(
    (c) =>
      height(c, c.y0) > -0.6 &&
      height(c, c.y1) < 3.7 &&
      (c.area > 0.8 * penPx * xh || solid.length === 0 || solid.some((o) => c.x0 < o.x1 + reach && c.x1 > o.x0 - reach)),
  );
  const us: Float32Array[] = [];
  const zs: Float32Array[] = [];
  for (const c of comps) {
    const u = new Float32Array(c.pixels.length);
    const z = new Float32Array(c.pixels.length);
    c.pixels.forEach((p, i) => {
      const x = p % w;
      const up = baseline[0] + baseline[1] * x - (p - x) / w;
      u[i] = x - up * slant;
      z[i] = up / xh;
    });
    us.push(u);
    zs.push(z);
  }
  return { comps, us, zs };
}

/**
 * Finds the words of a line by fitting the line's whole text to its ink, letter by letter: an l must reach up, a y
 * must reach down, an m is wide, and words stand apart. Returns the ink of each word, the width each letter got and
 * the cost of the fit per letter, or null when no fit is found.
 */
function alignWords(
  { comps: cs, us, zs }: LineInk,
  words: string[],
  xh: number,
  w: number,
  penPx: number,
  learned?: Map<string, number>,
): { inks: WordInk[]; widths: [string, number][]; cost: number } | null {
  if (cs.length === 0 || words.length === 0) return null;
  let u0 = Infinity;
  let u1 = -Infinity;
  us.forEach((U, c) => {
    for (let i = 0; i < U.length; i += 1) {
      if (zs[c][i] < -0.1 || zs[c][i] > 1.1) continue;
      if (U[i] < u0) u0 = U[i];
      if (U[i] > u1) u1 = U[i];
    }
  });
  if (!(u1 > u0)) return null;
  u0 = Math.floor(u0);
  const ncol = Math.ceil(u1) - u0 + 1;
  const top = new Float64Array(ncol).fill(-Infinity);
  const bot = new Float64Array(ncol).fill(Infinity);
  const core = new Int32Array(ncol);
  const lo = new Float64Array(ncol).fill(Infinity);
  const hi = new Float64Array(ncol).fill(-Infinity);
  us.forEach((U, c) => {
    for (let i = 0; i < U.length; i += 1) {
      const k = Math.floor(U[i]) - u0;
      const z = zs[c][i];
      if (k < 0 || k >= ncol) continue;
      if (z > top[k]) top[k] = z;
      if (z < bot[k]) bot[k] = z;
      if (z < -0.05 || z > 1.05) continue;
      core[k] += 1;
      if (z < lo[k]) lo[k] = z;
      if (z > hi[k]) hi[k] = z;
    }
  });
  // Where a letter may end: a gap (its two sides), or a column the pen crosses once, on a joining stroke.
  interface Spot {
    left: number;
    right: number;
    gap: number;
    cost: number;
    z: number;
  }
  const spots: Spot[] = [{ left: 0, right: 0, gap: 0, cost: 0, z: NaN }];
  const step = Math.max(2, Math.round(0.12 * xh));
  let thin: Spot | null = null;
  const flush = () => {
    if (thin) spots.push(thin);
    thin = null;
  };
  for (let k = 1; k < ncol - 1; k += 1) {
    if (core[k] === 0) {
      flush();
      let e = k;
      while (e + 1 < ncol && core[e + 1] === 0) e += 1;
      spots.push({ left: k, right: e + 1, gap: e + 1 - k, cost: 0, z: NaN });
      k = e;
      continue;
    }
    if ((hi[k] - lo[k]) * xh > 2.2 * penPx) continue;
    const z = (hi[k] + lo[k]) / 2;
    const cost = z < 0.5 ? 0.2 + 0.4 * Math.max(0, z) : 0.4 + 0.8 * (z - 0.5);
    if (thin && k - thin.left >= step) flush();
    if (!thin || cost < thin.cost) thin = { left: thin ? thin.left : k, right: k, gap: 0, cost, z };
  }
  flush();
  for (const s of spots) if (s.gap === 0) s.left = s.right;
  spots.push({ left: ncol - 1, right: ncol - 1, gap: 0, cost: 0, z: NaN });

  const letters = words.flatMap((word) => chars(word).map((ch, i, all) => ({ ch, last: i === all.length - 1 })));
  const n = letters.length;
  const P = spots.length;
  const exp = letters.map((l) => expectedWidth(l.ch, learned));
  let inked = 0;
  for (let k = 0; k < ncol; k += 1) if (core[k]) inked += 1;
  const scale = inked / xh / exp.reduce((a, b) => a + b, 0);
  const topQ = rangeQuery(top, Math.max);
  const botQ = rangeQuery(bot, Math.min);
  const INF = 1e18;
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(P).fill(INF));
  const back = Array.from({ length: n + 1 }, () => new Int32Array(P).fill(-1));
  dp[0][0] = 0;
  const right = Int32Array.from(spots, (s) => s.right);
  const maxSpan = Math.max(...exp) * Math.max(1, scale) * 3 + 1;
  for (let q = 1; q <= n; q += 1) {
    const l = letters[q - 1];
    const e = exp[q - 1] * scale;
    const before = dp[q - 1];
    for (let j = 1; j < P; j += 1) {
      if ((q === n) !== (j === P - 1)) continue;
      const s = spots[j];
      const g = s.gap / xh;
      let end = 0;
      if (q < n) {
        if (l.last) end = 3 * Math.max(0, 0.9 - g) ** 2 + (s.gap ? 0 : 1);
        else if (s.gap) end = 2 * Math.max(0, g - 0.5) ** 2;
        else end = TOP_EXIT.has(l.ch) ? (s.z > 0.55 ? 0.2 : 0.9) : s.cost;
      }
      let least = INF;
      let from = -1;
      for (let i = j - 1; i >= 0; i -= 1) {
        const a = right[i];
        const width = (s.left - a) / xh;
        if (width > maxSpan) break;
        if (before[i] >= least) continue;
        const v = before[i] + ((width - e) / (0.32 * e + 0.15)) ** 2 + end;
        if (v >= least) continue;
        const b = Math.max(a, s.left);
        const sum = v + zoneCost(l.ch, topQ(a, b), botQ(a, b));
        if (sum < least) {
          least = sum;
          from = i;
        }
      }
      dp[q][j] = least;
      back[q][j] = from;
    }
  }
  if (dp[n][P - 1] >= INF) return null;
  const ends: number[] = new Array(n + 1);
  for (let q = n, j = P - 1; q >= 0; q -= 1) {
    ends[q] = j;
    if (q > 0) j = back[q][j];
  }
  const spans: [number, number][] = [];
  let start = 0;
  letters.forEach((l, q) => {
    if (!l.last) return;
    spans.push([u0 + spots[ends[start]].right, u0 + spots[ends[q + 1]].left]);
    start = q + 1;
  });

  // Ink to words: a piece goes whole to the word its letters are in; a piece that holds letters of two words
  // (a T whose bar runs into the next W) is shared out.
  const out: WordInk[] = spans.map(([a, b]) => ({ comps: [], x0: a, x1: b }));
  const nearest = new Int32Array(ncol);
  for (let k = 0; k < ncol; k += 1) {
    let bestD = Infinity;
    spans.forEach(([a, b], q) => {
      const d = Math.max(0, a - u0 - k, k - (b - u0));
      if (d < bestD) {
        bestD = d;
        nearest[k] = q;
      }
    });
  }
  const near = (u: number) => nearest[Math.max(0, Math.min(ncol - 1, Math.round(u) - u0))];
  cs.forEach((c, n) => {
    const count = new Map<number, number>();
    let su = 0;
    for (let i = 0; i < us[n].length; i += 1) {
      su += us[n][i];
      if (zs[n][i] < 0.05 || zs[n][i] > 0.95) continue;
      const k = near(us[n][i]);
      count.set(k, (count.get(k) ?? 0) + 1);
    }
    const held = [...count].filter(([, m]) => m >= 0.6 * penPx * xh).map(([k]) => k);
    if (held.length > 1) {
      const label = new Map<number, number>();
      c.pixels.forEach((p, i) => {
        const k = near(us[n][i]);
        label.set(p, zs[n][i] < 0.05 || zs[n][i] > 0.95 || !held.includes(k) ? -1 : k);
      });
      const placeOf = new Map(c.pixels.map((p, i) => [p, us[n][i]]));
      const parts = shareInk(c, w, (p) => label.get(p) ?? -1, (p, a, b) => {
        const [l, r] = a < b ? [a, b] : [b, a];
        return Math.abs(placeOf.get(p)! - (spans[l][1] + spans[r][0]) / 2);
      });
      for (const [k, part] of parts) out[k].comps.push(part);
      return;
    }
    let best = -1;
    let m = 0;
    for (const [k, v] of count)
      if (v > m) {
        m = v;
        best = k;
      }
    out[best >= 0 ? best : near(su / c.pixels.length)].comps.push(c);
  });
  const widths = letters.map((l, q): [string, number] => [l.ch, (spots[ends[q + 1]].left - spots[ends[q]].right) / xh]);
  return { inks: out, widths, cost: dp[n][P - 1] / n };
}

/** The price of letter t standing on ink that reaches from `down` up to `up` (x-heights from the baseline). */
function zoneCost(t: string, up: number, down: number): number {
  if (up === -Infinity) return 6;
  let reach = REACH.get(t);
  if (!reach) {
    reach = {
      tall: /[A-Z0-9!?(){}]/.test(t) || ASCENDERS.has(t),
      small: SMALL.has(t),
      dotted: DOTTED.has(t),
      deep: DESCENDERS.has(t),
      low: /[,;()]/.test(t),
    };
    REACH.set(t, reach);
  }
  let s = 0;
  if (reach.tall && up < 1.45) s += 2.5 * (1.45 - up);
  if (reach.small && up > 1.6) s += 2.5 * (up - 1.6);
  if (reach.dotted && up > 3.2) s += 2 * (up - 3.2);
  if (reach.deep && down > -0.35) s += 2.5 * (down + 0.35);
  if (!reach.deep && !reach.low && down < -0.55) s += 1.5 * (-0.55 - down);
  if (t === ',' && up > 0.7) s += 2;
  if (t === '.' && up > 0.6) s += 2;
  return s;
}

/** A place a word may be cut: a gap between pieces of ink (px -1), or a point on a joining stroke. */
interface Cand {
  u: number;
  cost: number;
  px: number;
  z: number;
}

/** One word's ink, enlarged, thinned and straightened, with the places it may be cut. */
interface OpenWord {
  box: Box4;
  k: number;
  cx0: number;
  cy0: number;
  CW: number;
  CH: number;
  mask: Uint8Array;
  skel: Uint8Array;
  /** Width of the ink at each skeleton pixel, in quarters of an enlarged pixel. */
  wide: Uint8Array;
  /** The skeleton's pixels from left to right, each one's place along the word (slant removed) and height (x-heights). */
  skIdx: number[];
  us: Float32Array;
  zs: Float32Array;
  u0: number;
  u1: number;
  top: Float64Array;
  bot: Float64Array;
  cands: Cand[];
  slant: number;
  baseline: [number, number];
  xh: number;
  penPx: number;
  /** Pictures of stretches of the word already made, by the two places they run between. */
  pictures: Map<number, Float32Array>;
}

interface Cuts {
  /** Where each letter starts, and where the last one ends. */
  cuts: number[];
  cutPx: number[];
  fit: number;
  /** The word's width over the sum of its letters' expected widths, in x-heights. */
  scale: number;
  widthCost: (q: number) => number;
  zoneAt: (q: number) => number;
  /** A small picture of each letter, to learn this hand's shapes from. */
  pictures: Float32Array[];
}

/* The picture of a letter: the ink's path on a coarse grid from where the letter starts, blurred, of length one. */
const PIC = { cols: 13, rows: 12, dx: 0.26, dz: 0.38, z0: -1.8 };

function picture(o: OpenWord, a: number, b: number): Float32Array {
  const { cols, rows, dx, dz, z0 } = PIC;
  // One empty cell all round, so the blur needs no bounds.
  const row = cols + 2;
  const g = new Float32Array(row * (rows + 2));
  let lo = 0;
  let hi = o.us.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (o.us[mid] < a) lo = mid + 1;
    else hi = mid;
  }
  const kx = 1 / (o.xh * dx);
  for (let t = lo; t < o.us.length && o.us[t] < b; t += 1) {
    const ix = Math.floor((o.us[t] - a) * kx);
    const iy = Math.floor((o.zs[t] - z0) / dz);
    if (ix >= 0 && iy >= 0 && ix < cols && iy < rows) g[(iy + 1) * row + ix + 1] += 1;
  }
  for (let i = 0; i < g.length; i += 1) if (g[i]) g[i] = Math.sqrt(g[i]);
  const out = new Float32Array(cols * rows);
  let norm = 0;
  for (let y = 0; y < rows; y += 1)
    for (let x = 0; x < cols; x += 1) {
      const i = (y + 1) * row + x + 1;
      const v = g[i] + 0.6 * (g[i - 1] + g[i + 1] + g[i - row] + g[i + row]) + 0.35 * (g[i - row - 1] + g[i - row + 1] + g[i + row - 1] + g[i + row + 1]);
      out[y * cols + x] = v;
      norm += v * v;
    }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < out.length; i += 1) out[i] /= norm;
  return out;
}

const alike = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i];
  return s;
};

type Shapes = Map<string, Float32Array>;

/** The usual shape of each letter found three times or more: the mean of its pictures, then again without the odd ones. */
function learnShapes(pics: [string, Float32Array][]): Shapes {
  const by = new Map<string, Float32Array[]>();
  for (const [ch, pic] of pics) by.set(ch, [...(by.get(ch) ?? []), pic]);
  const mean = (list: Float32Array[]) => {
    const m = new Float32Array(PIC.cols * PIC.rows);
    for (const p of list) for (let i = 0; i < m.length; i += 1) m[i] += p[i];
    const norm = Math.sqrt(alike(m, m)) || 1;
    return m.map((v) => v / norm);
  };
  const out: Shapes = new Map();
  for (const [ch, list] of by) {
    if (list.length < 3) continue;
    const first = mean(list);
    const near = list.map((p) => alike(p, first)).sort((a, b) => a - b);
    out.set(ch, mean(list.filter((p) => alike(p, first) >= near[near.length >> 1] - 0.08)));
  }
  return out;
}

/**
 * Opens one word for cutting. The word is first straightened (slant removed), then a cut is allowed where the pen
 * crosses a column once, low or in the middle (a join between two letters), or not at all (a gap).
 */
function openWord(
  ink: WordInk,
  map: InkMap,
  w: number,
  h: number,
  baseline: [number, number],
  xh: number,
  penPx: number,
  shift = 0,
): OpenWord | null {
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
  if (count === 0) return null;

  const k = Math.min(4, Math.max(1, 66 / xh));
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
  const lit = new Float32Array(CW * CH);
  const thr = map.strong * 0.75;
  const D = map.dark;
  for (let Y = 0; Y < CH; Y += 1) {
    const fy = Math.min(ch - 1, Math.max(0, (Y + 0.5) / k - 0.5));
    const iy = Math.floor(fy);
    const ty = fy - iy;
    const row = Math.round(fy) * cw;
    const a = (iy + cy0) * w + cx0;
    const b = (Math.min(ch - 1, iy + 1) + cy0) * w + cx0;
    for (let X = 0; X < CW; X += 1) {
      const fx = Math.min(cw - 1, Math.max(0, (X + 0.5) / k - 0.5));
      if (!member[row + Math.round(fx)]) continue;
      const ix = Math.floor(fx);
      const tx = fx - ix;
      const ix1 = Math.min(cw - 1, ix + 1);
      const d = (D[a + ix] * (1 - tx) + D[a + ix1] * tx) * (1 - ty) + (D[b + ix] * (1 - tx) + D[b + ix1] * tx) * ty;
      lit[Y * CW + X] = d;
      if (d >= thr) up[Y * CW + X] = 1;
    }
  }
  openLoops(up, lit, CW, CH, Math.ceil(1.2 * penPx * k));
  fillSmallHoles(up, CW, Math.max(4, k * k * 2.5));
  const smooth = majority(up, CW, CH);
  const skel = thin(smooth, CW, CH);
  const depth = inkDepth(smooth, CW, CH);
  const wide = new Uint8Array(skel.length);
  const toX = (X: number) => cx0 + (X + 0.5) / k - 0.5;
  const toY = (Y: number) => cy0 + (Y + 0.5) / k - 0.5;
  const base = (x: number) => baseline[0] + baseline[1] * x;

  const skIdx: number[] = [];
  for (let i = 0; i < skel.length; i += 1) if (skel[i]) skIdx.push(i);
  for (const i of skIdx) wide[i] = Math.min(255, Math.round(4 * Math.max(1, 2 * depth[i] - 1)));
  if (skIdx.length < 3) return null;
  const sk = skIdx.map((i) => [toX(i % CW), toY(Math.floor(i / CW))] as [number, number]);

  // Slant: the median lean of the steep stroke edges (downstrokes), from the mask's gradient.
  const slant = Math.tan(strokeLean(smooth, CW, CH, 2));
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
  const cands: Cand[] = [];
  for (let c = 1; c < ncol - 1; c += 1) {
    if (allTop[c] !== -Infinity) continue;
    let e = c;
    while (e + 1 < ncol - 1 && allTop[e + 1] === -Infinity) e += 1;
    // A real gap, not a column the straightened path stepped over.
    if ((e - c + 1) / k >= 0.12 * xh) cands.push({ u: u0 + ((c + e) / 2 + 0.5) / k, cost: 0, px: -1, z: NaN });
    c = e;
  }
  // Ways out of each point of the path: the separate runs of path around it (a stair step on a diagonal has two,
  // whatever its neighbour count). One is an end, three or more a crossing.
  const ringOf = (i: number): number[][] => {
    const x = i % CW;
    const on = N8.map(([dx, dy]) => {
      const j = i + dy * CW + dx;
      return x + dx >= 0 && x + dx < CW && j >= 0 && j < skel.length && skel[j] ? j : -1;
    });
    const runs: number[][] = [];
    const gap = on.indexOf(-1);
    if (gap < 0) return [on];
    for (let q = 1; q <= 8; q += 1) {
      const j = on[(gap + q) % 8];
      if (j < 0) continue;
      if (on[(gap + q - 1) % 8] >= 0) runs[runs.length - 1].push(j);
      else runs.push([j]);
    }
    return runs;
  };
  const degOf = new Uint8Array(skel.length);
  for (const i of skIdx) degOf[i] = ringOf(i).length;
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
  const seenAt = new Int32Array(skel.length);
  let search = 0;
  const bridges = (i: number): boolean => {
    const runs = ringOf(i);
    if (runs.length !== 2) return false;
    search += 1;
    const goal = new Set(runs[1]);
    const limit = Math.round(5 * xh * k);
    seenAt[i] = search;
    const queue = runs[0].slice();
    for (const p of queue) seenAt[p] = search;
    for (let head = 0; head < queue.length && queue.length < limit; head += 1) {
      const p = queue[head];
      const px = p % CW;
      for (const [dx, dy] of N8) {
        const xx = px + dx;
        const q = p + dy * CW + dx;
        if (xx < 0 || xx >= CW || q < 0 || q >= skel.length || !skel[q] || seenAt[q] === search) continue;
        if (goal.has(q)) return false;
        seenAt[q] = search;
        queue.push(q);
      }
    }
    return true;
  };
  const pts: Cand[] = [];
  skIdx.forEach((i, t) => {
    if (degOf[i] !== 2 || nearJ[i]) return;
    const z = zs0[t];
    if (z < -0.3 || z > 1.7) return;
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
  // Where the pen was lifted and set down again: one piece of path ends where the next begins, even when the two
  // overlap (the tail of an h runs under the bowl of the a after it) and no column is empty.
  const seenP = new Uint8Array(skel.length);
  const zOf = new Map(skIdx.map((i, t) => [i, t]));
  const spansP: [number, number][] = [];
  for (const i of skIdx) {
    if (seenP[i]) continue;
    seenP[i] = 1;
    const piece = [i];
    for (let head = 0; head < piece.length; head += 1) {
      const x = piece[head] % CW;
      for (const [dx, dy] of N8) {
        const q = piece[head] + dy * CW + dx;
        if (x + dx < 0 || x + dx >= CW || q < 0 || q >= skel.length || !skel[q] || seenP[q]) continue;
        seenP[q] = 1;
        piece.push(q);
      }
    }
    if (piece.length < 0.7 * xh * k) continue;
    let a = Infinity;
    let b = -Infinity;
    for (const q of piece) {
      const t = zOf.get(q)!;
      if (zs0[t] < -0.1 || zs0[t] > 1.15) continue;
      a = Math.min(a, us[t]);
      b = Math.max(b, us[t]);
    }
    if (b > a) spansP.push([a, b]);
  }
  spansP.sort((a, b) => a[0] - b[0]);
  for (let t = 1; t < spansP.length; t += 1) {
    const [a0, b0] = spansP[t - 1];
    const [a1, b1] = spansP[t];
    if (a1 > a0 + 0.2 * xh && b1 > b0 + 0.2 * xh && b0 - a1 > -0.12 * xh && b0 - a1 < 0.7 * xh) cands.push({ u: (b0 + a1) / 2, cost: 0.05, px: -1, z: NaN });
  }
  cands.sort((a, b) => a.u - b.u);
  // The path's pixels from left to right, so a stretch of the word is a range of them.
  const order = skIdx.map((_, t) => t).sort((a, b) => us[a] - us[b]);
  return { box, k, cx0, cy0, CW, CH, mask: smooth, skel, wide, skIdx: order.map((t) => skIdx[t]), us: Float32Array.from(order, (t) => us[t]), zs: Float32Array.from(order, (t) => zs0[t]), u0, u1, top, bot, cands, slant, baseline, xh, penPx, pictures: new Map() };
}

/**
 * Chooses where a word is cut. Dynamic programming picks the cuts whose letter widths and heights best fit the word's
 * text (an l must reach up, a g must reach down, an e must stay small) and whose shapes look like this hand's.
 */
function placeCuts(o: OpenWord, text: string[], learned?: Map<string, number>, shapes?: Shapes): Cuts {
  const { u0, u1, top, bot, cands, xh, k } = o;
  const ncol = top.length;
  const col = (u: number) => Math.min(ncol - 1, Math.max(0, Math.floor((u - u0) * k)));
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
    // Many old hands run the bar of a t straight into the h.
    if (/t/i.test(text[q]) && z > 0.8) return 0.5;
    return cost[j];
  };
  const topQ = rangeQuery(top, Math.max);
  const botQ = rangeQuery(bot, Math.min);
  const zoneAt = (q: number, a: number, b: number) => {
    const ca = col(a);
    const cb = Math.max(ca, Math.min(ncol - 1, col(b)));
    return zoneCost(text[q], topQ(ca, cb), botQ(ca, cb));
  };
  const widthCost = (q: number, a: number, b: number) => {
    const e = exp[q] * scale;
    const wdt = (b - a) / xh;
    return ((wdt - e) / (0.32 * e + 0.12)) ** 2;
  };
  const P = pos.length;
  const pics = o.pictures;
  const picOf = (i: number, j: number) => {
    let pic = pics.get(i * P + j);
    if (!pic) pics.set(i * P + j, (pic = picture(o, pos[i], pos[j] + (j === P - 1 ? 1 : 0))));
    return pic;
  };
  const shapeCost = (q: number, i: number, j: number) => {
    const usual = shapes?.get(text[q]);
    return usual ? 6 * Math.max(0, 0.85 - alike(picOf(i, j), usual)) : 0;
  };
  const INF = 1e18;
  const maxSpan = Math.max(...exp) * scale * 3 + 1;
  const dp: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(P).fill(INF));
  const back: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(P).fill(-1));
  const starts = new Int32Array(P);
  const costs = new Float64Array(P);
  dp[0][0] = 0;
  for (let q = 1; q <= n; q += 1) {
    for (let j = 1; j < P; j += 1) {
      if (q === n && j !== P - 1) continue;
      if (q < n && j === P - 1) continue;
      const end = q < n ? cutCost(j, q - 1) : 0;
      let count = 0;
      for (let i = j - 1; i >= 0; i -= 1) {
        if ((pos[j] - pos[i]) / xh > maxSpan) break;
        if (dp[q - 1][i] >= INF) continue;
        starts[count] = i;
        costs[count] = dp[q - 1][i] + widthCost(q - 1, pos[i], pos[j]) + end;
        count += 1;
      }
      // Cheapest first, adding the dearer checks (reach, then shape) only while they can still win.
      for (;;) {
        let c = -1;
        for (let t = 0; t < count; t += 1) if (costs[t] < dp[q][j] && (c < 0 || costs[t] < costs[c])) c = t;
        if (c < 0) break;
        const i = starts[c];
        let v = costs[c] + zoneAt(q - 1, pos[i], pos[j]);
        if (v < dp[q][j]) v += shapeCost(q - 1, i, j);
        if (v < dp[q][j]) {
          dp[q][j] = v;
          back[q][j] = i;
        }
        costs[c] = INF;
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
  return {
    cuts,
    cutPx,
    fit: Math.exp(-total / 2.5),
    scale,
    widthCost: (q) => widthCost(q, cuts[q], cuts[q + 1]),
    zoneAt: (q) => zoneAt(q, cuts[q], cuts[q + 1]),
    pictures: text.map((_, q) => picture(o, cuts[q], cuts[q + 1] + (q === n - 1 ? 1 : 0))),
  };
}

/** The pen paths of each letter of a cut word. */
function cutLetters(o: OpenWord, text: string[], { cuts, cutPx, fit, widthCost, zoneAt }: Cuts): Omit<LiftedLetter, 'line' | 'wordIndex' | 'word'>[] {
  const { k, cx0, cy0, CW, CH, skel, wide, skIdx, us, zs, slant, baseline, xh, penPx } = o;
  const n = text.length;
  const toX = (X: number) => cx0 + (X + 0.5) / k - 0.5;
  const toY = (Y: number) => cy0 + (Y + 0.5) / k - 0.5;
  const base = (x: number) => baseline[0] + baseline[1] * x;
  const U = (x: number, y: number) => x - (base(x) - y) * slant;
  const Z = (x: number, y: number) => (base(x) - y) / xh;
  const widthAt = (i: number) => wide[i] / 4;
  // Assign skeleton pixels to letters: the path is cut at the chosen points, then each connected
  // piece goes whole to the letter most of it lies in; a piece that spreads evenly is split by column.
  const seg = (u: number) => {
    let q = 0;
    while (q < n - 1 && u >= cuts[q + 1]) q += 1;
    return q;
  };
  const owner = new Int16Array(skel.length).fill(-1);
  skIdx.forEach((i, t) => {
    const q = seg(us[t]);
    // The tail of a y or g can hang under the letter beside it.
    const tail = zs[t] < -0.25 && !DESCENDERS.has(text[q]) ? [q - 1, q + 1, q - 2].find((j) => j >= 0 && j < n && DESCENDERS.has(text[j])) : undefined;
    owner[i] = tail ?? q;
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

  const letters: Omit<LiftedLetter, 'line' | 'wordIndex' | 'word'>[] = [];
  for (let q = 0; q < n; q += 1) {
    const set = new Set<number>();
    for (const i of skIdx) if (owner[i] === q) set.add(i);
    if (set.size < 3) continue;
    const local = skeletonPaths(set, CW, Math.max(3, Math.round(penPx * k * 1.2)), k, widthAt);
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
      if (lower && lo > (DOTTED.has(t) ? 3.6 : 2.3)) return false;
      if (SMALL.has(t) && lo > 1.4) return false;
      if (lower && !DESCENDERS.has(t) && hi < (strokeLen(s) < 0.8 * xh ? -0.3 : -0.5)) return false;
      return true;
    };
    let inPhoto = local.map((s) => s.map(([x, y, v]) => [toX(x), toY(y), v / k])).filter(ownInk);
    // At the edge of a word, a short low mark wholly outside the letter belongs to the next word over (a comma
    // before it, the end of a flourish). Dots and bars sit higher and are kept.
    if (q === 0 || q === n - 1) {
      const spanU = (st: Stroke) => st.reduce((m, [x, y]) => [Math.min(m[0], U(x, y)), Math.max(m[1], U(x, y))], [Infinity, -Infinity]);
      inPhoto = inPhoto.filter((st, i) => {
        if (inPhoto.length === 1 || strokeLen(st) > 0.8 * xh || st.some(([x, y]) => Z(x, y) > 1.1)) return true;
        const ends = [st[0], st[st.length - 1]];
        if (inPhoto.some((o, j) => j !== i && o.some((p, t) => t > 0 && ends.some((e) => toSegment(e, o[t - 1], p) < 0.1 * xh)))) return true;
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
    const local1 = widthCost(q) + zoneAt(q);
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
  return letters;
}

/**
 * The lean of a hand's downstrokes, in radians from vertical (positive leans right): the weighted
 * median direction of the steep edges of the ink.
 */
export function strokeLean(m: Uint8Array, w: number, h: number, step = 1): number {
  // Weights by angle, in tenths of a degree from -50 to 50.
  const weight = new Float64Array(1001);
  let total = 0;
  let count = 0;
  for (let y = 1; y < h - 1; y += step)
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const gx = m[i - w + 1] + 2 * m[i + 1] + m[i + w + 1] - m[i - w - 1] - 2 * m[i - 1] - m[i + w - 1];
      const gy = m[i + w - 1] + 2 * m[i + w] + m[i + w + 1] - m[i - w - 1] - 2 * m[i - w] - m[i - w + 1];
      const mag = Math.hypot(gx, gy);
      if (mag < 2) continue;
      // Edge direction, pointed upwards.
      const flip = gx > 0 ? -1 : 1;
      const deg = (Math.atan2(-gy * flip, -gx * flip) * 180) / Math.PI;
      if (Math.abs(deg) >= 50) continue;
      weight[Math.round((deg + 50) * 10)] += mag;
      total += mag;
      count += 1;
    }
  if (count < 10) return 0;
  let acc = 0;
  for (let k = 0; k < weight.length; k += 1) {
    acc += weight[k];
    if (acc >= total / 2) return Math.max(-0.2, Math.min(0.75, ((k / 10 - 50) * Math.PI) / 180));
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

/**
 * Opens the small loops a threshold fills in: ink clearly lighter than the ink on both sides of it, within a pen's
 * width, is the paper inside an e or an l, seen through the blur of the photo. The paler middle of a wide stroke
 * (a steel nib leaves two darker edges) is shallower than that and stays ink.
 */
function openLoops(m: Uint8Array, lit: Float32Array, w: number, h: number, reach: number): void {
  const cut: number[] = [];
  let darkest = 0;
  for (let i = 0; i < lit.length; i += 1) if (lit[i] > darkest) darkest = lit[i];
  // Right, down and the two diagonals, each looked at both ways.
  const ways = [1, w, w + 1, w - 1];
  for (let y = 1; y < h - 1; y += 1)
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      if (!m[i]) continue;
      const need = lit[i] / 0.64;
      if (need >= darkest) continue;
      for (const way of ways) {
        let before = false;
        for (let r = 1, q = i - way; r <= reach && q >= 0; r += 2, q -= 2 * way)
          if (lit[q] > need) {
            before = true;
            break;
          }
        if (!before) continue;
        let after = false;
        for (let r = 1, q = i + way; r <= reach && q < lit.length; r += 2, q += 2 * way)
          if (lit[q] > need) {
            after = true;
            break;
          }
        if (after) {
          cut.push(i);
          break;
        }
      }
    }
  for (const i of cut) m[i] = 0;
}

/** Fills enclosed specks of paper smaller than maxArea (light spots inside a stroke). */
function fillSmallHoles(m: Uint8Array, w: number, maxArea: number): void {
  const at = new Int32Array(m.length);
  let round = 0;
  const st: number[] = [];
  for (let i = w + 1; i < m.length - w; i += 1) {
    // The first pixel of a hole, row by row, has ink above it and to its left.
    if (m[i] || !m[i - 1] || !m[i - w]) continue;
    round += 1;
    const piece: number[] = [];
    let open = false;
    st.length = 0;
    st.push(i);
    at[i] = round;
    while (st.length && !open) {
      const p = st.pop()!;
      piece.push(p);
      if (piece.length > maxArea) open = true;
      for (const q of [p - 1, p + 1, p - w, p + w]) {
        if (q < 0 || q >= m.length) {
          open = true;
          break;
        }
        if (m[q] || at[q] === round) continue;
        at[q] = round;
        st.push(q);
      }
    }
    if (!open) for (const p of piece) m[p] = 1;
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
      const p = s[i].map((v, a) => v + (s[i - 1][a] - v) * f);
      const out = strokes.slice();
      out[first] = [p, ...s.slice(i)];
      return out;
    }
    left -= d;
    i -= 1;
  }
  return strokes;
}

/**
 * Drops a short low scrap left or right of the letter: a piece of the join that the cut left behind. A foot the pen
 * drew on from the letter (an s often ends in one) touches it, and stays.
 */
function dropScraps(all: Stroke[], Z: (x: number, y: number) => number, U: (x: number, y: number) => number, xh: number): Stroke[] {
  const low = (st: Stroke) => st.every(([x, y]) => Z(x, y) < 0.35) && strokeLen(st) < 0.7 * xh;
  const span = (st: Stroke) => st.reduce((m, [x, y]) => [Math.min(m[0], U(x, y)), Math.max(m[1], U(x, y))], [Infinity, -Infinity]);
  const kept = all.filter((st, i) => {
    if (all.length === 1 || !low(st)) return true;
    const ends = [st[0], st[st.length - 1]];
    const touches = all.some((o, j) => j !== i && o.some((p, t) => t > 0 && ends.some((e) => toSegment(e, o[t - 1], p) < 0.1 * xh)));
    if (touches) return true;
    const [a, b] = span(st);
    const others = all.filter((_, j) => j !== i).map(span);
    const lo = Math.min(...others.map((o) => o[0]));
    const hi = Math.max(...others.map((o) => o[1]));
    return !(b < lo + 0.1 * xh || a > hi - 0.1 * xh);
  });
  return kept.length ? kept : all;
}

/** Distance from a point to the segment a-b. */
function toSegment(p: number[], a: number[], b: number[]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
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
