import { bounds, pathsByKind, shapesByKind, smoothPathData, type CardLayout, type Stroke } from '../core';

/** Draws strokes (CSS px) into a white PNG cropped to the ink, for reading or display. */
export function strokesToPng(strokes: Stroke[], opts: { pad?: number; scale?: number; maxSide?: number; width?: number } = {}): string {
  const pad = opts.pad ?? 16;
  const b = bounds(strokes);
  const w = b.maxX - b.minX + pad * 2;
  const h = b.maxY - b.minY + pad * 2;
  let scale = opts.scale ?? 1;
  const maxSide = opts.maxSide ?? 2000;
  if (Math.max(w, h) * scale > maxSide) scale = maxSide / Math.max(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#111';
  ctx.lineWidth = (opts.width ?? 2.4) * scale;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setTransform(scale, 0, 0, scale, (pad - b.minX) * scale, (pad - b.minY) * scale);
  for (const s of strokes) {
    if (s.length === 0) continue;
    ctx.stroke(new Path2D(smoothPathData(s, 2)));
  }
  return canvas.toDataURL('image/png');
}

/** A picture of a card, black on white, to be read back. */
export function layoutToPng(layout: CardLayout, width = 1400): string {
  const canvas = document.createElement('canvas');
  const k = width / layout.widthMm;
  canvas.width = width;
  canvas.height = Math.round(layout.heightMm * k);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.fillStyle = '#111';
  ctx.strokeStyle = '#111';
  ctx.lineWidth = layout.penMm;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const d of Object.values(pathsByKind(layout))) if (d) ctx.stroke(new Path2D(d));
  for (const d of Object.values(shapesByKind(layout))) if (d) ctx.fill(new Path2D(d));
  return canvas.toDataURL('image/png');
}

/**
 * Finds n lines of handwriting in a photo, top to bottom, as pixel boxes [x0, y0, x1, y1] trimmed to
 * their ink. Each cut between lines is the faintest row near where the ink's running total crosses
 * k/n of the whole.
 */
export function lineBoxes(img: HTMLImageElement, n: number): { canvas: HTMLCanvasElement; boxes: number[][] } {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, w, h).data;
  const dark = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11 < 150;
  };
  const rows = new Float64Array(h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (dark(x, y)) rows[y] += 1;
  const r = Math.max(1, Math.round(h / 60));
  const smooth = rows.map((_, y) => {
    let s = 0;
    for (let d = -r; d <= r; d += 1) s += rows[Math.min(h - 1, Math.max(0, y + d))];
    return s;
  });
  const total = rows.reduce((a, b) => a + b, 0);
  const cuts = [0];
  let run = 0;
  let y = 0;
  for (let k = 1; k < n; k += 1) {
    while (y < h - 1 && run + rows[y] < (total * k) / n) run += rows[y++];
    const half = Math.round(h / (2 * n));
    let best = Math.max(cuts[cuts.length - 1] + 1, y);
    for (let c = Math.max(cuts[cuts.length - 1] + 1, y - half); c <= Math.min(h - 1, y + half); c += 1) if (smooth[c] < smooth[best]) best = c;
    cuts.push(Math.min(h - 1, best));
  }
  cuts.push(h);
  const boxes: number[][] = [];
  for (let k = 0; k < n; k += 1) {
    let y0 = cuts[k];
    let y1 = Math.max(y0, cuts[k + 1] - 1);
    while (y0 < y1 && rows[y0] === 0) y0 += 1;
    while (y1 > y0 && rows[y1] === 0) y1 -= 1;
    let x0 = w;
    let x1 = 0;
    for (let yy = y0; yy <= y1; yy += 1)
      for (let x = 0; x < w; x += 1)
        if (dark(x, yy)) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
        }
    if (x1 < x0) {
      x0 = 0;
      x1 = w - 1;
    }
    boxes.push([x0, y0, x1 + 1, y1 + 1]);
  }
  return { canvas, boxes };
}

/** Cuts a photo of handwriting into n line strips, top to bottom (see `lineBoxes`), as PNG data URLs. */
export async function photoLines(src: string, n: number): Promise<string[]> {
  const { canvas, boxes } = lineBoxes(await loadImage(src), n);
  const pad = 8;
  return boxes.map(([x0, y0, x1, y1]) => {
    const sx = Math.max(0, x0 - pad);
    const sy = Math.max(0, y0 - pad);
    const sw = Math.min(canvas.width, x1 + pad) - sx;
    const sh = Math.min(canvas.height, y1 + pad) - sy;
    const strip = document.createElement('canvas');
    strip.width = sw;
    strip.height = sh;
    const sctx = strip.getContext('2d')!;
    sctx.fillStyle = '#fff';
    sctx.fillRect(0, 0, sw, sh);
    sctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return strip.toDataURL('image/png');
  });
}

/** Loads an image file, shrinks it to fit maxSide, and returns a JPEG data URL with its size. */
export async function fileToJpeg(file: Blob, maxSide = 1600, quality = 0.82): Promise<{ dataUrl: string; width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * k);
    canvas.height = Math.round(img.naturalHeight * k);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { dataUrl: canvas.toDataURL('image/jpeg', quality), width: canvas.width, height: canvas.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The image could not be loaded'));
    img.src = src;
  });
}

/** Fetches a same-site image as a data URL (for the public-domain samples). */
export async function urlToDataUrl(src: string): Promise<string> {
  const blob = await (await fetch(src)).blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export function download(name: string, data: Blob | string, type = 'application/octet-stream'): void {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
