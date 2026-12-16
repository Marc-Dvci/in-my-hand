import { chars, COMPOSE, handChar, isJoinable } from './charset';
import { cubic, endTangent, strokeLength } from './geometry';
import { withoutDot } from './glyph';
import { mulberry32 } from './rng';
import type {
  CardLayout,
  CardLine,
  Glyph,
  InkKind,
  InkPath,
  LayoutOptions,
  InkLengths,
  PlacedGlyph,
  PlacedRun,
  Point,
  Stroke,
} from './types';

export const DEFAULT_OPTIONS: LayoutOptions = {
  seed: 1,
  widthMm: 148,
  heightMm: 105,
  marginMm: 12,
  maxXHeightMm: 4,
  minXHeightMm: 1.5,
  letterGap: 0.16,
  wordGap: 0.95,
  lineSpacing: 3.3,
  joined: false,
  driftAmp: 0.06,
  penMm: 0.42,
  accentFallback: false,
  wrapBelowMm: 0,
};

/** Distance between the end of one letter's joining stroke and the start of the next, in x-heights. */
const ABUT_GAP = 0.06;

/** Space above the first baseline and below the last one, in x-height units. */
const ASCENT = 1.9;
const DESCENT = 0.9;

/** The bank, grouped by character, in a stable order. */
export class Bank {
  private readonly byChar = new Map<string, Glyph[]>();
  /** Letters kept inside words of old letters, by word, at their place in it. */
  private readonly words = new Map<string, Glyph[]>();
  /** The same letters by character, where a run may start. */
  private readonly starts = new Map<string, Glyph[]>();

  constructor(glyphs: Glyph[]) {
    for (const g of glyphs) {
      if (g.origin) {
        const word = this.words.get(g.origin.w) ?? [];
        word[g.origin.i] = g;
        this.words.set(g.origin.w, word);
        continue;
      }
      const list = this.byChar.get(g.ch) ?? [];
      list.push(g);
      this.byChar.set(g.ch, list);
    }
    for (const word of this.words.values())
      for (const g of word) if (g) this.starts.set(g.ch, [...(this.starts.get(g.ch) ?? []), g]);
    for (const list of this.starts.values()) list.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    const priority = { written: 0, traced: 1, sample: 2 };
    for (const [ch, variants] of this.byChar) {
      const best = variants.reduce((p, g) => Math.min(p, priority[g.source]), 2);
      const list = variants.filter((g) => priority[g.source] === best);
      this.byChar.set(ch, list);
      list.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    }
  }

  variants(ch: string): Glyph[] {
    return this.byChar.get(ch) ?? [];
  }

  /** Letters kept inside old words that are this character, where a run can start. */
  runStarts(ch: string): Glyph[] {
    return this.starts.get(ch) ?? [];
  }

  /** The letter after g in its old word, if it was kept. */
  next(g: Glyph): Glyph | undefined {
    return g.origin ? this.words.get(g.origin.w)?.[g.origin.i + 1] : undefined;
  }

  /** Number of old words kept, and the letters in them. */
  get wordCount(): { words: number; letters: number } {
    let letters = 0;
    for (const w of this.words.values()) for (const g of w) if (g) letters += 1;
    return { words: this.words.size, letters };
  }

  /** Whether the layout can write ch, directly, from a base letter and a mark, or from an old word. */
  canWrite(ch: string): boolean {
    return this.canWriteAlone(ch) || this.runStarts(ch).length > 0;
  }

  /** Whether ch can be written as a letter of its own (not from inside an old word). */
  canWriteAlone(ch: string): boolean {
    if (ch === ' ' || this.variants(ch).length > 0) return true;
    const c = COMPOSE[ch];
    if (c) return this.variants(c[0]).length > 0 && this.variants(c[1]).length > 0;
    if (ch === 'œ') return this.canWriteAlone('o') && this.canWriteAlone('e');
    return false;
  }

  /** Whether the bank holds letters kept inside old words. */
  get hasWords(): boolean {
    return this.words.size > 0;
  }

  get size(): number {
    let n = 0;
    for (const list of this.byChar.values()) n += list.length;
    return n;
  }

  get characters(): string[] {
    return [...this.byChar.keys()];
  }
}

