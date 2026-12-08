import { bounds, smoothPathData, type Stroke } from '../core';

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
