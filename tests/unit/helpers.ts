import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildHand, parseUji } from '../../scripts/build-sample-hands';
import { Bank, type Glyph, type Stroke } from '../../src/core';

/** A real writer's bank, built from the committed UJI excerpt (writer W01, two repetitions). */
export function fixtureGlyphs(): Glyph[] {
  const text = readFileSync(fileURLToPath(new URL('../fixtures/uji-excerpt.txt', import.meta.url)), 'utf8');
  const [, samples] = [...parseUji(text)][0];
  const hand = buildHand('UJI-W01', samples);
  return hand.glyphs.map((g, i) => ({ ...g, id: String(i + 1), source: 'sample' as const }));
}

export function fixtureBank(): Bank {
  return new Bank(fixtureGlyphs());
}

/** A glyph from explicit strokes, for tests that need exact geometry. */
export function glyph(id: string, ch: string, strokes: Stroke[]): Glyph {
  let minY = Infinity;
  let maxY = -Infinity;
  let maxX = 0;
  let len = 0;
  for (const s of strokes) {
    s.forEach((p, i) => {
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
      maxX = Math.max(maxX, p[0]);
      if (i > 0) len += Math.hypot(p[0] - s[i - 1][0], p[1] - s[i - 1][1]);
    });
  }
  return { id, ch, strokes, width: maxX, top: minY, bottom: maxY, inkLength: len, source: 'written' };
}
