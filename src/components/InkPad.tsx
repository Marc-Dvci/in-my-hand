import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Stroke } from '../core';

export interface InkPadHandle {
  strokes: () => Stroke[];
  clear: () => void;
  undo: () => void;
  setStrokes: (s: Stroke[]) => void;
  size: () => { width: number; height: number };
}

export interface Guides {
  /** Distance between baselines, in CSS px. */
  lineGap: number;
  /** Height of the x-height band above each baseline, in CSS px. */
  xHeight: number;
  /** Left margin line, in CSS px. */
  margin?: number;
}

interface Props {
  initialStrokes?: Stroke[];
  height: number;
  guides?: Guides | null;
  /** Fixed ruled box for banking one letter: baseline and x-height in CSS px. */
  box?: { baselineY: number; xHeight: number } | null;
  penWidth?: number;
  ariaLabel: string;
  onChange?: (strokes: Stroke[]) => void;
  background?: string;
}

/**
 * A writing surface. Records every pen, finger or mouse movement as [x, y, t, pressure] in
 * CSS pixels, including the coalesced points browsers batch between frames, so a tremor is
 * captured as it was written.
 */
export const InkPad = forwardRef<InkPadHandle, Props>(function InkPad(
  { height, initialStrokes, guides, box, penWidth = 2.6, ariaLabel, onChange, background },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<Stroke[]>(initialStrokes ?? []);
  const current = useRef<Stroke | null>(null);
  const t0 = useRef(0);
  const [width, setWidth] = useState(600);

  const draw = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);
    }
    if (guides) {
      for (let y = guides.lineGap; y < height; y += guides.lineGap) {
        ctx.strokeStyle = '#9db4dc';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
        ctx.strokeStyle = '#c3d2ea';
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.moveTo(0, y - guides.xHeight);
        ctx.lineTo(width, y - guides.xHeight);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      if (guides.margin) {
        ctx.strokeStyle = '#de5d7c';
        ctx.beginPath();
        ctx.moveTo(guides.margin, 0);
        ctx.lineTo(guides.margin, height);
        ctx.stroke();
      }
    }
    if (box) {
      const lines: [number, string, number[]][] = [
        [box.baselineY, '#1b2f6b', []],
        [box.baselineY - box.xHeight, '#9db4dc', [5, 5]],
        [box.baselineY - box.xHeight * 2, '#c3d2ea', [2, 6]],
        [box.baselineY + box.xHeight * 0.9, '#c3d2ea', [2, 6]],
      ];
      for (const [y, colour, dash] of lines) {
        ctx.strokeStyle = colour;
        ctx.lineWidth = y === box.baselineY ? 1.5 : 1;
        ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.moveTo(8, y);
        ctx.lineTo(width - 8, y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    ctx.strokeStyle = '#1b2f6b';
    ctx.lineWidth = penWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const all = current.current ? [...strokesRef.current, current.current] : strokesRef.current;
    for (const s of all) {
      if (s.length === 0) continue;
      ctx.beginPath();
      ctx.moveTo(s[0][0], s[0][1]);
      if (s.length === 1) ctx.lineTo(s[0][0] + 0.1, s[0][1]);
      for (let i = 1; i < s.length; i += 1) ctx.lineTo(s[i][0], s[i][1]);
      ctx.stroke();
    }
  }, [width, height, guides, box, penWidth, background]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ro = new ResizeObserver(() => {
      const w = Math.round(c.getBoundingClientRect().width);
      if (w > 0) setWidth(w);
    });
    ro.observe(c);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
    draw();
  }, [width, height, draw]);

  const emit = () => onChange?.(strokesRef.current.slice());

  useImperativeHandle(ref, () => ({
    strokes: () => strokesRef.current.slice(),
    clear: () => {
      strokesRef.current = [];
      draw();
      emit();
    },
    undo: () => {
      strokesRef.current = strokesRef.current.slice(0, -1);
      draw();
      emit();
    },
    setStrokes: (s) => {
      strokesRef.current = s;
      draw();
      emit();
    },
    size: () => ({ width, height }),
  }));

  const point = (e: PointerEvent | React.PointerEvent): number[] => {
    const r = canvasRef.current!.getBoundingClientRect();
    return [
      Math.round((e.clientX - r.left) * 100) / 100,
      Math.round((e.clientY - r.top) * 100) / 100,
      Math.round(e.timeStamp - t0.current),
      Math.round((e.pressure || 0.5) * 100) / 100,
    ];
  };

  return (
    <canvas
      ref={canvasRef}
      style={{ height }}
      role="img"
      aria-label={ariaLabel}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
        if (strokesRef.current.length === 0) t0.current = e.timeStamp;
        else if (!t0.current) t0.current = e.timeStamp - (strokesRef.current.at(-1)?.at(-1)?.[2] ?? 0);
        current.current = [point(e)];
        draw();
      }}
      onPointerMove={(e) => {
        if (!current.current) return;
        const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
        for (const ev of events.length > 0 ? events : [e.nativeEvent]) current.current.push(point(ev));
        draw();
      }}
      onPointerUp={() => {
        if (current.current) strokesRef.current = [...strokesRef.current, current.current];
        current.current = null;
        draw();
        emit();
      }}
      onPointerCancel={() => {
        current.current = null;
        draw();
      }}
    />
  );
});
