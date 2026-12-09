import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Bank, compactLayout, layoutCard, linesFromTyped, strokeLength, type CardLine } from '../../src/core';
import { fixtureBank, fixtureGlyphs, glyph } from './helpers';

const line = (text: string, extra: Partial<CardLine> = {}): CardLine => ({ words: text.split(' ').map((t) => ({ text: t })), ...extra });

describe('layoutCard keeps every stroke the person wrote', () => {
  const bank = fixtureBank();
  const byId = new Map(fixtureGlyphs().map((g) => [g.id, g]));
  const letters = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQR'];

  it('places each banked stroke as a scaled and moved copy, point for point', () => {
    fc.assert(
      fc.property(fc.array(fc.array(fc.constantFrom(...letters), { minLength: 1, maxLength: 8 }), { minLength: 1, maxLength: 6 }), fc.integer({ min: 1, max: 1e6 }), (words, seed) => {
        const layout = layoutCard([{ words: words.map((w) => ({ text: w.join('') })) }], bank, { seed });
        const glyphPaths = layout.paths.filter((p) => p.kind === 'glyph');
        let k = 0;
        for (const placed of layout.placed) {
          const g = byId.get(placed.glyphId)!;
          for (const stroke of g.strokes) {
            const out = glyphPaths[k++].points;
            expect(out).toHaveLength(stroke.length);
            stroke.forEach((p, i) => {
              expect(out[i][0]).toBeCloseTo(placed.x + p[0] * placed.s, 6);
              expect(out[i][1]).toBeCloseTo(placed.y + p[1] * placed.s, 6);
            });
          }
        }
        expect(k).toBe(glyphPaths.length);
      }),
      { numRuns: 60 },
    );
  });

  it('reports a full own-stroke share for a print hand with no marks', () => {
    const layout = layoutCard([line('hello Lea'), line('see you soon')], bank, { seed: 3 });
    expect(layout.realShare).toBe(1);
    expect(layout.realLength).toBeCloseTo(layout.totalLength, 9);
  });

  it('counts a crossing-out line as ink that is not the person\'s strokes', () => {
    const layout = layoutCard([{ words: [{ text: 'dear' }, { text: 'deer', crossed: true }, { text: 'friend' }] }], bank, { seed: 3 });
    const marks = layout.paths.filter((p) => p.kind === 'mark');
    expect(marks).toHaveLength(1);
    const markLength = strokeLength(marks[0].points);
    expect(layout.totalLength - layout.realLength).toBeCloseTo(markLength, 6);
    expect(layout.realShare).toBeLessThan(1);
    expect(layout.realShare).toBeGreaterThan(0.9);
  });

  it('draws an underline as a mark under the word', () => {
    const layout = layoutCard([{ words: [{ text: 'very', underlined: true }] }], bank, { seed: 1 });
    expect(layout.paths.filter((p) => p.kind === 'mark')).toHaveLength(1);
  });

  it('keeps the writer\'s line breaks: one baseline per line, in order', () => {
    const layout = layoutCard([line('one'), line('two'), line('three')], bank, { seed: 9, driftAmp: 0 });
    const firstOfLine = (ch: string) => layout.placed.find((p) => p.ch === ch)!;
    const y1 = firstOfLine('o').y;
    const y2 = firstOfLine('w').y;
    const y3 = firstOfLine('h').y;
    expect(y2).toBeGreaterThan(y1);
    expect(y3).toBeGreaterThan(y2);
    expect(layout.text).toBe('one\ntwo\nthree');
  });

  it('adds the blank space the writer left between lines', () => {
    const tight = layoutCard([line('ab'), line('cd')], bank, { seed: 1, driftAmp: 0 });
    const gap = layoutCard([line('ab'), line('cd', { gapBefore: 1 })], bank, { seed: 1, driftAmp: 0 });
    const dy = (l: typeof tight) => l.placed.find((p) => p.ch === 'c')!.y - l.placed.find((p) => p.ch === 'a')!.y;
    expect(dy(gap) / gap.xHeightMm).toBeGreaterThan((dy(tight) / tight.xHeightMm) * 1.8);
  });

  it('indents a line the writer indented', () => {
    const plain = layoutCard([line('ab'), line('cd')], bank, { seed: 1 });
    const indented = layoutCard([line('ab'), line('cd', { indent: 0.3 })], bank, { seed: 1 });
    const x = (l: typeof plain) => l.placed.find((p) => p.ch === 'c')!.x;
    expect(x(indented) - x(plain)).toBeCloseTo(0.3 * (148 - 24), 1);
  });

  it('gives the same card for the same seed and words', () => {
    const a = layoutCard([line('the same words')], bank, { seed: 42 });
    const b = layoutCard([line('the same words')], bank, { seed: 42 });
    expect(a).toEqual(b);
  });

  it('alternates between versions of a repeated letter', () => {
    const layout = layoutCard([line('eeeeeeee')], bank, { seed: 5 });
    const ids = layout.placed.map((p) => p.glyphId);
    for (let i = 1; i < ids.length; i += 1) expect(ids[i]).not.toBe(ids[i - 1]);
  });

  it('keeps all ink inside the card', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...letters, ' '), { minLength: 1, maxLength: 60 }), (cs) => {
        const text = cs.join('').trim() || 'a';
        const layout = layoutCard(linesFromTyped(text), bank, { seed: 2 });
        for (const p of layout.paths) {
          for (const [x, y] of p.points) {
            expect(x).toBeGreaterThanOrEqual(layout.widthMm * 0.05);
            expect(x).toBeLessThanOrEqual(layout.widthMm * 0.95);
            expect(y).toBeGreaterThanOrEqual(0);
            expect(y).toBeLessThanOrEqual(layout.heightMm);
          }
        }
      }),
      { numRuns: 40 },
    );
  });

  it('wraps a long line between words so the letters keep a comfortable size', () => {
    const long = [line('a long line of words that runs much wider than the card itself')];
    const kept = layoutCard(long, bank, { seed: 3 });
    const wrapped = layoutCard(long, bank, { seed: 3, wrapBelowMm: 3 });
    expect(kept.xHeightMm).toBeLessThan(3);
    expect(wrapped.xHeightMm).toBeGreaterThanOrEqual(3);
    const baselines = new Set(wrapped.placed.map((p) => Math.round(p.y / wrapped.xHeightMm)));
    expect(baselines.size).toBeGreaterThan(1);
    expect(wrapped.text).toBe(kept.text);
  });

  it('wraps only between words and keeps each word on one baseline', () => {
    fc.assert(
      fc.property(fc.array(fc.array(fc.constantFrom(...letters), { minLength: 1, maxLength: 7 }), { minLength: 4, maxLength: 16 }), fc.integer({ min: 1, max: 1e6 }), (ws, seed) => {
        const words = ws.map((w) => w.join(''));
        const layout = layoutCard([line(words.join(' '))], bank, { seed, wrapBelowMm: 3.5, driftAmp: 0 });
        expect(layout.placed.map((p) => p.ch).join('')).toBe(words.join(''));
        let i = 0;
        for (const w of words) {
          const ys = layout.placed.slice(i, i + w.length).map((p) => p.y);
          expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(layout.xHeightMm * 0.2);
          i += w.length;
        }
      }),
      { numRuns: 40 },
    );
  });

  it('keeps the lines as the writer broke them when they already fit', () => {
    const short = [line('one'), line('two')];
    expect(layoutCard(short, bank, { seed: 4, wrapBelowMm: 3 })).toEqual(layoutCard(short, bank, { seed: 4 }));
  });

  it('leaves room where a tall letter stands under a descender, and only there', () => {
    // A long f (3.7 x-heights tall, as some writers make it) and a y with a long tail.
    const tall = new Bank([
      glyph('f', 'f', [[[0.5, 0], [0.5, -3.7], [1, -3.6]]]),
      glyph('y', 'y', [[[0, -1], [0.5, 0], [1, -1]], [[0.5, 0], [0.4, 1.3]]]),
      glyph('a', 'a', [[[0, -1], [1, -1], [1, 0], [0, 0]]]),
    ]);
    const opts = { seed: 4, driftAmp: 0, widthMm: 148, heightMm: 105 };
    const yf = layoutCard([line('y'), line('f')], tall, opts);
    const yPts = yf.paths[0].points.concat(yf.paths[1].points);
    const fPts = yf.paths[2].points;
    const lowestY = Math.max(...yPts.map((q) => q[1]));
    const highestF = Math.min(...fPts.map((q) => q[1]));
    expect(highestF).toBeGreaterThan(lowestY);
    // Plain letters keep the usual spacing.
    const aa = layoutCard([line('a'), line('a')], tall, opts);
    expect(aa.placed[1].y - aa.placed[0].y).toBeCloseTo(3.3 * aa.xHeightMm, 1);
    // With nothing above it, the f still stays below the line above.
    const apart = layoutCard([line('y'), line('aaaaaaaa f')], tall, opts);
    const f = apart.placed[apart.placed.length - 1];
    expect(f.y + -3.7 * f.s).toBeGreaterThan(apart.placed[0].y);
    // A short y over a's keeps the usual spacing.
    const low = layoutCard([line('y'), line('aaaaaaaa')], tall, opts);
    expect(low.placed[1].y - low.placed[0].y).toBeCloseTo(3.3 * low.xHeightMm, 1);
  });

  it('never lets the strokes of two lines touch', () => {
    const real = fixtureBank();
    const tallAndLow = [...'fghjklpqybdtFGJQY'].filter((c) => real.variants(c).length > 0);
    expect(tallAndLow.length).toBeGreaterThan(8);
    fc.assert(
      fc.property(fc.array(fc.array(fc.constantFrom(...tallAndLow), { minLength: 1, maxLength: 6 }), { minLength: 2, maxLength: 4 }), fc.integer({ min: 1, max: 1e6 }), (rows, seed) => {
        const layout = layoutCard(rows.map((r) => line(r.join(''))), real, { seed, driftAmp: 0 });
        // Which line each glyph path is on: each line holds one word of rows[i].length letters.
        const byLine: number[][][] = rows.map(() => []);
        let k = 0;
        const glyphPaths = layout.paths.filter((p) => p.kind === 'glyph');
        let lineIdx = 0;
        let count = 0;
        for (const placed of layout.placed) {
          const n = real.variants(placed.ch).find((g) => g.id === placed.glyphId)!.strokes.length;
          for (let j = 0; j < n; j += 1) byLine[lineIdx].push(...glyphPaths[k++].points);
          count += 1;
          if (count === rows[lineIdx].length) {
            lineIdx += 1;
            count = 0;
          }
        }
        for (let li = 1; li < rows.length; li += 1) {
          for (const p of byLine[li]) {
            for (const q of byLine[li - 1]) {
              if (Math.abs(p[0] - q[0]) < 0.1 * layout.xHeightMm) expect(p[1]).toBeGreaterThan(q[1]);
            }
          }
        }
      }),
      { numRuns: 40 },
    );
  });

  it('flags a text too long for the card instead of shrinking it unreadably', () => {
    const long = Array.from({ length: 30 }, () => line('a long line of words here')).slice();
    expect(layoutCard(long, bank, { seed: 1 }).overflow).toBe(true);
    expect(layoutCard([line('short')], bank, { seed: 1 }).overflow).toBe(false);
  });
});