interface Part {
  g: Glyph;
  dx: number;
  dy: number;
}

interface Piece {
  ch: string;
  parts: Part[];
  width: number;
  /** The part joins attach to. */
  base: Part;
}

type Picker = (key: string, list: Glyph[]) => Glyph;

function makePicker(rng: () => number): Picker {
  const last = new Map<string, number>();
  return (key, list) => {
    let i = Math.floor(rng() * list.length);
    const prev = last.get(key);
    if (list.length > 1 && i === prev) i = (i + 1 + Math.floor(rng() * (list.length - 1))) % list.length;
    last.set(key, i);
    return list[i];
  };
}

function single(ch: string, g: Glyph): Piece {
  const part = { g, dx: 0, dy: 0 };
  return { ch, parts: [part], width: g.width, base: part };
}

function resolve(ch: string, bank: Bank, pick: Picker, fallback?: (ch: string) => void): Piece | null {
  const direct = bank.variants(ch);
  if (direct.length > 0) return single(ch, pick(ch, direct));

  const comp = COMPOSE[ch];
  if (comp) {
    const bases = bank.variants(comp[0]);
    const marks = bank.variants(comp[1]);
    if (bases.length > 0 && marks.length === 0 && fallback) {
      fallback(ch);
      return single(ch, pick(comp[0], bases));
    }
    if (bases.length === 0 || marks.length === 0) return null;
    let base = pick(comp[0], bases);
    if (comp[0] === 'i') base = withoutDot(base) ?? base;
    const mark = pick(comp[1], marks);
    const centre = base.width / 2 + 0.06;
    const dx = Math.max(0, centre - mark.width / 2);
    const dy = comp[1] === '¸' ? 0.04 - mark.top : base.top - 0.14 - mark.bottom;
    const basePart = { g: base, dx: 0, dy: 0 };
    return {
      ch,
      parts: [basePart, { g: mark, dx, dy }],
      width: Math.max(base.width, dx + mark.width),
      base: basePart,
    };
  }

  if (ch === 'œ') {
    const o = resolve('o', bank, pick);
    const e = resolve('e', bank, pick);
    if (!o || !e) return null;
    const shift = o.width - 0.05;
    return {
      ch,
      parts: [...o.parts, ...e.parts.map((p) => ({ ...p, dx: p.dx + shift }))],
      width: shift + e.width,
      base: o.base,
    };
  }
  return null;
}

/** A piece of a word: one letter of its own, letters as they stand in an old word, or a letter the bank lacks. */
interface Segment {
  from: number;
  to: number;
  run?: Glyph[];
  missing?: boolean;
}

/** What a run of letters from an old word costs where it goes in a word of n letters, from k up to m. */
function runCost(run: Glyph[], k: number, m: number, n: number): number {
  const a = run[0].origin!;
  const b = run[run.length - 1].origin!;
  const startsWord = a.i === 0;
  const endsWord = b.i === b.n - 1;
  let c = 1;
  // At the start of a word, a run that starts its own word begins as the writer began; a run cut from the
  // middle of a word carries the stroke that joined it to the letter before.
  c += k === 0 ? (startsWord ? 0 : 0.45 + 0.4 * (1 - a.q)) : startsWord ? 0.6 : 0.5 * (1 - a.q);
  c += m === n ? (endsWord ? 0 : 0.35 + 0.4 * (1 - b.q)) : endsWord ? 0.35 : 0.5 * (1 - b.q);
  // A lone letter cut out of a word: the letters the family chose are better, unless it was a word on its own.
  if (run.length === 1 && !(startsWord && endsWord)) c += 0.5;
  // Of two copies of a word, the one whose letters look most like the writer's others, the worst of them above all.
  const q = run.map((g) => g.origin!.q);
  c += 0.5 * (1 - q.reduce((t, v) => t + v, 0) / q.length) + 0.5 * (1 - Math.min(...q));
  return c;
}

/**
 * Splits a word into the fewest pieces the bank can write: whole words and runs of letters as they stand in old
 * letters, and single letters between them. Each piece costs one, plus how well its ends fit. A small random
 * share varies which copy of a word is used, and an old word already used on the card costs a little more.
 */
