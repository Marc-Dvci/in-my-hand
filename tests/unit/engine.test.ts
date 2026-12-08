import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bounds,
  chars,
  cubic,
  dedupe,
  endTangent,
  handChar,
  inkLength,
  isJoinable,
  layoutCard,
  layoutToPlotterSvg,
  layoutToSvg,
  linePlacement,
  linesFromTyped,
  measureWriting,
  mulberry32,
  normalizeCapture,
  orderForPlotter,
  pathsByKind,
  plainText,
  seedFrom,
  segmentLines,
  signatureHit,
  signatureWordsFor,
  smooth,
  smoothPathData,
  smoothSegments,
  strokeLength,
  toCardLines,
  transform,
  travel,
  withoutDot,
  type Stroke,
} from '../../src/core';
import { fixtureBank, glyph } from './helpers';

describe('geometry', () => {
  it('measures polylines', () => {
    expect(strokeLength([[0, 0], [3, 4]])).toBe(5);
    expect(inkLength([[[0, 0], [3, 4]], [[0, 0], [0, 2]]])).toBe(7);
    expect(strokeLength([[1, 1]])).toBe(0);
  });

  it('bounds every point and gives a zero box for no ink', () => {
    expect(bounds([[[1, 2], [3, -1]], [[0, 5]]])).toEqual({ minX: 0, minY: -1, maxX: 3, maxY: 5 });
    expect(bounds([])).toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0 });
  });

  it('drops near-duplicate points but keeps both ends', () => {
    const s: Stroke = [[0, 0], [0.001, 0], [0.5, 0], [0.501, 0], [1, 0]];
    expect(dedupe(s, 0.01)).toEqual([[0, 0], [0.5, 0], [1, 0]]);
    expect(dedupe([[0, 0], [0, 0]], 0.01)).toHaveLength(2);
  });

  it('transforms and samples curves through their end points', () => {
    expect(transform([[1, 2]], 2, 10, 20)).toEqual([[12, 24]]);
    const c = cubic([0, 0], [1, 0], [2, 0], [3, 0], 6);
    expect(c[0]).toEqual([0, 0]);
    expect(c[6]).toEqual([3, 0]);
    expect(endTangent([[0, 0], [2, 0]], true)).toEqual([1, 0]);
    expect(endTangent([[0, 0]], false)).toEqual([1, 0]);
  });

  it('smooths a polyline into a path that passes through every point', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: -50, max: 50 }), fc.integer({ min: -50, max: 50 })), { minLength: 3, maxLength: 20 }), (pts) => {
        const segs = smoothSegments(pts);
        expect(segs).toHaveLength(pts.length - 1);
        segs.forEach((s, i) => {
          expect(s[4]).toBeCloseTo(pts[i + 1][0], 9);
          expect(s[5]).toBeCloseTo(pts[i + 1][1], 9);
        });
        expect(smoothPathData(pts).startsWith(`M${pts[0][0]} ${pts[0][1]}`)).toBe(true);
      }),
    );
    expect(smoothPathData([])).toBe('');
    expect(smoothPathData([[1, 1]])).toContain('l0.01 0');
    expect(smoothPathData([[0, 0], [1, 1]])).toBe('M0 0L1 1');
    expect(smoothSegments([[0, 0]])).toEqual([]);
    expect(smoothSegments([[0, 0], [1, 1]])).toEqual([[0, 0, 1, 1, 1, 1]]);
  });
});

describe('normalizeCapture', () => {
  it('puts the baseline at 0, the x-height line at -1 and the first ink at x = 0', () => {
    const n = normalizeCapture([[[30, 100, 0, 0.5], [30, 60, 10, 0.5]], [[50, 100], [70, 100]]], { baselineY: 100, xHeightPx: 40 });
    expect(n.strokes[0]).toEqual([[0, 0], [0, -1]]);
    expect(n.strokes[1]).toEqual([[0.5, 0], [1, 0]]);
    expect(n.width).toBe(1);
    expect(n.top).toBe(-1);
    expect(n.bottom).toBe(0);
    expect(n.inkLength).toBeCloseTo(1.5, 9);
  });

  it('keeps a single tap as a tiny dot of ink', () => {
    expect(normalizeCapture([[[5, 5]]], { baselineY: 10, xHeightPx: 10 }).inkLength).toBe(0.02);
  });

  it('refuses empty strokes and a zero x-height', () => {
    expect(() => normalizeCapture([], { baselineY: 0, xHeightPx: 10 })).toThrow(/No ink/);
    expect(() => normalizeCapture([[[0, 0]]], { baselineY: 0, xHeightPx: 0 })).toThrow(/positive/);
  });

  it('removes only the dot of an i', () => {
    const i = glyph('7', 'i', [[[0, -1], [0, 0]], [[0, -1.6], [0.05, -1.55]]]);
    const dotless = withoutDot(i)!;
    expect(dotless.strokes).toHaveLength(1);
    expect(dotless.id).toBe('7~');
    expect(withoutDot(glyph('8', 'l', [[[0, -1.8], [0, 0]]]))).toBeNull();
  });
});

