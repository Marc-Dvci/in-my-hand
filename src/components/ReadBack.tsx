import { useEffect, useRef, useState } from 'react';
import { misreadWords, type CardLayout, type Misread } from '../core';
import { readHandwriting } from '../lib/api';
import { layoutToPng } from '../lib/ink';
import { useSession } from '../lib/session';

type State = { step: 'reading' } | { step: 'read'; misread: Misread[] } | { step: 'failed'; message: string };

/** A word without the punctuation around it. */
const bare = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

/**
 * Has the finished card read back, as the family will read it, and shows the words that came out as something else.
 * A card written with letters from an old photo is read on its own: a word of that photo may have been misread, and
 * its ink would then write the wrong word. Other cards are read when the writer asks.
 */
export function ReadBack({ layout, rewrite, undo, busy }: { layout: CardLayout; rewrite: (words: number[]) => Promise<void>; undo?: () => void; busy: boolean }) {
  const { active } = useSession();
  // What was read, by the writing it was read from: a card written again is read again, and one gone back to is not.
  const [known, setKnown] = useState<{ of: CardLayout['placed']; state: State }[]>([]);
  const key = active!.key;
  const asked = useRef<CardLayout['placed'] | null>(null);
  const old = (layout.inkMm?.traced ?? 0) > 0;
  // Choosing another ink changes the colour only: what was read stays true.
  const written = layout.placed;
  const state = known.find((k) => k.of === written)?.state;

  async function read() {
    const setState = (s: State) => setKnown((all) => [{ of: written, state: s }, ...all.filter((k) => k.of !== written)]);
    asked.current = written;
    setState({ step: 'reading' });
    const r = await readHandwriting(key, layoutToPng(layout), 'card');
    setState(r.ok ? { step: 'read', misread: misreadWords(layout.text, r.lines) } : { step: 'failed', message: r.code === 'DAILY_LIMIT' ? 'Reading is paused for today.' : 'The card could not be read back this time.' });
  }
  useEffect(() => {
    // One reading per card written: `asked` holds the card that was sent.
    if (!state && asked.current !== written && old && !layout.missing.length) void read();
  });

  if (!state) return <button className="btn quiet" onClick={read} disabled={busy || !layout.totalLength}>Have it read back</button>;
  if (state.step === 'reading') return <p className="say" role="status">Amazon Bedrock is reading the card back…</p>;
  if (state.step === 'failed') return <p className="say" role="status">{state.message} Read it yourself before you approve it.</p>;
  const back = undo && <button className="btn quiet" disabled={busy} onClick={undo}>Go back to the version before</button>;
  if (!state.misread.length) return <><p className="say ok" role="status">Read back on Amazon Bedrock: every word matches.</p>{back}</>;
  return (
    <div className="say warn" role="status">
      <p style={{ margin: 0 }}>
        Read back on Amazon Bedrock. {state.misread.length === 1 ? 'One word reads' : `${state.misread.length} words read`} differently:{' '}
        {state.misread.map((m, i) => <span key={m.index}>{i > 0 && ', '}“{bare(m.text)}” {m.read ? <>as “{bare(m.read)}”</> : 'was not read'}</span>)}.
      </p>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn ghost" disabled={busy} onClick={() => rewrite(state.misread.map((m) => m.index))}>
          Write {state.misread.length === 1 ? 'it' : 'them'} with other letters
        </button>
        {back}
      </div>
    </div>
  );
}
