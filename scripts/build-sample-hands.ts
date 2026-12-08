/**
 * Builds sample hands from the UJI Pen Characters dataset (version 2, CC BY 4.0,
 * https://doi.org/10.24432/C5FG8S): 60 writers, each letter written twice on a tablet.
 *
 * Every glyph keeps the writer's strokes point for point. The script only scales a writer's
 * letters by that writer's own x-height and puts each letter on the baseline.
 *
 *   npx tsx scripts/build-sample-hands.ts --input <ujipenchars2.txt> --out public/hands --writers 1,2,3
 *   npx tsx scripts/build-sample-hands.ts --input <ujipenchars2.txt> --out <dir> --all
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bounds, dedupe, inkLength, roundStroke } from '../src/core/geometry';
import type { Stroke } from '../src/core/types';

interface Sample {
  ch: string;
  rep: number;
  strokes: Stroke[];
}

export interface SampleGlyph {
  ch: string;
  strokes: Stroke[];
  width: number;
  top: number;
  bottom: number;
  inkLength: number;
  note: string;
}

export interface SampleHand {
  id: string;
  name: string;
  credit: string;
  licence: string;
  source: string;
  glyphs: SampleGlyph[];
}

const X_HEIGHT_LETTERS = new Set([...'acemnorsuvwxz']);
const DESCENDERS = new Set([...'gjpqy']);
const ABOVE_TOP: Record<string, number> = { "'": -1.75, '"': -1.75, '(': -1.8, ')': -1.8, ',': -0.25, '-': -0.65 };

export function parseUji(text: string): Map<string, Sample[]> {
  const writers = new Map<string, Sample[]>();
  const lines = text.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    const m = /^WORD (\S+) (\w+)_(\w+)_W(\d+)-(\d+)$/.exec(line);
    if (!m) {
      i += 1;
      continue;
    }
    const [, ch, , site, writerNo, rep] = m;
    const writer = `${site}-W${writerNo}`;
    const n = Number(/NUMSTROKES (\d+)/.exec(lines[i + 1])?.[1] ?? 0);
    const strokes: Stroke[] = [];
    for (let k = 0; k < n; k += 1) {
      const nums = lines[i + 2 + k].split('#')[1].trim().split(/\s+/).map(Number);
      const pts: Stroke = [];
      for (let j = 0; j + 1 < nums.length; j += 2) pts.push([nums[j], nums[j + 1]]);
      strokes.push(pts);
    }
    const list = writers.get(writer) ?? [];
    list.push({ ch, rep: Number(rep), strokes });
    writers.set(writer, list);
    i += 2 + n;
  }
  return writers;
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  return v.length === 0 ? 0 : v[Math.floor(v.length / 2)];
}

function isDot(s: Stroke): boolean {
  const b = bounds([s]);
  return b.maxX - b.minX < 0.45 && b.maxY - b.minY < 0.45;
}

/** Places one sample on the baseline in the writer's x-height units. */
function normalise(sample: Sample, xh: number): SampleGlyph {
  const raw = sample.strokes.map((s) => dedupe(s.map((p) => [p[0] / xh, p[1] / xh]), 0.01));
  const box = bounds(raw);
  const ch = sample.ch;
  let baselineY: number;
  if (DESCENDERS.has(ch)) {
    const body = raw.filter((s) => !isDot(s) || raw.length === 1);
    baselineY = bounds(body).minY + 1;
  } else if (ch in ABOVE_TOP) {
    baselineY = box.minY - ABOVE_TOP[ch];
  } else {
    baselineY = box.maxY;
  }
  const strokes = raw.map((s) => roundStroke(s.map((p) => [p[0] - box.minX, p[1] - baselineY])));
  const b = bounds(strokes);
  const length = inkLength(strokes);
  return {
    ch,
    strokes,
    width: Math.round((b.maxX - b.minX) * 1000) / 1000,
    top: Math.round(b.minY * 1000) / 1000,
    bottom: Math.round(b.maxY * 1000) / 1000,
    inkLength: Math.round((length > 0 ? length : 0.02) * 1000) / 1000,
    note: `rep ${sample.rep}`,
  };
}

/** The accent stroke of an accented letter (the strokes above the x-height), as its own mark. */
function extractMark(g: SampleGlyph, mark: string): SampleGlyph | null {
  const above = g.strokes.filter((s) => bounds([s]).maxY < -1.05);
  if (above.length === 0 || above.length === g.strokes.length) return null;
  const b = bounds(above);
  const strokes = above.map((s) => s.map((p) => [Math.round((p[0] - b.minX) * 1000) / 1000, p[1]]));
  return {
    ch: mark,
    strokes,
    width: Math.round((b.maxX - b.minX) * 1000) / 1000,
    top: b.minY,
    bottom: b.maxY,
    inkLength: Math.round(Math.max(inkLength(strokes), 0.02) * 1000) / 1000,
    note: `${mark} stroke from ${g.ch} (${g.note})`,
  };
}

export function buildHand(writer: string, samples: Sample[]): SampleHand {
  const xh = median(
    samples.filter((s) => X_HEIGHT_LETTERS.has(s.ch)).map((s) => {
      const b = bounds(s.strokes);
      return b.maxY - b.minY;
    }),
  );
  const glyphs = samples.map((s) => normalise(s, xh));
  // Accent marks come from the writer's own lowercase accented letters: up to four of each.
  const marks: SampleGlyph[] = [];
  for (const [mark, from] of [['´', 'áéíóú'], ['¨', 'ü']] as const) {
    const found = glyphs.filter((g) => from.includes(g.ch)).map((g) => extractMark(g, mark)).filter((m): m is SampleGlyph => m !== null);
    marks.push(...found.slice(0, 4));
  }
  return {
    id: writer.toLowerCase(),
    name: `Writer ${writer}`,
    credit: `UJI Pen Characters v2, writer ${writer} (Llorens et al., UCI Machine Learning Repository)`,
    licence: 'CC BY 4.0',
    source: 'https://doi.org/10.24432/C5FG8S',
    glyphs: [...glyphs, ...marks],
  };
}

function main(): void {
  const args = process.argv.slice(2);
  const arg = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const input = arg('--input');
  const out = arg('--out');
  if (!input || !out) throw new Error('usage: --input <ujipenchars2.txt> --out <dir> (--writers 1,2 | --all)');
  const writers = parseUji(readFileSync(input, 'utf8'));
  const wanted = args.includes('--all') ? null : new Set((arg('--writers') ?? '').split(',').filter(Boolean));
  mkdirSync(out, { recursive: true });
  const index: { id: string; name: string; credit: string; glyphs: number }[] = [];
  for (const [writer, samples] of writers) {
    if (wanted && !wanted.has(writer)) continue;
    const hand = buildHand(writer, samples);
    writeFileSync(join(out, `${hand.id}.json`), JSON.stringify(hand));
    index.push({ id: hand.id, name: hand.name, credit: hand.credit, glyphs: hand.glyphs.length });
  }
  writeFileSync(join(out, 'index.json'), JSON.stringify(index, null, 2));
  console.log(`${index.length} hands written to ${out}`);
}

if (process.argv[1] && /build-sample-hands/.test(process.argv[1])) main();
