import { jsPDF } from 'jspdf';
import { brush, INK, inkWidths, smoothSegments, type CardLayout } from '../core';

/** A PDF of the card at true size: every stroke as a vector, in millimetres, at the width of its ink. */
export function layoutToPdf(layout: CardLayout, ink = layout.ink ?? INK): Blob {
  const landscape = layout.widthMm >= layout.heightMm;
  const doc = new jsPDF({ unit: 'mm', format: [layout.widthMm, layout.heightMm], orientation: landscape ? 'landscape' : 'portrait' });
  doc.setLineWidth(layout.penMm);
  doc.setLineCap('round');
  doc.setLineJoin('round');
  doc.setDrawColor(ink);
  doc.setFillColor(ink);
  doc.setProperties({ title: 'In My Hand card', creator: 'In My Hand' });
  for (const p of layout.paths) {
    if (p.points.length === 0) continue;
    const widths = inkWidths(p);
    if (widths) {
      for (const poly of brush(p.points, widths))
        doc.lines(poly.slice(1).map((q, i) => [q[0] - poly[i][0], q[1] - poly[i][1]]), poly[0][0], poly[0][1], [1, 1], 'F', true);
      continue;
    }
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
