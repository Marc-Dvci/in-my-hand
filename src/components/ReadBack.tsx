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
export function ReadBack({ layout, rewrite, busy }: { layout: CardLayout; rewrite: (words: number[]) => Promise<void>; busy: boolean }) {
  const { active } = useSession();
  // What was read, and the writing it was read from: a card written again starts over.
  const [last, setLast] = useState<{ of: CardLayout['placed']; state: State } | null>(null);
  const key = active!.key;
  const asked = useRef<CardLayout['placed'] | null>(null);
  const old = (layout.inkMm?.traced ?? 0) > 0;
  // Choosing another ink changes the colour only: what was read stays true.
  const written = layout.placed;
  const state = last?.of === written ? last.state : null;

  async function read() {
    const setState = (s: State) => setLast({ of: written, state: s });
    asked.current = written;
    setState({ step: 'reading' });
    const r = await readHandwriting(key, layoutToPng(layout), 'note');
    if (asked.current !== written) return;
    setState(r.ok ? { step: 'read', misread: misreadWords(layout.text, r.lines) } : { step: 'failed', message: r.code === 'DAILY_LIMIT' ? 'Reading is paused for today.' : 'The card could not be read back this time.' });
  }
  useEffect(() => {
    // One reading per card written: `asked` holds the card that was sent.
    if (asked.current !== written && old && !layout.missing.length) void read();
  });

  if (!state) return <button className="btn quiet" onClick={read} disabled={busy || !layout.totalLength}>Have it read back</button>;
  if (state.step === 'reading') return <p className="say" role="status">Amazon Bedrock is reading the card back…</p>;
  if (state.step === 'failed') return <p className="say" role="status">{state.message} Read it yourself before you approve it.</p>;
  if (!state.misread.length) return <p className="say ok" role="status">Read back on Amazon Bedrock: every word matches.</p>;
  return (
    <div className="say warn" role="status">
      <p style={{ margin: 0 }}>
        Read back on Amazon Bedrock. {state.misread.length === 1 ? 'One word reads' : `${state.misread.length} words read`} differently:{' '}
        {state.misread.map((m, i) => <span key={m.index}>{i > 0 && ', '}“{bare(m.text)}” {m.read ? <>as “{bare(m.read)}”</> : 'was not read'}</span>)}.
      </p>
      <button className="btn ghost" style={{ marginTop: 10 }} disabled={busy} onClick={() => rewrite(state.misread.map((m) => m.index))}>
        Write {state.misread.length === 1 ? 'it' : 'them'} with other letters
      </button>
    </div>
  );
}
