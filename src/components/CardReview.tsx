import { useRef, useState } from 'react';
import { normalizeCapture, type CardLayout } from '../core';
import { explain } from '../lib/backend';
import { addGlyphs } from '../lib/data';
import { useSession } from '../lib/session';
import { CardView, ShareMeter } from './CardView';
import { InkPad, type InkPadHandle } from './InkPad';
import { ReadBack } from './ReadBack';

function AddLetter({ ch, refresh, lock }: { ch: string; refresh: () => Promise<void>; lock: (busy: boolean) => void }) {
  const { db } = useSession();
  const pad = useRef<InkPadHandle>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  async function save() {
    const strokes = pad.current?.strokes() ?? [];
    if (!strokes.length) return setNote('Draw this character first.');
    try {
      lock(true);
      setSaving(true);
      const n = normalizeCapture(strokes, { baselineY: 128, xHeightPx: 44 });
      if (n.strokes.every((stroke) => stroke.length === 1)) return setNote('Draw a short stroke so the mark is visible.');
      await addGlyphs(db, [{ ch, n, source: 'written' }]);
      await refresh();
    } catch (e) { setNote(explain(e)); }
    finally { lock(false); setSaving(false); }
  }
  return <div className="stack">
    <strong>Draw “{ch}” on the dark line. Include any accent.</strong>
    <div className="pad-wrap"><InkPad ref={pad} height={200} box={{ baselineY: 128, xHeight: 44 }} ariaLabel={'Draw ' + ch} /></div>
    <div className="row">
      <button className="btn" onClick={save} disabled={saving}>Save “{ch}” and update card</button>
      <button className="btn ghost" onClick={() => pad.current?.clear()} disabled={saving}>Clear</button>
    </div>
    {note && <p role="alert">{note}</p>}
  </div>;
}

/** The card before approval. `refresh` writes it again, with other ink for the words given; `undo` goes
 * back to the version before that. */
export function CardReview({ layout, refresh, undo, lock, busy }: { layout: CardLayout; refresh: (rewrite?: number[]) => Promise<void>; undo?: () => void; lock: (busy: boolean) => void; busy: boolean }) {
  const missing = [...new Set([...layout.missing, ...layout.fallbacks])];
  const unsupported = missing.filter((ch) => !/^[\p{L}\p{N}\p{P}]$/u.test(ch));
  return <div className="card-wrap">
    <CardView layout={layout} label={'Preview of ' + layout.text} />
    <div className="card-meta">
      <ShareMeter share={layout.realShare} lengths={layout.inkMm} />
      <span>x-height {layout.xHeightMm.toFixed(1)} mm</span>
    </div>
    {unsupported.length ? <p className="say warn">Unsupported symbols {unsupported.join(' ')}. Change the words before approval.</p>
      : missing.length ? <>
        <p className="say warn" role="status">Missing {missing.length} distinct characters. Add each once to fill the gaps. {missing.join(' ')}</p>
        <AddLetter key={missing[0]} ch={missing[0]} refresh={refresh} lock={lock} />
      </> : !layout.totalLength && <p role="alert">This card has no usable ink yet.</p>}
    {!missing.length && !layout.overflow && layout.totalLength > 0 && <ReadBack layout={layout} rewrite={refresh} undo={undo} busy={busy} />}
    {layout.overflow && <p className="say warn">The message is too long. Shorten it or choose a larger card.</p>}
  </div>;
}
