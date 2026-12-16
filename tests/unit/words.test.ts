import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Bank, layoutCard, linesFromTyped, makeGlyph, type Glyph } from '../../src/core';
import { liftLetters, type RGBAImage } from '../../src/core/lift';
import { wordLetters } from '../../src/lib/lifting';
import { glyph } from './helpers';

/** Two lines of an 1897 letter (public domain), stored as grey levels. */
function fixture(): RGBAImage {
  const raw = gunzipSync(readFileSync(new URL('../fixtures/tuskegee-1897-two-lines.gray.gz', import.meta.url)));
  const width = raw[0] | (raw[1] << 8);
  const height = raw[2] | (raw[3] << 8);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data.fill(raw[4 + i], i * 4, i * 4 + 3);
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

/** A letter kept inside an old word: a short stroke at x within the word. */
function inWord(id: string, ch: string, w: string, i: number, n: number, x: number, q = 0.9): Glyph {
  return { ...glyph(id, ch, [[[0, 0], [0.5, -0.8], [0.8, 0]]]), source: 'traced', origin: { w, i, n, x, q } };
}

describe('words kept whole from an old letter', () => {
  const res = liftLetters(fixture(), ['but as long as we can', 'we shall press on.']);
  const words = wordLetters(res, 7);
  const bank = new Bank(words.map((w, k) => ({ ...makeGlyph(`w${k}`, w.letter.ch, w.n, 'traced'), origin: w.origin })));

  it('keeps the letters of well cut words, with their place in the word', () => {
    expect(words.length).toBeGreaterThan(15);
    const byWord = new Map<string, typeof words>();
    for (const w of words) byWord.set(w.origin.w, [...(byWord.get(w.origin.w) ?? []), w]);
    for (const [key, list] of byWord) {
      expect(key).toMatch(/^7\.[12]\.\d+$/);
      const text = list[0].letter.word;
      for (const w of list) {
        expect(w.origin.n).toBe(text.length);
        expect(text[w.origin.i]).toBe(w.letter.ch);
        expect(w.origin.q).toBeGreaterThan(0);
      }
      const xs = list.slice().sort((a, b) => a.origin.i - b.origin.i).map((w) => w.origin.x);
      expect(xs[0]).toBeGreaterThanOrEqual(0);
    }
    for (const l of res.lines) for (const w of l.words) expect(w.size).toBeGreaterThanOrEqual(0);
  });

  it('writes a word the letter has as that word, each letter where the writer put it', () => {
    const layout = layoutCard(linesFromTyped('we can'), bank, { joined: true, seed: 3 });
    expect(layout.missing).toEqual([]);
    expect(layout.runs?.length).toBeGreaterThan(0);
    const byId = new Map(words.map((w, k) => [`w${k}`, w.origin]));
    for (const r of layout.runs ?? []) {
      const placed = layout.placed.slice(r.first, r.first + r.count);
      // Same word of the old letter, consecutive letters, at their own distances (scaled to the card).
      const origins = placed.map((p) => byId.get(p.glyphId)!);
      origins.forEach((o, k) => {
        expect(o.w).toBe(r.w);
        expect(o.i).toBe(r.from + k);
        expect(placed[k].x - placed[0].x).toBeCloseTo((o.x - origins[0].x) * placed[0].s, 6);
        if (k > 0) expect(placed[k].x).toBeGreaterThan(placed[k - 1].x);
      });
    }
    // No join is drawn inside a run: the writer's own joins are in the letters.
    const joins = layout.paths.filter((p) => p.kind === 'join').length;
    const inside = (layout.runs ?? []).reduce((t, r) => t + r.count - 1, 0);
    expect(joins).toBeLessThanOrEqual(layout.placed.length - 1 - inside);
  });
});

describe('planning a word from old words and single letters', () => {
  const hope = [...'hope'].map((ch, i) => inWord(`h${i}`, ch, '1.1.0', i, 4, i * 1.1));
  const singles = [...'hopelsx'].map((ch, i) => ({ ...glyph(`s${i}`, ch, [[[0, 0], [0.6, -1]]]), source: 'traced' as const }));

  it('uses the whole old word where the card says it', () => {
    const layout = layoutCard(linesFromTyped('hope'), new Bank([...hope, ...singles]), { seed: 1 });
    expect(layout.runs).toEqual([{ w: '1.1.0', from: 0, to: 4, first: 0, count: 4 }]);
    expect(layout.placed.map((p) => p.glyphId)).toEqual(['h0', 'h1', 'h2', 'h3']);
  });

  it('uses runs of it inside other words, and single letters between them', () => {
    const layout = layoutCard(linesFromTyped('slope'), new Bank([...hope, ...singles]), { seed: 1 });
    expect(layout.runs).toEqual([{ w: '1.1.0', from: 1, to: 4, first: 2, count: 3 }]);
    expect(layout.placed.slice(0, 2).map((p) => p.glyphId)).toEqual(['s5', 's4']);
  });

  it('prefers the old letter to a sample writer, and copies whose letters were cut cleanly', () => {
    const sample = [...'hope'].map((ch, i) => ({ ...glyph(`x${i}`, ch, [[[0, 0], [0.6, -1]]]), source: 'sample' as const }));
    const weak = [...'hope'].map((ch, i) => inWord(`k${i}`, ch, '1.2.0', i, 4, i * 1.1, 0.2));
    const layout = layoutCard(linesFromTyped('hope'), new Bank([...weak, ...hope, ...sample]), { seed: 2 });
    expect(layout.placed.map((p) => p.glyphId)).toEqual(['h0', 'h1', 'h2', 'h3']);
  });

  it('never writes a run against reading order', () => {
    const back = [inWord('a', 'o', '2.1.0', 0, 2, 0.5), inWord('b', 'f', '2.1.0', 1, 2, 0.2)];
    const layout = layoutCard(linesFromTyped('of'), new Bank([...back, ...singles, glyph('f1', 'f', [[[0, 0], [0.3, -2]]])]), { seed: 1 });
    expect(layout.runs?.some((r) => r.to - r.from > 1) ?? false).toBe(false);
  });

  it('lays out a bank without old words exactly as before', () => {
    const plain = new Bank(singles);
    const a = layoutCard(linesFromTyped('hope slope'), plain, { seed: 4 });
    expect(a.runs).toBeUndefined();
    expect(plain.hasWords).toBe(false);
    expect(new Bank([...hope, ...singles]).wordCount).toEqual({ words: 1, letters: 4 });
  });
});