describe('characters the bank cannot write', () => {
  const bank = fixtureBank();

  it('reports missing characters and leaves a gap instead of inventing them', () => {
    const layout = layoutCard([line('a§b')], bank, { seed: 1 });
    expect(layout.missing).toEqual(['§']);
    expect(layout.placed.map((p) => p.ch)).toEqual(['a', 'b']);
  });

  it('builds é from the writer\'s e and their own accent stroke', () => {
    const accent = fixtureGlyphs().some((g) => g.ch === '´');
    expect(accent).toBe(true);
    const layout = layoutCard([line('è é')], new Bank(fixtureGlyphs().filter((g) => g.ch !== 'é')), { seed: 1, accentFallback: true });
    expect(layout.missing).toEqual([]);
    const placedChars = layout.placed.map((p) => p.ch);
    expect(placedChars.filter((c) => c === 'é')).toHaveLength(2);
    expect(layout.fallbacks).toEqual(['è']);
  });

  it('does not fall back on a bare letter unless asked', () => {
    const layout = layoutCard([line('è')], fixtureBank(), { seed: 1 });
    expect(layout.missing).toEqual(['è']);
    expect(layout.fallbacks).toEqual([]);
  });

  it('writes î from a dotless i and a circumflex', () => {
    const i = glyph('1', 'i', [
      [
        [0, -1],
        [0, 0],
      ],
      [
        [0, -1.6],
        [0.05, -1.55],
      ],
    ]);
    const hat = glyph('2', '^', [
      [
        [0, -1.3],
        [0.2, -1.6],
        [0.4, -1.3],
      ],
    ]);
    const layout = layoutCard([line('î')], new Bank([i, hat]), { seed: 1 });
    expect(layout.missing).toEqual([]);
    expect(layout.paths.filter((p) => p.kind === 'glyph')).toHaveLength(2);
  });

  it('writes œ as the writer\'s o and e', () => {
    const layout = layoutCard([line('cœur')], fixtureBank(), { seed: 1 });
    expect(layout.missing).toEqual([]);
  });
});

