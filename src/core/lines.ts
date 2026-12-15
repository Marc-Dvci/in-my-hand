import { bounds } from './geometry';
import type { CardLine, Stroke } from './types';

export interface InkLine {
  /** Indexes of the strokes on this line, in writing order. */
  strokes: number[];
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * Groups handwriting strokes into lines, top to bottom, from the vertical extent of each
 * stroke. Small strokes (dots, accents, crossings-out) join the line their centre is closest to.
 * Works on tremor and on small or shrinking writing, since it needs no baseline.
 */
export function segmentLines(strokes: Stroke[]): InkLine[] {
  const boxes = strokes.map((s, i) => ({ i, ...bounds([s]) })).filter((b) => strokes[b.i].length > 0);
  if (boxes.length === 0) return [];
  const heights = boxes.map((b) => b.maxY - b.minY).sort((a, b) => a - b);
  const typical = Math.max(heights[Math.floor(heights.length * 0.6)] ?? 1, 1);

  // Main strokes define lines; tiny ones are attached afterwards.
  const main = boxes.filter((b) => b.maxY - b.minY >= typical * 0.35 || b.maxX - b.minX >= typical * 0.9);
  const small = boxes.filter((b) => !main.includes(b));
  const sorted = (main.length > 0 ? main : boxes).slice().sort((a, b) => (a.minY + a.maxY) / 2 - (b.minY + b.maxY) / 2);

  const lines: { members: typeof boxes; top: number; bottom: number }[] = [];
  for (const b of sorted) {
    const cy = (b.minY + b.maxY) / 2;
    const current = lines[lines.length - 1];
    const overlap = current ? Math.min(current.bottom, b.maxY) - Math.max(current.top, b.minY) : -1;
    const lineCentre = current ? (current.top + current.bottom) / 2 : 0;
    if (current && (overlap > 0.25 * Math.min(b.maxY - b.minY, current.bottom - current.top) || Math.abs(cy - lineCentre) < typical * 0.55)) {
      current.members.push(b);
      current.top = Math.min(current.top, b.minY);
      current.bottom = Math.max(current.bottom, b.maxY);
    } else {
      lines.push({ members: [b], top: b.minY, bottom: b.maxY });
    }
  }
  for (const b of main.length > 0 ? small : []) {
    const cy = (b.minY + b.maxY) / 2;
    let best = lines[0];
    let bestD = Infinity;
    for (const l of lines) {
      const d = cy < l.top ? l.top - cy : cy > l.bottom ? cy - l.bottom : 0;
      if (d < bestD) {
        bestD = d;
        best = l;
      }
    }
    best.members.push(b);
  }
  return lines.map((l) => {
    const idx = l.members.map((m) => m.i).sort((a, b) => a - b);
    const box = bounds(idx.map((i) => strokes[i]));
    return { strokes: idx, top: box.minY, bottom: box.maxY, left: box.minX, right: box.maxX };
  });
}

/**
 * Where each line sat on the writing surface: its indent as a share of the width, and the
 * blank space before it, counted in typical line gaps beyond the usual one.
 */
export function linePlacement(lines: InkLine[], surfaceLeft: number, surfaceWidth: number): { indent: number; gapBefore: number }[] {
  const minLeft = Math.min(...lines.map((l) => l.left));
  const gaps = lines.slice(1).map((l, i) => l.top - lines[i].bottom);
  const heights = lines.map((l) => l.bottom - l.top).sort((a, b) => a - b);
  const typicalH = heights[Math.floor(heights.length / 2)] ?? 1;
  const sortedGaps = gaps.slice().sort((a, b) => a - b);
  // Lower median: with one ordinary gap and one paragraph gap, the ordinary one is typical.
  const typicalGap = Math.max(sortedGaps[Math.floor((sortedGaps.length - 1) / 2)] ?? typicalH * 0.6, typicalH * 0.3);
  return lines.map((l, i) => {
    const indentPx = l.left - Math.max(minLeft, surfaceLeft);
    const indent = surfaceWidth > 0 ? Math.max(0, Math.min(0.6, indentPx / surfaceWidth)) : 0;
    const gap = i === 0 ? 0 : gaps[i - 1];
    const extra = i === 0 ? 0 : Math.max(0, Math.round((gap - typicalGap) / (typicalH + typicalGap)));
    return { indent: Math.round(indent * 100) / 100, gapBefore: Math.min(3, extra) };
  });
}

/** Builds card lines from confirmed texts and the placement of the written lines. */
export function toCardLines(
  confirmed: { words: { text: string; crossed?: boolean; underlined?: boolean }[] }[],
  placement: { indent: number; gapBefore: number }[] = [],
): CardLine[] {
  return confirmed
    .map((l, i) => ({
      words: l.words.filter((w) => w.text.trim().length > 0).map((w) => ({ text: w.text.trim().normalize('NFC'), ...(w.crossed ? { crossed: true } : {}), ...(w.underlined ? { underlined: true } : {}) })),
      indent: placement[i]?.indent ?? 0,
      gapBefore: placement[i]?.gapBefore ?? 0,
    })).filter((l) => l.words.length > 0);
}

/** The text of card lines, one line per row. */
export function plainText(lines: CardLine[]): string {
  return lines.map((l) => l.words.map((w) => w.text).join(' ')).join('\n');
}

/** Splits typed text into card lines; words in ~tildes~ are crossed out, in _underscores_ underlined. */
export function linesFromTyped(text: string): CardLine[] {
  const rows = text.replace(/\r/g, '').split('\n');
  const out: CardLine[] = [];
  let blank = 0;
  for (const row of rows) {
    const words = row.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      blank += 1;
      continue;
    }
    out.push({
      words: words.map((w) => {
        const crossed = /^~.+~$/.test(w);
        const underlined = /^_.+_$/.test(w);
        return { text: crossed || underlined ? w.slice(1, -1) : w, crossed, underlined };
      }),
      indent: 0,
      gapBefore: out.length === 0 ? 0 : Math.min(3, blank),
    });
    blank = 0;
  }
  return out;
}
