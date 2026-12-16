import { BANK_SECTIONS, brushPathData, chars, normalizeCapture, type GlyphOrigin, type NormalizedGlyph } from '../core';
import type { LiftedLetter, LiftResult } from '../core/lift';
import { loadImage } from './ink';

/** The longest side the letter finder works at: enough for small writing, light enough for a phone. */
const MAX_SIDE = 2400;

export interface Found {
  result: LiftResult;
  image: HTMLImageElement;
  /** Finder pixels per photo pixel. */
  scale: number;
  ms: number;
}

/** Finds the letters of the transcript in the photo's ink, in a worker. */
export async function findLetters(src: string, lines: string[]): Promise<Found> {
  const image = await loadImage(src);
  const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.round(image.naturalWidth * scale);
  const height = Math.round(image.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data;
  const started = performance.now();
  const worker = new Worker(new URL('./liftWorker.ts', import.meta.url), { type: 'module' });
  try {
    const result = await new Promise<LiftResult>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<{ ok: true; result: LiftResult } | { ok: false; message: string }>) =>
        e.data.ok ? resolve(e.data.result) : reject(new Error(e.data.message));
      worker.onerror = (e) => reject(new Error(e.message || 'The letter finder stopped'));
      worker.postMessage({ width, height, data, lines }, [data.buffer]);
    });
    return { result, image, scale, ms: performance.now() - started };
  } finally {
    worker.terminate();
  }
}

const ORDER = BANK_SECTIONS.flatMap((s) => s.chars);

export interface FoundGroup {
  ch: string;
  /** Best first, at most four. */
  letters: LiftedLetter[];
}

/**
 * Groups the found letters by character, in the bank's order, best first, and selects the ones worth
 * keeping: the best of each character when it fits well, and a second variant when it fits as well.
 */
export function chooseLetters(letters: LiftedLetter[], rareMin = 0.92): { groups: FoundGroup[]; picked: Set<LiftedLetter> } {
  const by = new Map<string, LiftedLetter[]>();
  for (const l of letters) {
    if (!ORDER.includes(l.ch) || !usable(l)) continue;
    by.set(l.ch, [...(by.get(l.ch) ?? []), l]);
  }
  const groups: FoundGroup[] = [];
  const picked = new Set<LiftedLetter>();
  for (const ch of ORDER) {
    const list = by.get(ch);
    if (!list) continue;
    list.sort((a, b) => b.score - a.score);
    const top = list.slice(0, 4);
    groups.push({ ch, letters: top });
    // Capitals and figures come once or twice in a letter, often flourished into the next letter:
    // they are offered, and selected only when the cut fits very well.
    const rare = !/[a-z]/.test(ch);
    if (top[0].score >= (rare ? rareMin : 0.45)) picked.add(top[0]);
    if (!rare && top[1] && top[1].score >= 0.75 && top[1].score >= top[0].score * 0.9) picked.add(top[1]);
  }
  return { groups, picked };
}

export interface WordLetter {
  letter: LiftedLetter;
  n: NormalizedGlyph;
  origin: GlyphOrigin;
}

/**
 * Every letter of every word found, as it stands in its word: the ink with its own joins, and where it starts
 * from the start of the word. A card writes these only beside their own neighbours (a whole word, or part of
 * one), so the joins between them are the writer's. `page` names the photo, so words of two photos stay apart.
 */
export function wordLetters(result: LiftResult, page: string | number, minFit = 0.55): WordLetter[] {
  const byWord = new Map<string, LiftedLetter[]>();
  for (const l of result.letters) {
    const key = `${page}.${l.line}.${l.wordIndex}`;
    byWord.set(key, [...(byWord.get(key) ?? []), l]);
  }
  const out: WordLetter[] = [];
  for (const [w, letters] of byWord) {
    const word = result.lines[letters[0].line - 1]?.words.find((x) => x.index === letters[0].wordIndex);
    // A word written whole on a card must be that word: a good cut, and the width the hand gives those letters.
    if (!word || word.fit < minFit || word.size < 0.7 || word.size > 1.45) continue;
    const xh = letters[0].guides.xHeightPx;
    const startOf = (l: LiftedLetter) => Math.min(...l.whole.flatMap((s) => s.map((p) => p[0])));
    const x0 = Math.min(...letters.map(startOf));
    const n = chars(letters[0].word).length;
    for (const l of letters) {
      const g = normalizeCapture(l.whole, l.guides);
      if (g.inkLength <= 0.05 || g.width > 8) continue;
      // A full stop or comma stands on the line; a mark that floats is something else.
      if (/[.,]/.test(l.ch) && (g.top < -0.7 || g.bottom < -0.25)) continue;
      out.push({
        letter: l,
        n: g,
        origin: { w, i: l.index, n, x: Math.round(((startOf(l) - x0) / xh) * 1000) / 1000, q: Math.round(l.score * 100) / 100 },
      });
    }
  }
  return out;
}

/** A letter the bank can hold: some ink, a sensible size, not a tangle. */
function usable(l: LiftedLetter): boolean {
  const n = normalized(l);
  return n.inkLength > 0.3 && n.width < 6 && n.top > -4.5 && n.bottom < 3.5 && l.strokes.length <= 12;
}

const cache = new WeakMap<LiftedLetter, NormalizedGlyph>();
/** The letter in bank units (x-heights from its own baseline), as `normalizeCapture` stores captures. */
export function normalized(l: LiftedLetter): NormalizedGlyph {
  let n = cache.get(l);
  if (!n) {
    n = normalizeCapture(l.strokes, l.guides);
    cache.set(l, n);
  }
  return n;
}

/** Draws one found letter: the photo around it, and the path the finder followed over its ink. */
export function drawFound(canvas: HTMLCanvasElement, found: Found, l: LiftedLetter, ink = '#1f4fc4'): void {
  const xh = l.guides.xHeightPx;
  const pad = xh * 0.45;
  const x0 = l.box[0] - pad;
  const y0 = l.guides.baselineY - xh * 2.3;
  const x1 = l.box[2] + pad;
  const y1 = l.guides.baselineY + xh * 1.3;
  const side = Math.max(x1 - x0, y1 - y0);
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const W = canvas.width;
  const H = canvas.height;
  const k = Math.min(W, H) / side;
  const ctx = canvas.getContext('2d')!;
  ctx.save();
  ctx.fillStyle = '#fbf8f1';
  ctx.fillRect(0, 0, W, H);
  const s = found.scale;
  ctx.globalAlpha = 0.55;
  ctx.drawImage(found.image, (cx - side / 2) / s, (cy - side / 2) / s, side / s, side / s, 0, 0, W, H);
  ctx.globalAlpha = 1;
  ctx.fillStyle = ink;
  for (const st of l.strokes)
    ctx.fill(new Path2D(brushPathData(st.map((p) => [(p[0] - cx + side / 2) * k, (p[1] - cy + side / 2) * k]), st.map((p) => Math.max(1.4, (p[2] ?? found.result.penPx) * k * 0.9)))));
  ctx.restore();
}