describe('joined hands', () => {
  const a = glyph('1', 'a', [
    [
      [0, -0.2],
      [0.3, -1],
      [0.6, -0.1],
      [0.8, 0],
    ],
  ]);
  const n = glyph('2', 'n', [
    [
      [0, 0],
      [0.2, -1],
      [0.5, -0.9],
      [0.7, 0],
    ],
  ]);
  const bank = new Bank([a, n]);

  it('joins neighbouring small letters with short connecting strokes', () => {
    const layout = layoutCard([line('anna')], bank, { seed: 1, joined: true });
    expect(layout.paths.filter((p) => p.kind === 'join').length).toBe(3);
    expect(layout.realShare).toBeLessThan(1);
    expect(layout.realShare).toBeGreaterThan(0.75);
  });

  it('does not join across words', () => {
    const layout = layoutCard([line('an na')], bank, { seed: 1, joined: true });
    expect(layout.paths.filter((p) => p.kind === 'join').length).toBe(2);
  });

  it('draws no join in a print hand', () => {
    const layout = layoutCard([line('anna')], bank, { seed: 1 });
    expect(layout.paths.filter((p) => p.kind === 'join')).toHaveLength(0);
  });
});

describe('compactLayout', () => {
  it('rounds coordinates to hundredths of a millimetre and keeps the share', () => {
    const layout = layoutCard([line('hello')], fixtureBank(), { seed: 1 });
    const c = compactLayout(layout);
    for (const p of c.paths) for (const [x, y] of p.points) expect([x * 100, y * 100].every((v) => Math.abs(v - Math.round(v)) < 1e-6)).toBe(true);
    expect(c.realShare).toBeCloseTo(layout.realShare, 4);
    expect(c.paths).toHaveLength(layout.paths.length);
  });
});

describe('Bank', () => {
  it('knows which characters it can write, directly or composed', () => {
    const bank = fixtureBank();
    expect(bank.canWrite('a')).toBe(true);
    expect(bank.canWrite(' ')).toBe(true);
    expect(bank.canWrite('ü')).toBe(true);
    expect(bank.canWrite('ë')).toBe(true);
    expect(bank.canWrite('ç')).toBe(false);
    expect(bank.canWrite('œ')).toBe(true);
    expect(bank.size).toBeGreaterThan(100);
    expect(bank.characters).toContain('A');
  });
});