function planWord(cs: string[], bank: Bank, rng: () => number, used: Map<string, number>): Segment[] {
  const n = cs.length;
  const best = new Float64Array(n + 1).fill(Infinity);
  const how: Segment[] = [];
  best[0] = 0;
  for (let k = 0; k < n; k += 1) {
    if (best[k] === Infinity) continue;
    const consider = (seg: Segment, cost: number) => {
      const v = best[k] + cost;
      if (v < best[seg.to]) {
        best[seg.to] = v;
        how[seg.to] = seg;
      }
    };
    consider({ from: k, to: k + 1, missing: true }, 100);
    // A letter of its own; a sample writer's letter only when the writer's own ink has none that fits.
    if (bank.canWriteAlone(cs[k])) consider({ from: k, to: k + 1 }, (bank.variants(cs[k])[0]?.source === 'sample' ? 2.25 : 1.25) + rng() * 0.15);
    for (const g0 of bank.runStarts(cs[k])) {
      const reuse = 0.3 * (used.get(g0.origin!.w) ?? 0);
      const run = [g0];
      for (;;) {
        const m = k + run.length;
        consider({ from: k, to: m, run: run.slice() }, runCost(run, k, m, n) + reuse + rng() * 0.15);
        if (m >= n) break;
        const last = run[run.length - 1];
        const nx = bank.next(last);
        // Reading order: each letter starts to the right of the one before it, as the database checks.
        if (!nx || nx.ch !== cs[m] || nx.origin!.x <= last.origin!.x + 0.02) break;
        run.push(nx);
      }
    }
  }
  const out: Segment[] = [];
  for (let m = n; m > 0; m = how[m].from) out.unshift(how[m]);
  for (const s of out) if (s.run) used.set(s.run[0].origin!.w, (used.get(s.run[0].origin!.w) ?? 0) + 1);
  return out;
}

/** The point where the pen leaves a letter to the right, if it leaves from the writing zone. */
function exitOf(g: Glyph): { p: Point; t: Point } | null {
  let best: Stroke | null = null;
  for (const s of g.strokes) {
    if (s.length < 2 || strokeLength(s) < 0.3) continue;
    if (!best || s[s.length - 1][0] > best[best.length - 1][0]) best = s;
  }
  if (!best) return null;
  const p = best[best.length - 1];
  if (p[1] < -1.45 || p[1] > 0.3) return null;
  return { p, t: endTangent(best, true) };
}

/** The point where the pen enters a letter from the left. */
function entryOf(g: Glyph): { p: Point; t: Point } | null {
  let best: Stroke | null = null;
  for (const s of g.strokes) {
    if (s.length < 2 || strokeLength(s) < 0.3) continue;
    if (!best || s[0][0] < best[0][0]) best = s;
  }
  if (!best) return null;
  const p = best[0];
  if (p[1] < -1.45 || p[1] > 0.3) return null;
  return { p, t: endTangent(best, false) };
}

/**
 * Where a letter taken from joined writing is entered or left: the leftmost (or rightmost) end of any
 * of its strokes in the writing zone, with the direction the pen moves there.
 */
function looseEnd(g: Glyph, side: 'entry' | 'exit'): { p: Point; t: Point } | null {
  let best: { p: Point; t: Point } | null = null;
  for (const s of g.strokes) {
    if (s.length < 2 || strokeLength(s) < 0.2) continue;
    for (const atStart of [true, false]) {
      const p = atStart ? s[0] : s[s.length - 1];
      if (p[1] < -1.25 || p[1] > 0.3) continue;
      // Direction of travel when entering from the left, or leaving to the right.
      let t = endTangent(s, !atStart);
      if (side === 'entry' && !atStart) t = [-t[0], -t[1]];
      if (side === 'exit' && atStart) t = [-t[0], -t[1]];
      if (!best || (side === 'exit' ? p[0] > best.p[0] : p[0] < best.p[0])) best = { p, t };
    }
  }
  return best;
}

