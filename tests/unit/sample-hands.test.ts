import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildHand, parseUji } from '../../scripts/build-sample-hands';
import { bounds } from '../../src/core';

const text = readFileSync(fileURLToPath(new URL('../fixtures/uji-excerpt.txt', import.meta.url)), 'utf8');

describe('UJI Pen Characters parsing', () => {
  const writers = parseUji(text);
  const samples = writers.get('UJI-W01')!;

  it('reads every sample of the excerpt with its strokes', () => {
    expect([...writers.keys()]).toEqual(['UJI-W01']);
    expect(samples.length).toBe(105);
    expect(samples.filter((s) => s.ch === 'a').map((s) => s.rep)).toEqual([1, 2]);
    expect(samples.find((s) => s.ch === 'é')!.strokes.length).toBe(2);
  });

  it('keeps raw coordinates as written', () => {
    const a = samples.find((s) => s.ch === 'a')!;
    expect(a.strokes[0][0]).toEqual([557, 844]);
  });
});

describe('buildHand', () => {
  const hand = buildHand('UJI-W01', parseUji(text).get('UJI-W01')!);
  const g = (ch: string) => hand.glyphs.filter((x) => x.ch === ch);

  it('puts small letters on the baseline with their top near the x-height line', () => {
    for (const ch of 'aceomnrsuvwxz') {
      for (const glyph of g(ch)) {
        expect(glyph.bottom).toBeCloseTo(0, 6);
        expect(glyph.top).toBeGreaterThan(-1.6);
        expect(glyph.top).toBeLessThan(-0.5);
      }
    }
  });

  it('hangs descenders below the baseline and lifts ascenders and capitals above the x-height', () => {
    for (const glyph of g('p')) expect(glyph.bottom).toBeGreaterThan(0.3);
    for (const glyph of g('l')) expect(glyph.top).toBeLessThan(-1.3);
    for (const glyph of g('A')) expect(glyph.top).toBeLessThan(-1.3);
  });

  it('keeps each stroke\'s shape: only one scale and one shift per glyph', () => {
    const raw = parseUji(text).get('UJI-W01')!.find((s) => s.ch === 'b')!;
    const built = g('b')[0];
    const rb = bounds(raw.strokes);
    const bb = bounds(built.strokes);
    const k = (bb.maxX - bb.minX) / (rb.maxX - rb.minX);
    expect((bb.maxY - bb.minY) / (rb.maxY - rb.minY)).toBeCloseTo(k, 2);
  });

  it('takes accent marks from the writer\'s own accented letters', () => {
    const acute = g('´');
    expect(acute.length).toBeGreaterThan(0);
    expect(acute.length).toBeLessThanOrEqual(4);
    for (const m of acute) {
      expect(m.bottom).toBeLessThan(-1);
      expect(m.note).toMatch(/stroke from [áéíóú]/);
    }
    expect(g('¨').length).toBeGreaterThan(0);
  });

  it('credits the data set and its licence', () => {
    expect(hand.licence).toBe('CC BY 4.0');
    expect(hand.source).toBe('https://doi.org/10.24432/C5FG8S');
    expect(hand.id).toBe('uji-w01');
  });
});