describe('line segmentation of shaky writing', () => {
  const wobble = (x0: number, y: number, n: number, amp: number, seed: number): Stroke => {
    const r = mulberry32(seed);
    return Array.from({ length: n }, (_, i) => [x0 + i * 3, y + (r() - 0.5) * amp + Math.sin(i) * 6]);
  };

  it('finds two lines of tremor writing and attaches dots to their line', () => {
    const strokes: Stroke[] = [wobble(10, 50, 30, 8, 1), wobble(120, 52, 30, 8, 2), wobble(10, 150, 30, 8, 3), [[40, 32], [41, 32]], [[60, 168], [61, 167]]];
    const lines = segmentLines(strokes);
    expect(lines).toHaveLength(2);
    expect(lines[0].strokes).toEqual([0, 1, 3]);
    expect(lines[1].strokes).toEqual([2, 4]);
  });

  it('follows micrographia: a line whose letters shrink stays one line', () => {
    const shrinking: Stroke[] = Array.from({ length: 8 }, (_, k) => {
      const h = 30 - k * 3;
      return [[20 + k * 30, 100], [25 + k * 30, 100 - h], [30 + k * 30, 100]];
    });
    expect(segmentLines(shrinking)).toHaveLength(1);
  });

  it('returns nothing for no ink', () => {
    expect(segmentLines([])).toEqual([]);
  });

  it('records indents and paragraph gaps', () => {
    const lines = [
      { strokes: [0], top: 0, bottom: 20, left: 10, right: 200 },
      { strokes: [1], top: 30, bottom: 50, left: 110, right: 200 },
      { strokes: [2], top: 130, bottom: 150, left: 10, right: 200 },
    ];
    const p = linePlacement(lines, 0, 500);
    expect(p[0]).toEqual({ indent: 0, gapBefore: 0 });
    expect(p[1].indent).toBe(0.2);
    expect(p[2].gapBefore).toBeGreaterThanOrEqual(1);
  });

  it('turns confirmed lines into card lines and back into text', () => {
    const cl = toCardLines([{ words: [{ text: ' Dear ' }, { text: '' }, { text: 'Emma,' }] }, { words: [] }], [{ indent: 0.1, gapBefore: 0 }]);
    expect(cl).toHaveLength(1);
    expect(plainText(cl)).toBe('Dear Emma,');
    expect(cl[0].indent).toBe(0.1);
  });

  it('reads typed text with crossed-out and underlined words and blank lines', () => {
    const lines = linesFromTyped('Dear ~Emmy~ Emma,\n\n_Happy_ birthday');
    expect(lines).toHaveLength(2);
    expect(lines[0].words[1]).toEqual({ text: 'Emmy', crossed: true, underlined: false });
    expect(lines[1].gapBefore).toBe(1);
    expect(lines[1].words[0].underlined).toBe(true);
  });
});

describe('writing measures for the practice record', () => {
  it('rates a smooth line steadier than a trembling one', () => {
    const steady: Stroke = Array.from({ length: 80 }, (_, i) => [i * 2, 100 + Math.sin(i / 10) * 20]);
    const r = mulberry32(4);
    const shaky: Stroke = steady.map((p) => [p[0] + (r() - 0.5) * 6, p[1] + (r() - 0.5) * 6]);
    const a = measureWriting([steady])!;
    const b = measureWriting([shaky])!;
    expect(a.steadiness).toBeGreaterThan(b.steadiness);
    expect(a.steadiness).toBeGreaterThan(0.9);
    expect(a.strokeCount).toBe(1);
  });

  it('reports the size of the writing in millimetres', () => {
    const tall: Stroke = [[0, 0], [5, 75.6], [10, 0]];
    expect(measureWriting([tall])!.xHeightMm).toBeCloseTo(10, 0);
  });

  it('has nothing to measure without strokes', () => {
    expect(measureWriting([[[1, 1]]])).toBeNull();
    expect(smooth([[0, 0], [1, 1]])).toHaveLength(2);
  });
});