/** A short connecting stroke between two placed letters, in line units, or null. */
function joinPath(a: Part, ax: number, b: Part, bx: number): { points: Stroke; w?: number[] } | null {
  const lifted = a.g.source === 'traced' && b.g.source === 'traced';
  const ex = lifted ? looseEnd(a.g, 'exit') : exitOf(a.g);
  const en = lifted ? looseEnd(b.g, 'entry') : entryOf(b.g);
  if (!ex || !en) return null;
  const p0: Point = [ax + a.dx + ex.p[0], a.dy + ex.p[1]];
  const p1: Point = [bx + b.dx + en.p[0], b.dy + en.p[1]];
  const d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  if (d < 0.03 || d > 1.3 || p1[0] < p0[0] - 0.05) return null;
  const k = d * 0.4;
  const points = cubic(p0, [p0[0] + ex.t[0] * k, p0[1] + ex.t[1] * k], [p1[0] - en.t[0] * k, p1[1] - en.t[1] * k], p1, 8);
  // Between two letters that keep their pen's width, the join goes from one width to the other.
  if (ex.p.length < 3 || en.p.length < 3) return { points };
  return { points, w: points.map((_, i) => ex.p[2] + ((en.p[2] - ex.p[2]) * i) / (points.length - 1)) };
}

interface UnitItem {
  part: Part;
  x: number;
  ch: string;
  dy: number;
  word: number;
  /** The word's place on the card, counting every word from 0. */
  nth: number;
  /** The run from an old word this letter belongs to. */
  run?: number;
}

interface UnitPath {
  kind: InkKind;
  points: Stroke;
  /** Width of the ink at each point, in x-heights. */
  w?: number[];
  word: number;
}

interface UnitLine {
  items: UnitItem[];
  paths: UnitPath[];
  /** Where each word starts and ends, in x-height units from the line's start. */
  words: { start: number; end: number }[];
  width: number;
  indent: number;
  gapBefore: number;
}

/** Splits a line between words so that no piece is wider than maxW units (a single longer word stays whole). */
function wrapLine(l: UnitLine, maxW: number): UnitLine[] {
  if (l.width <= maxW || l.words.length < 2) return [l];
  const out: UnitLine[] = [];
  let first = 0;
  const cut = (from: number, to: number) => {
    const x0 = l.words[from].start;
    const inside = (w: number) => w >= from && w <= to;
    out.push({
      items: l.items.filter((it) => inside(it.word)).map((it) => ({ ...it, x: it.x - x0, word: it.word - from })),
      paths: l.paths.filter((p) => inside(p.word)).map((p) => ({ ...p, word: p.word - from, points: p.points.map((q) => [q[0] - x0, q[1]]) })),
      words: l.words.slice(from, to + 1).map((w) => ({ start: w.start - x0, end: w.end - x0 })),
      width: l.words[to].end - x0,
      indent: l.indent,
      gapBefore: out.length === 0 ? l.gapBefore : 0,
    });
  };
  for (let w = 1; w < l.words.length; w += 1) {
    if (l.words[w].end - l.words[first].start > maxW) {
      cut(first, w - 1);
      first = w;
    }
  }
  cut(first, l.words.length - 1);
  return out;
}

/** The x-height (mm) at which these lines fill the card's width or height, capped at the largest size. */
function fitSize(lines: UnitLine[], o: LayoutOptions): number {
  const contentW = o.widthMm - 2 * o.marginMm;
  const contentH = o.heightMm - 2 * o.marginMm;
  let s = o.maxXHeightMm;
  for (const l of lines) {
    if (l.width > 0) s = Math.min(s, (contentW * (1 - l.indent)) / l.width);
  }
  return Math.min(s, contentH / unitsHighOf(lines, o));
}

function unitsHighOf(lines: UnitLine[], o: LayoutOptions): number {
  let h = ASCENT + DESCENT;
  for (let i = 1; i < lines.length; i += 1) h += lineGap(lines[i - 1], lines[i], o);
  return h;
}

/** Ink kept clear between a letter and the letters of the next line, in x-height units. */
const LINE_CLEAR = 0.15;
/** How far below the previous baseline the top of the tallest letter stays, in x-height units. */
const RISE_CLEAR = 0.45;

