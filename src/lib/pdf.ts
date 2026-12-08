import { jsPDF } from 'jspdf';
import { INK, smoothSegments, type CardLayout } from '../core';

/** A PDF of the card at true size: every stroke as a vector curve, in millimetres. */
export function layoutToPdf(layout: CardLayout, ink = INK): Blob {
  const landscape = layout.widthMm >= layout.heightMm;
  const doc = new jsPDF({ unit: 'mm', format: [layout.widthMm, layout.heightMm], orientation: landscape ? 'landscape' : 'portrait' });
  doc.setLineWidth(layout.penMm);
  doc.setLineCap('round');
  doc.setLineJoin('round');
  doc.setDrawColor(ink);
  doc.setProperties({ title: 'In My Hand card', creator: 'In My Hand' });
  for (const p of layout.paths) {
    if (p.points.length === 0) continue;
    const [x0, y0] = p.points[0];
    if (p.points.length === 1) {
      doc.lines([[0.01, 0]], x0, y0, [1, 1], 'S', false);
      continue;
    }
    // jsPDF takes curve segments relative to the previous end point.
    let px = x0;
    let py = y0;
    const rel = smoothSegments(p.points).map((s) => {
      const r = [s[0] - px, s[1] - py, s[2] - px, s[3] - py, s[4] - px, s[5] - py];
      px = s[4];
      py = s[5];
      return r;
    });
    doc.lines(rel, x0, y0, [1, 1], 'S', false);
  }
  return doc.output('blob');
}
