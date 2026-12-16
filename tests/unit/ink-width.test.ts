import { describe, expect, it } from 'vitest';
import {
  Bank,
  brush,
  brushPathData,
  compactLayout,
  inkWidths,
  INKS,
  layoutCard,
  layoutToPlotterSvg,
  layoutToSvg,
  linesFromTyped,
  makeGlyph,
  normalizeCapture,
  pathsByKind,
  shapesByKind,
  strokesShape,
  THINNEST_MM,
  type Stroke,
} from '../../src/core';
import { renderCard } from '../../src/lib/cards';

const area = (poly: number[][]) => poly.reduce((t, p, i) => {
  const q = poly[(i + 1) % poly.length];
  return t + p[0] * q[1] - q[0] * p[1];
}, 0) / 2;

/** Whether a point lies in the union of polygons wound the same way. */
const inside = (polys: number[][][], x: number, y: number) =>
  polys.some((poly) => {
    let wind = 0;
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length];
      const left = (q[0] - p[0]) * (y - p[1]) - (x - p[0]) * (q[1] - p[1]);
      if (p[1] <= y && q[1] > y && left > 0) wind += 1;
      if (p[1] > y && q[1] <= y && left < 0) wind -= 1;
    });
    return wind !== 0;
  });

describe('brush: ink of changing width', () => {
  const line: Stroke = [[0, 0], [5, 0], [10, 0]];

  it('is as wide as the ink at each point of the stroke', () => {
    const polys = brush(line, [2, 4, 1]);
    for (const [x, half] of [[5, 2], [2.5, 1.5], [7.5, 1.25]]) {
      expect(inside(polys, x, half - 0.12)).toBe(true);
      expect(inside(polys, x, -half + 0.12)).toBe(true);
      expect(inside(polys, x, half + 0.12)).toBe(false);
    }
  });

  it('ends round, half a width past the last point', () => {
    const polys = brush(line, [2, 2, 2]);
    expect(inside(polys, 10.9, 0)).toBe(true);
    expect(inside(polys, 11.1, 0)).toBe(false);
    expect(inside(polys, 10.9, 0.9)).toBe(false);
  });

  it('never leaves a hole where a stroke doubles back or loops', () => {
    const loop: Stroke = Array.from({ length: 25 }, (_, i) => [3 * Math.cos(i / 3), 3 * Math.sin(i / 3)]);
    const hairpin: Stroke = [[0, 0], [6, 0.2], [0.5, 0.4], [6, 0.6]];
    for (const s of [loop, hairpin]) {
      const polys = brush(s, s.map(() => 1));
      const turns = polys.map((p) => Math.sign(area(p)));
      expect(new Set(turns).size).toBe(1);
      for (const [x, y] of s) expect(inside(polys, x, y)).toBe(true);
    }
  });

  it('draws a dot for a single point and nothing for no points', () => {
    expect(brush([[2, 3]], [1]).length).toBe(1);
    expect(inside(brush([[2, 3]], [1]), 2.3, 3.2)).toBe(true);
    expect(brush([], [])).toEqual([]);
    expect(brushPathData([[2, 3]], [1])).toMatch(/^M[\d. L-]+Z$/);
  });
});

describe('a card keeps the width of old ink', () => {
  const wide: Stroke[] = [[[0, 0, 4], [10, -30, 8], [20, 0, 2]]];
  const n = normalizeCapture(wide, { baselineY: 0, xHeightPx: 20 });
  const bank = new Bank([makeGlyph('1', 'a', n, 'traced'), makeGlyph('2', 'b', normalizeCapture([[[0, 0, 12, 0.5], [10, -30, 30, 0.7]]], { baselineY: 0, xHeightPx: 20 }), 'written')]);
  const layout = layoutCard(linesFromTyped('aa b'), bank, { joined: true });

  it('stores the width in x-heights, and drops time and pressure from a pen', () => {
    expect(n.strokes[0].map((p) => p[2])).toEqual([0.2, 0.4, 0.1]);
    expect(bank.variants('b')[0].strokes[0].every((p) => p.length === 2)).toBe(true);
  });

  it('scales the width with the letter', () => {
    const paths = layout.paths.filter((p) => p.kind === 'glyph');
    expect(paths[0].w!.map((v) => v / layout.xHeightMm)).toEqual([0.2, 0.4, 0.1].map((v) => expect.closeTo(v, 6)));
    expect(paths[2].w).toBeUndefined();
    const c = compactLayout(layout);
    expect(c.paths[0].w!.every((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6)).toBe(true);
  });

  it('joins two such letters from one width to the other', () => {
    const join = layout.paths.find((p) => p.kind === 'join')!;
    expect(join.w!.length).toBe(join.points.length);
    expect(Math.max(...join.w!)).toBeLessThanOrEqual(0.4 * layout.xHeightMm + 1e-9);
  });

  it('fills those strokes and draws the others with a pen, in the ink of the card', () => {
    const shapes = shapesByKind(layout);
    const lines = pathsByKind(layout);
    expect(shapes.glyph).toContain('Z');
    expect(lines.glyph.length).toBeGreaterThan(0);
    const svg = layoutToSvg({ ...layout, ink: '#123456' });
    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain('stroke="#123456"');
    expect(strokesShape(n.strokes, 0.1)).toContain('Z');
  });

  it('still gives a plotter one line per stroke', () => {
    const svg = layoutToPlotterSvg(layout);
    expect(svg.match(/<path/g)).toHaveLength(layout.paths.length);
    expect(svg).not.toContain('Z');
  });

  it('never prints a line thinner than paper can show', () => {
    expect(inkWidths({ kind: 'glyph', points: [[0, 0]], w: [0.01] })).toEqual([THINNEST_MM]);
    expect(inkWidths({ kind: 'glyph', points: [[0, 0]] })).toBeNull();
  });

  it('writes old words in brown ink unless the owner picks another', () => {
    const lifted = new Bank([{ ...makeGlyph('9', 'a', n, 'traced'), origin: { w: 'p.1.0', i: 0, n: 1, x: 0, q: 1 } }]);
    const lines = linesFromTyped('a');
    expect(renderCard(lifted, { lines }).ink).toBe(INKS.sepia.hex);
    expect(renderCard(bank, { lines }).ink).toBe(INKS.blue.hex);
    expect(renderCard(lifted, { lines, ink: 'black' }).ink).toBe(INKS.black.hex);
  });
});