describe('signature guard', () => {
  const words = ['Jean', 'Jean Martin', 'J.M.', 'JM'];

  it('finds the owner\'s name and initials as whole words, in any case', () => {
    expect(signatureHit('Love, jean', words)).toBe('Jean');
    expect(signatureHit('Bises, J.M.', words)).toBe('J.M.');
    expect(signatureHit('JM', words)).toBe('JM');
    expect(signatureHit('Jean Martin', words)).toBe('Jean');
  });

  it('leaves other words alone, including words that contain the name', () => {
    expect(signatureHit('Jeanne and Jeannot', words)).toBeNull();
    expect(signatureHit('Love, Grandpa', words)).toBeNull();
    expect(signatureHit('anything', ['', '  '])).toBeNull();
  });

  it('suggests the name, its parts and the initials', () => {
    expect(signatureWordsFor('Jean Martin')).toEqual(['Jean Martin', 'Jean', 'Martin', 'JM', 'J.M.']);
    expect(signatureWordsFor('')).toEqual([]);
    expect(signatureWordsFor('Jo')).toEqual(['Jo']);
  });
});

describe('output for print and plotters', () => {
  const layout = layoutCard([{ words: [{ text: 'hello' }, { text: 'world', crossed: true }] }], fixtureBank(), { seed: 1 });

  it('writes a true-size SVG in millimetres', () => {
    const svg = layoutToSvg(layout);
    expect(svg).toContain('width="148mm"');
    expect(svg).toContain('height="105mm"');
    expect(svg).toContain('viewBox="0 0 148 105"');
    expect(layoutToSvg(layout, { background: null })).not.toContain('<rect');
    const d = pathsByKind(layout);
    expect(d.glyph.length).toBeGreaterThan(0);
    expect(d.mark.length).toBeGreaterThan(0);
  });

  it('writes one single-line path per stroke for a plotter, with no fill', () => {
    const svg = layoutToPlotterSvg(layout);
    expect(svg.match(/<path /g)).toHaveLength(layout.paths.length);
    expect(svg).toContain('fill="none"');
    expect(svg).toContain('width="148mm"');
  });

  it('orders strokes to cut pen-up travel, never reversing a written stroke', () => {
    const ordered = orderForPlotter(layout.paths);
    expect(ordered).toHaveLength(layout.paths.length);
    expect(travel(ordered)).toBeLessThanOrEqual(travel(layout.paths) + 1e-9);
    const written = new Set(layout.paths.filter((p) => p.kind === 'glyph').map((p) => JSON.stringify(p.points)));
    for (const p of ordered.filter((q) => q.kind === 'glyph')) expect(written.has(JSON.stringify(p.points))).toBe(true);
  });

  it('may reverse a mark when that saves travel', () => {
    const paths = orderForPlotter([
      { kind: 'mark', points: [[10, 0], [0, 0]] },
      { kind: 'glyph', points: [[20, 0], [21, 0]] },
    ]);
    expect(paths[0].points[0]).toEqual([0, 0]);
  });
});

describe('characters and seeds', () => {
  it('splits text into characters with accents composed', () => {
    expect(chars('été')).toEqual(['é', 't', 'é']);
    expect(handChar('’')).toBe("'");
    expect(handChar('“')).toBe('"');
    expect(handChar('—')).toBe('-');
    expect(handChar('a')).toBe('a');
    expect(isJoinable('é')).toBe(true);
    expect(isJoinable('A')).toBe(false);
  });

  it('derives stable seeds and random sequences', () => {
    expect(seedFrom('abc')).toBe(seedFrom('abc'));
    expect(seedFrom('abc')).not.toBe(seedFrom('abd'));
    const a = mulberry32(1);
    const b = mulberry32(1);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});