/** A glyph's ink as points no further apart than LINE_CLEAR / 2, so a check point by point misses no crossing. */
const denseInk = new WeakMap<Glyph, Point[]>();
function inkPoints(g: Glyph): Point[] {
  let pts = denseInk.get(g);
  if (pts) return pts;
  pts = [];
  for (const st of g.strokes) {
    st.forEach((p, i) => {
      if (i > 0) {
        const q = st[i - 1];
        const n = Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / (LINE_CLEAR / 2));
        for (let k = 1; k < n; k += 1) pts!.push([q[0] + ((p[0] - q[0]) * k) / n, q[1] + ((p[1] - q[1]) * k) / n]);
      }
      pts!.push(p);
    });
  }
  denseInk.set(g, pts);
  return pts;
}

/**
 * Distance from one baseline to the next, in x-height units: the usual spacing, or more where a tall letter
 * (a long f, a capital) would rise into the line above or touch a descender (a g, a y), as a writer leaves room.
 */
function lineGap(a: UnitLine, b: UnitLine, o: LayoutOptions): number {
  const usual = o.lineSpacing * (1 + b.gapBefore);
  let need = usual;
  // No letter rises into the line above: a very tall f or capital stays below the previous baseline.
  for (const ib of b.items) need = Math.max(need, -(ib.part.dy + ib.dy + ib.part.g.top) + RISE_CLEAR);
  for (const ia of a.items) {
    const ga = ia.part.g;
    const ax = ia.x + ia.part.dx;
    const ay = ia.part.dy + ia.dy;
    for (const ib of b.items) {
      const gb = ib.part.g;
      const bx = ib.x + ib.part.dx;
      const by = ib.part.dy + ib.dy;
      if (bx > ax + ga.width + LINE_CLEAR || bx + gb.width < ax - LINE_CLEAR) continue;
      // Their boxes leave room: no need to look at the strokes.
      if (ay + ga.bottom - (by + gb.top) + LINE_CLEAR + 0.012 * (ax + ga.width) <= need) continue;
      const pbs = inkPoints(gb);
      for (const pa of inkPoints(ga)) {
        for (const pb of pbs) {
          if (Math.abs(ax + pa[0] - (bx + pb[0])) > LINE_CLEAR) continue;
          // Each line may tilt by up to 0.006 of its length (see the slope below): allow for both.
          need = Math.max(need, ay + pa[1] - (by + pb[1]) + LINE_CLEAR + 0.012 * (ax + pa[0]));
        }
      }
    }
  }
  return need;
}

/**
 * Lays out the writer's lines in their banked hand.
 *
 * Every letter is a glyph from the bank, moved and scaled as a whole: no point of a stroke
 * is redrawn. The writer's line breaks, word order, crossings-out and underlines are kept.
 * Joins (in a joined hand), crossing-out lines and underlines are the only ink that is not from the bank,
 * and the layout reports their share.
 */
