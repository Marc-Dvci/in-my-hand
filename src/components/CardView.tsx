import { useMemo } from 'react';
import { INK, pathsByKind, shapesByKind, type CardLayout, type InkLengths } from '../core';

interface Props {
  layout: CardLayout;
  /** Colour the added ink (joins, crossing-out marks). */
  showOther?: boolean;
  label: string;
  className?: string;
}

/** The card as a sheet of paper, drawn in millimetres so it prints at true size. */
export function CardView({ layout, showOther, label, className }: Props) {
  const d = useMemo(() => pathsByKind(layout), [layout]);
  const shape = useMemo(() => shapesByKind(layout), [layout]);
  const ink = layout.ink ?? INK;
  const other = showOther ? '#de5d7c' : ink;
  return (
    <svg
      className={`card-sheet ${className ?? ''}`}
      viewBox={`0 0 ${layout.widthMm} ${layout.heightMm}`}
      role="img"
      aria-label={label}
      style={{ ['--card-w' as string]: `${layout.widthMm}mm`, ['--card-h' as string]: `${layout.heightMm}mm` }}
    >
      <rect width={layout.widthMm} height={layout.heightMm} fill="#fff" />
      <g fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth={layout.penMm}>
        {d.glyph && <path d={d.glyph} stroke={ink} />}
        {d.join && <path d={d.join} stroke={other} />}
        {d.mark && <path d={d.mark} stroke={other} />}
      </g>
      {shape.glyph && <path d={shape.glyph} fill={ink} />}
      {shape.join && <path d={shape.join} fill={other} />}
    </svg>
  );
}

const sources = { written: 'Captured', traced: 'From old letters', sample: 'Sample', added: 'Joins and marks' };

export function ShareMeter({ share, lengths }: { share: number | null; lengths?: InkLengths | null }) {
  const values = (Object.keys(sources) as (keyof typeof sources)[]).filter((key) => (lengths?.[key] ?? 0) > 0);
  const total = values.reduce((n, k) => n + lengths![k], 0);
  if (!total && (!share || lengths)) return <span>No measurable ink yet</span>;
  const pct = (n: number) => n > 0 && n < 0.001 ? '<0.1%' : Math.floor(n * 1000) / 10 + '%';
  return (
    <span className="ink-origin">
      <strong>{pct(share ?? 0)} from stored letters</strong>
      {lengths ? <span className="ink-details">
        {values.map((k) => <span key={k}>{sources[k]} {pct(lengths[k] / total)}{k === 'sample' && lengths.sampleWriters?.length ? ' · ' + lengths.sampleWriters.join(', ') : ''}</span>)}
      </span> : <span className="ink-details">Source breakdown unavailable for this older approval.</span>}
    </span>
  );
}
