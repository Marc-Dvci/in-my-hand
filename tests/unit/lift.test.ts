import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Bank, layoutCard, makeGlyph, normalizeCapture, type Stroke } from '../../src/core';
import { inkMask, liftLetters, simplify, skeletonPaths, strokeLean, thin, type RGBAImage } from '../../src/core/lift';

/** Two lines of an 1897 letter (public domain), stored as grey levels. */
function fixture(name = 'two-lines'): RGBAImage {
  const raw = gunzipSync(readFileSync(new URL(`../fixtures/tuskegee-1897-${name}.gray.gz`, import.meta.url)));
  const width = raw[0] | (raw[1] << 8);
  const height = raw[2] | (raw[3] << 8);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const v = raw[4 + i];
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

const LINES = ['but as long as we can', 'we shall press on.'];

describe('lifting letters from a photo', () => {
  const img = fixture();
  const res = liftLetters(img, LINES);
  const mask = inkMask(img);

  it('finds every word of the reading, line by line', () => {
    expect(res.lines.map((l) => l.words.map((w) => w.text))).toEqual(LINES.map((l) => l.split(' ')));
    expect(res.xHeight).toBeGreaterThan(15);
    expect(res.xHeight).toBeLessThan(40);
  });

  it('cuts most words into their letters', () => {
    const wanted = LINES.join('').replace(/\s/g, '').length;
    expect(res.letters.length).toBeGreaterThanOrEqual(Math.floor(wanted * 0.85));
    for (const l of res.letters) expect(LINES[l.line - 1].split(' ')[l.wordIndex][l.index]).toBe(l.ch);
  });

  it('follows ink that is in the photo, and draws nothing else', () => {
    const near = (x: number, y: number) => {
      for (let dy = -3; dy <= 3; dy += 1)
        for (let dx = -3; dx <= 3; dx += 1) {
          const xx = Math.round(x) + dx;
          const yy = Math.round(y) + dy;
          if (xx >= 0 && yy >= 0 && xx < img.width && yy < img.height && mask[yy * img.width + xx]) return true;
        }
      return false;
    };
    let points = 0;
    let onInk = 0;
    for (const l of res.letters)
      for (const s of l.strokes)
        for (const p of s) {
          points += 1;
          if (near(p[0], p[1])) onInk += 1;
        }
    expect(points).toBeGreaterThan(200);
    expect(onInk / points).toBeGreaterThan(0.98);
  });

  it('gives small letters a small-letter height once normalised', () => {
    const small = res.letters.filter((l) => 'acenorsuvw'.includes(l.ch) && l.score > 0.5);
    expect(small.length).toBeGreaterThan(8);
    for (const l of small) {
      const n = normalizeCapture(l.strokes, l.guides);
      expect(n.top).toBeGreaterThan(-1.9);
      expect(n.bottom).toBeLessThan(0.7);
    }
    const tall = res.letters.filter((l) => 'bhl'.includes(l.ch) && l.score > 0.5);
    expect(tall.length).toBeGreaterThan(1);
    for (const l of tall) expect(normalizeCapture(l.strokes, l.guides).top).toBeLessThan(-1.5);
  });

  it('is deterministic', () => {
    const again = liftLetters(img, LINES);
    expect(again.letters.map((l) => [l.ch, l.strokes.length, Math.round(l.box[0])])).toEqual(res.letters.map((l) => [l.ch, l.strokes.length, Math.round(l.box[0])]));
  });

  it('lays out a new line in the lifted hand, joined where the pen joined', () => {
    const glyphs = res.letters.map((l, i) => makeGlyph(String(i + 1), l.ch, normalizeCapture(l.strokes, l.guides), 'traced'));
    const layout = layoutCard([{ words: [{ text: 'we' }, { text: 'can' }] }], new Bank(glyphs), { joined: true, seed: 2 });
    expect(layout.missing).toEqual([]);
    const placed = layout.placed.map((p) => p.x);
    expect(placed).toEqual([...placed].sort((a, b) => a - b));
    const joins = layout.paths.filter((p) => p.kind === 'join');
    expect(joins.length).toBeGreaterThan(0);
    for (const j of joins) expect(j.points.length).toBeLessThanOrEqual(12);
  });

  it('handles empty input', () => {
    const blank: RGBAImage = { width: 40, height: 30, data: new Uint8ClampedArray(40 * 30 * 4).fill(255) };
    expect(liftLetters(blank, ['nothing here']).letters).toEqual([]);
    expect(liftLetters(img, []).letters.length).toBe(0);
  });
});

describe('two lines whose letters touch', () => {
  // The tail of the g in "young" runs into the t of "gifts" under it, as in much old handwriting.
  const img = fixture('touching-lines');
  const lines = ['young man who', 'gifts to our work.'];
  const res = liftLetters(img, lines);
  const of = (line: number, word: string) => res.letters.filter((l) => l.line === line && l.word === word);
  const reach = (line: number, word: string, index: number) => {
    const l = of(line, word).find((x) => x.index === index)!;
    return normalizeCapture(l.whole, l.guides);
  };

  it('gives each line its own words, whole', () => {
    for (const l of res.lines)
      for (const w of l.words) {
        expect(w.fit, w.text).toBeGreaterThan(0.5);
        expect(w.size, w.text).toBeGreaterThan(0.6);
        expect(w.size, w.text).toBeLessThan(1.6);
      }
    lines.forEach((text, i) => {
      for (const word of text.split(' ')) expect(of(i + 1, word).map((l) => l.ch).join('')).toBe(word);
    });
  });

  it('keeps the words of a line in order, without overlaps', () => {
    for (const l of res.lines) {
      const boxes = l.words.map((w) => (w.box[0] + w.box[2]) / 2);
      expect(boxes).toEqual([...boxes].sort((a, b) => a - b));
    }
  });

  it('leaves the tail of a y with the y, and the f its full height', () => {
    expect(reach(1, 'young', 0).bottom).toBeGreaterThan(1);
    expect(reach(2, 'gifts', 2).top).toBeLessThan(-1.5);
  });

  it('keeps how wide the ink is along each stroke', () => {
    const widths = res.letters.flatMap((l) => l.whole.flatMap((s) => s.map((p) => p[2])));
    expect(widths.every((w) => w > 0)).toBe(true);
    const sorted = widths.slice().sort((a, b) => a - b);
    const [thin, usual, broad] = [0.1, 0.5, 0.9].map((q) => sorted[Math.floor(q * sorted.length)]);
    expect(usual).toBeGreaterThan(1.5);
    expect(usual).toBeLessThan(7);
    expect(broad).toBeGreaterThan(thin * 1.4);
    expect(res.ink).toMatch(/^#[0-9a-f]{6}$/);
  });
});

// Six whole lines, several times over: slow when coverage counts every step.
describe('a reading that lost or repeated a line', { timeout: 60_000 }, () => {
  const img = fixture('six-lines');
  const lines = [
    'This young man tells to you his own story',
    'and I feel that I ought to thank you especially',
    'for your interest in us and those you aid.',
    'The burden here is certainly a heavy one',
    'but as long as we can bear up and do good',
    'we shall press on.',
  ];
  /** Where the ink of each line of text was found: its height on the page, or null. */
  const places = (read: string[]) => {
    const res = liftLetters(img, read);
    return new Map(res.lines.map((l) => [l.text, l.words.length ? Math.round(l.words.reduce((t, w) => t + (w.box[1] + w.box[3]) / 2, 0) / l.words.length) : null]));
  };
  const right = places(lines);
  const same = (read: string[]) => {
    const got = places(read);
    for (const text of new Set(read)) expect(Math.abs(got.get(text)! - right.get(text)!), text).toBeLessThan(12);
  };

  it('finds the six lines in order', () => {
    const ys = lines.map((l) => right.get(l)!);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
    expect(Math.min(...ys.slice(1).map((y, i) => y - ys[i]))).toBeGreaterThan(35);
  });

  it('keeps every other line on its own ink when the reader missed the first, a middle or the last line', () => {
    same(lines.slice(1));
    same(lines.filter((_, i) => i !== 2));
    same(lines.slice(0, 5));
  });

  it('leaves a line the reader made up without ink', () => {
    const read = [...lines.slice(0, 3), 'zigzag quiz by a fjord', ...lines.slice(3)];
    const res = liftLetters(img, read);
    expect(res.lines[3].words).toEqual([]);
    expect(res.letters.some((l) => l.line === 4)).toBe(false);
  });
});

describe('ink found in a drawn picture', () => {
  const draw = (w: number, h: number, dark: (x: number, y: number) => number): RGBAImage => {
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 0; y < h; y += 1)
      for (let x = 0; x < w; x += 1) {
        const v = 235 - 200 * dark(x, y);
        data.fill(v, (y * w + x) * 4, (y * w + x) * 4 + 3);
      }
    return { width: w, height: h, data };
  };

  it('measures a broad stroke broad and a thin one thin', () => {
    // Two upright strokes, 9 and 3 pixels wide, standing like two letters l.
    const img = draw(160, 90, (x, y) => (y > 12 && y < 70 && ((x >= 40 && x < 49) || (x >= 110 && x < 113)) ? 1 : 0));
    const res = liftLetters(img, ['l l']);
    const widthOf = (i: number) => {
      const l = res.letters.filter((x) => x.wordIndex === i)[0];
      const w = l.whole.flatMap((s) => s.map((p) => p[2])).sort((a, b) => a - b);
      return w[w.length >> 1];
    };
    expect(widthOf(0)).toBeGreaterThan(7);
    expect(widthOf(0)).toBeLessThan(11);
    expect(widthOf(1)).toBeGreaterThan(1.8);
    expect(widthOf(1)).toBeLessThan(4.5);
  });
});

describe('the pieces of the letter finder', () => {
  it('thins a bar to one pixel along its middle', () => {
    const w = 30;
    const h = 11;
    const m = new Uint8Array(w * h);
    for (let y = 3; y <= 7; y += 1) for (let x = 3; x < 27; x += 1) m[y * w + x] = 1;
    const t = thin(m, w, h);
    const rows = new Set<number>();
    for (let i = 0; i < t.length; i += 1) if (t[i]) rows.add(Math.floor(i / w));
    expect([...rows].every((r) => r >= 4 && r <= 6)).toBe(true);
    const paths = skeletonPaths(new Set([...t.keys()].filter((i) => t[i])), w, 2);
    expect(paths.length).toBe(1);
    expect(Math.abs(paths[0][paths[0].length - 1][0] - paths[0][0][0])).toBeGreaterThan(15);
  });

  it('follows a ring as one closed path', () => {
    const w = 40;
    const set = new Set<number>();
    for (let a = 0; a < 360; a += 1) {
      const x = Math.round(20 + 12 * Math.cos((a * Math.PI) / 180));
      const y = Math.round(20 + 12 * Math.sin((a * Math.PI) / 180));
      set.add(y * w + x);
    }
    const t = thin(Uint8Array.from({ length: w * w }, (_, i) => (set.has(i) ? 1 : 0)), w, w);
    const paths = skeletonPaths(new Set([...t.keys()].filter((i) => t[i])), w, 2);
    expect(paths.length).toBe(1);
  });

  it('measures the lean of slanted strokes', () => {
    const w = 60;
    const h = 60;
    const m = new Uint8Array(w * h);
    for (let y = 5; y < 55; y += 1) for (let d = 0; d < 5; d += 1) m[y * w + Math.round(15 + (55 - y) * 0.5) + d] = 1;
    const lean = strokeLean(m, w, h);
    expect(lean).toBeGreaterThan(0.35);
    expect(lean).toBeLessThan(0.55);
  });

  it('simplifies a straight run to its ends', () => {
    const s: Stroke = Array.from({ length: 20 }, (_, i) => [i, 2 * i]);
    expect(simplify(s, 0.5)).toEqual([
      [0, 0],
      [19, 38],
    ]);
  });
});