export function layoutCard(lines: CardLine[], bank: Bank, options: Partial<LayoutOptions> = {}): CardLayout {
  const o: LayoutOptions = { ...DEFAULT_OPTIONS, ...options };
  const rng = mulberry32(o.seed);
  const pick = makePicker(rng);
  const missing = new Set<string>();
  const fallbacks = new Set<string>();
  const onFallback = o.accentFallback ? (ch: string) => fallbacks.add(ch) : undefined;
  // Runs from old words: their own random draws, so a bank without them lays out exactly as before.
  const runRng = mulberry32(o.seed ^ 0x5bd1e995);
  const used = new Map<string, number>();
  const runs: { w: string; from: number; to: number }[] = [];

  let wordsBefore = 0;
  const built: UnitLine[] = lines.map((line) => {
    const firstWord = wordsBefore;
    wordsBefore += line.words.length;
    const items: UnitItem[] = [];
    const paths: UnitPath[] = [];
    const words: UnitLine['words'] = [];
    let x = 0;
    line.words.forEach((word, wi) => {
      if (wi > 0) x += o.wordGap;
      const wordStart = x;
      const wordDy = (rng() - 0.5) * 2 * o.driftAmp;
      let prev: { piece: Piece; x: number } | null = null;
      const lack = (ch: string) => {
        missing.add(ch);
        x += prev ? o.letterGap + 0.6 : 0.6;
        prev = null;
      };
      const put = (piece: Piece, ch: string, run?: number) => {
        const joins = o.joined && prev !== null && isJoinable(prev.piece.ch) && isJoinable(ch);
        if (prev) x += joins ? o.letterGap * 0.5 : o.letterGap;
        // Letters taken from old joined writing keep their own joining strokes: the next letter starts
        // where the last one leaves off, as the pen went, instead of after its widest point.
        if (joins && prev && prev.piece.base.g.source === 'traced' && piece.base.g.source === 'traced') {
          const ex = looseEnd(prev.piece.base.g, 'exit');
          const en = looseEnd(piece.base.g, 'entry');
          if (ex && en) {
            const at = prev.x + prev.piece.base.dx + ex.p[0] + ABUT_GAP - (piece.base.dx + en.p[0]);
            x = Math.max(prev.x + Math.min(prev.piece.width, 0.25), at);
          }
        }
        for (const part of piece.parts) items.push({ part, x, ch, dy: wordDy, word: wi, nth: firstWord + wi, run });
        if (joins && prev) {
          const j = joinPath(prev.piece.base, prev.x, piece.base, x);
          if (j) paths.push({ kind: 'join', points: j.points.map((p) => [p[0], p[1] + wordDy]), ...(j.w ? { w: j.w } : {}), word: wi });
        }
        prev = { piece, x };
        x += piece.width;
      };
      const text = chars(word.text).map(handChar);
      if (!bank.hasWords) {
        for (const ch of text) {
          if (ch === ' ') {
            x += o.wordGap;
            prev = null;
            continue;
          }
          const piece = resolve(ch, bank, pick, onFallback);
          if (piece) put(piece, ch);
          else lack(ch);
        }
      } else {
        text.join('').split(' ').forEach((chunk, ci) => {
          if (ci > 0) {
            x += o.wordGap;
            prev = null;
          }
          const cs = chars(chunk);
          for (const seg of planWord(cs, bank, runRng, used)) {
            const ch = cs[seg.from];
            if (seg.missing) {
              lack(ch);
            } else if (!seg.run) {
              const piece = resolve(ch, bank, pick, onFallback);
              if (piece) put(piece, ch);
              else lack(ch);
            } else {
              // As the letters stand in the old word: each one where it was, beside the one before.
              const id = runs.length;
              const a = seg.run[0].origin!;
              runs.push({ w: a.w, from: a.i, to: a.i + seg.run.length });
              put(single(ch, seg.run[0]), ch, id);
              const x0 = prev!.x;
              let right = x;
              for (const g of seg.run.slice(1)) {
                const gx = x0 + g.origin!.x - a.x;
                const piece = single(g.ch, g);
                items.push({ part: piece.base, x: gx, ch: g.ch, dy: wordDy, word: wi, nth: firstWord + wi, run: id });
                prev = { piece, x: gx };
                right = Math.max(right, gx + g.width);
              }
              x = right;
            }
          }
        });
      }
      const wordEnd = x;
      if (word.crossed && wordEnd > wordStart) {
        const tilt = (rng() - 0.5) * 0.12;
        paths.push({
          kind: 'mark',
          word: wi,
          points: [
            [wordStart - 0.12, -0.45 + wordDy + tilt],
            [wordEnd + 0.12, -0.5 + wordDy - tilt],
          ],
        });
      }
      if (word.underlined && wordEnd > wordStart) {
        paths.push({
          kind: 'mark',
          word: wi,
          points: [
            [wordStart - 0.05, 0.35 + wordDy],
            [(wordStart + wordEnd) / 2, 0.38 + wordDy],
            [wordEnd + 0.05, 0.34 + wordDy],
          ],
        });
      }
      words.push({ start: wordStart, end: wordEnd });
    });
    return {
      items,
      paths,
      words,
      width: x,
      indent: Math.min(0.6, Math.max(0, line.indent ?? 0)),
      gapBefore: Math.max(0, Math.min(3, line.gapBefore ?? 0)),
    };
  });

  const contentW = o.widthMm - 2 * o.marginMm;
  const contentH = o.heightMm - 2 * o.marginMm;
  // The writer's own lines first. A line too long for comfortable letters wraps between words, at the
  // largest x-height where the wrapped lines fit the card.
  let unitLines = built;
  let s = fitSize(built, o);
  if (o.wrapBelowMm > 0 && s < Math.min(o.wrapBelowMm, o.maxXHeightMm)) {
    for (let target = o.maxXHeightMm; target > s + 0.01; target -= 0.05) {
      const wrapped = built.flatMap((l) => wrapLine(l, (contentW * (1 - l.indent)) / target));
      const fit = fitSize(wrapped, o);
      if (fit >= target - 1e-9) {
        unitLines = wrapped;
        s = fit;
        break;
      }
    }
  }
  const unitsHigh = unitsHighOf(unitLines, o);
  const overflow = s < o.minXHeightMm;

  const placed: PlacedGlyph[] = [];
  const placedRuns = new Map<number, PlacedRun>();
  const paths: InkPath[] = [];
  const inkMm: InkLengths = { written: 0, traced: 0, sample: 0, added: 0 };
  let realLength = 0;
  let otherLength = 0;
  // Short texts sit a little above the middle of the card, as people place them.
  const spare = Math.max(0, contentH - unitsHigh * s);
  let baseline = o.marginMm + spare * 0.3 + ASCENT * s;

  unitLines.forEach((l, li) => {
    if (li > 0) baseline += lineGap(unitLines[li - 1], l, o) * s;
    const left = o.marginMm + l.indent * contentW;
    const slope = (rng() - 0.5) * 0.012;
    const place = (ux: number, uy: number): number[] => [left + ux * s, baseline + (uy + slope * ux) * s];
    for (const it of l.items) {
      if (it.run !== undefined) {
        const r = runs[it.run];
        if (!placedRuns.has(it.run)) placedRuns.set(it.run, { ...r, first: placed.length, count: 0 });
        placedRuns.get(it.run)!.count += 1;
      }
      const gx = it.x + it.part.dx;
      const gy = it.part.dy + it.dy;
      const shiftY = slope * gx;
      placed.push({ glyphId: it.part.g.id, ch: it.ch, x: left + gx * s, y: baseline + (gy + shiftY) * s, s, word: it.nth });
      for (const stroke of it.part.g.strokes) {
        paths.push({
          kind: 'glyph',
          points: stroke.map((p) => [left + (gx + p[0]) * s, baseline + (gy + shiftY + p[1]) * s]),
          ...(stroke.length > 0 && stroke.every((p) => p.length === 3) ? { w: stroke.map((p) => p[2] * s) } : {}),
        });
      }
      const length = it.part.g.inkLength * s;
      inkMm[it.part.g.source] += length;
      const writer = it.part.g.sampleWriter;
      if (writer && !inkMm.sampleWriters?.includes(writer)) (inkMm.sampleWriters ??= []).push(writer);
      realLength += length;
    }
    for (const p of l.paths) {
      const pts = p.points.map((q) => place(q[0], q[1]));
      paths.push({ kind: p.kind, points: pts, ...(p.w ? { w: p.w.map((v) => v * s) } : {}) });
      otherLength += strokeLength(pts);
    }
  });

  const totalLength = realLength + otherLength;
  return {
    widthMm: o.widthMm,
    heightMm: o.heightMm,
    xHeightMm: s,
    penMm: o.penMm,
    placed,
    paths,
    ...(placedRuns.size > 0 ? { runs: [...placedRuns.values()] } : {}),
    missing: [...missing],
    fallbacks: [...fallbacks],
    overflow,
    realLength,
    totalLength,
    inkMm: { ...inkMm, added: otherLength },
    realShare: totalLength > 0 ? realLength / totalLength : 0,
    text: lines.map((l) => l.words.map((w) => w.text).join(' ')).join('\n'),
  };
}

/** Rounds a layout's numbers so it stores compactly (used when a card is approved). */
export function compactLayout(layout: CardLayout, decimals = 2): CardLayout {
  const f = 10 ** decimals;
  const r = (v: number) => Math.round(v * f) / f;
  return {
    ...layout,
    xHeightMm: r(layout.xHeightMm),
    realLength: r(layout.realLength),
    totalLength: r(layout.totalLength),
    realShare: Math.round(layout.realShare * 10000) / 10000,
    placed: layout.placed.map((p) => ({ ...p, x: r(p.x), y: r(p.y), s: Math.round(p.s * 1000) / 1000 })),
    paths: layout.paths.map((p) => ({ kind: p.kind, points: p.points.map((q) => [r(q[0]), r(q[1])]), ...(p.w ? { w: p.w.map(r) } : {}) })),
  };
}
