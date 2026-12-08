import { useMemo } from 'react';
import { INK, pathsByKind, type CardLayout } from '../core';

interface Props {
  layout: CardLayout;
  /** Colour the ink that is not the person's own strokes (joins, crossing-out marks). */
  showOther?: boolean;
  label: string;
  className?: string;
}

/** The card as a sheet of paper, drawn in millimetres so it prints at true size. */
export function CardView({ layout, showOther, label, className }: Props) {
  const d = useMemo(() => pathsByKind(layout), [layout]);
  const other = showOther ? '#de5d7c' : INK;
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
        <path d={d.glyph} stroke={INK} />
        {d.join && <path d={d.join} stroke={other} />}
        {d.mark && <path d={d.mark} stroke={other} />}
      </g>
    </svg>
  );
}

export function ShareMeter({ share }: { share: number }) {
  const pctText = `${Math.floor(share * 1000) / 10}%`;
  return (
    <span title="Share of the ink on this card that comes from the person's own strokes">
      <span className="share-bar" aria-hidden="true">
        <span style={{ width: `${Math.max(2, share * 100)}%` }} />
      </span>{' '}
      <strong>{pctText}</strong> of the ink is their own strokes
    </span>
  );
}
