import { strokeLength } from './geometry';
import { segmentLines } from './lines';
import type { Stroke } from './types';

/** CSS pixels per millimetre (96 per inch). Screens differ, so the figure is "about". */
export const PX_PER_MM = 96 / 25.4;

/** Moving average over a window of points, keeping both ends. */
export function smooth(stroke: Stroke, window = 5): Stroke {
  if (stroke.length <= 2) return stroke.slice();
  const half = Math.floor(window / 2);
  return stroke.map((_, i) => {
    if (i === 0 || i === stroke.length - 1) return stroke[i];
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(stroke.length - 1, i + half); k += 1) {
      sx += stroke[k][0];
      sy += stroke[k][1];
      n += 1;
    }
    return [sx / n, sy / n];
  });
}

export interface WritingMeasure {
  /** Median height of the written lines, in mm on a 96 dpi screen, divided by 2 (about the x-height). */
  xHeightMm: number;
  /** 1 for a perfectly smooth line; lower when the path wiggles more than its smoothed shape. */
  steadiness: number;
  strokeCount: number;
}

/**
 * Two plain measures of one writing session, for the person's own record: how big the writing
 * is, and how much the pen path wiggles around its smoothed shape. They describe the ink only.
 */
export function measureWriting(strokes: Stroke[]): WritingMeasure | null {
  const real = strokes.filter((s) => s.length >= 2);
  if (real.length === 0) return null;
  const lines = segmentLines(real);
  const heights = lines.map((l) => l.bottom - l.top).sort((a, b) => a - b);
  const medianH = heights[Math.floor(heights.length / 2)] ?? 0;
  let raw = 0;
  let smoothed = 0;
  for (const s of real) {
    raw += strokeLength(s);
    smoothed += strokeLength(smooth(s, 7));
  }
  const excess = smoothed > 0 ? raw / smoothed - 1 : 0;
  const steadiness = Math.max(0, Math.min(1, 1 - excess * 4));
  return {
    xHeightMm: Math.round((medianH / 2 / PX_PER_MM) * 10) / 10,
    steadiness: Math.round(steadiness * 100) / 100,
    strokeCount: real.length,
  };
}
