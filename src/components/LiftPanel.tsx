import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { LiftedLetter } from '../core/lift';
import { explain } from '../lib/backend';
import { addTraces, decideTraces, updateHand, type LetterPage } from '../lib/data';
import { chooseLetters, drawFound, findLetters, normalized, wordLetters, type Found } from '../lib/lifting';
import { useSession } from '../lib/session';

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** The photo with the path the finder followed over every letter, drawn in reading order. */
export function InkTrail({ found, letters, onDone, overlay }: { found: Found; letters: LiftedLetter[]; onDone: () => void; overlay?: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const W = found.image.naturalWidth * found.scale;
    const H = found.image.naturalHeight * found.scale;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = c.getBoundingClientRect().width || 800;
    const k = cssW / W;
    c.width = Math.round(cssW * dpr);
    c.height = Math.round(H * k * dpr);
    const ctx = c.getContext('2d')!;
    // Letters already followed are kept on their own layer, so each frame only draws the pen's present place.
    const done2 = document.createElement('canvas');
    done2.width = c.width;
    done2.height = c.height;
    const kept = done2.getContext('2d')!;
    kept.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
    const order = letters.slice().sort((a, b) => a.line - b.line || a.wordIndex - b.wordIndex || a.index - b.index);
    const total = Math.min(7000, Math.max(2600, order.length * 11));
    const each = 420;
    const step = order.length > 1 ? (total - each) / (order.length - 1) : 0;
    const lens = order.map((l) => l.strokes.map((s) => s.slice(1).reduce((t, p, i) => t + Math.hypot(p[0] - s[i][0], p[1] - s[i][1]), 0)));
    const least = 1.6 / k;
    /** Follows a letter's strokes for `part` of their length, at the width of the ink. */
    const follow = (on: CanvasRenderingContext2D, i: number, part: number) => {
      let left = lens[i].reduce((a, b) => a + b, 0) * part;
      on.strokeStyle = '#1f4fc4';
      on.lineCap = 'round';
      for (const s of order[i].strokes) {
        for (let q = 1; q < s.length && left > 0; q += 1) {
          const seg = Math.hypot(s[q][0] - s[q - 1][0], s[q][1] - s[q - 1][1]);
          const f = Math.min(1, left / (seg || 1));
          on.lineWidth = Math.max(least, ((s[q - 1][2] ?? 0) + (s[q][2] ?? 0)) / 2);
          on.beginPath();
          on.moveTo(s[q - 1][0], s[q - 1][1]);
          on.lineTo(s[q - 1][0] + (s[q][0] - s[q - 1][0]) * f, s[q - 1][1] + (s[q][1] - s[q - 1][1]) * f);
          on.stroke();
          left -= seg;
        }
        if (left <= 0) return;
      }
    };
    let raf = 0;
    let finished = 0;
    const t0 = performance.now();
    const paint = (now: number) => {
      const t = reduced() ? total + each : now - t0;
      const at = (i: number) => Math.min(1, Math.max(0, (t - i * step) / each));
      while (finished < order.length && at(finished) >= 1) {
        follow(kept, finished, 1);
        finished += 1;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(done2, 0, 0);
      ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
      for (let i = finished; i < order.length && at(i) > 0; i += 1) follow(ctx, i, at(i));
      if (t < total + each) raf = requestAnimationFrame(paint);
      else done.current();
    };
    raf = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(raf);
  }, [found, letters]);
  return (
    <div className="ink-trail">
      <img src={found.image.src} alt="The old letter, with the path followed over each letter found" />
      <canvas ref={canvas} aria-hidden="true" />
      {overlay}
    </div>
  );
}

function Thumb({ found, letter, on, onToggle }: { found: Found; letter: LiftedLetter; on: boolean; onToggle: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawFound(ref.current, found, letter);
  }, [found, letter]);
  return (
    <button type="button" className={`found-thumb${on ? ' on' : ''}`} aria-pressed={on} onClick={onToggle} title={`“${letter.ch}” in “${letter.word}”, line ${letter.line}`}>
      <canvas ref={ref} width={168} height={168} aria-label={`“${letter.ch}” from “${letter.word}”, line ${letter.line}`} />
    </button>
  );
}

/**
 * Finds the letters of a read letter in its ink, shows them, and puts the chosen ones in the hand:
 * straight into the bank for the owner, as letters to accept for a relative.
 */
export function LiftPanel({ page, ownerName, isOwner, joined, onSaved }: { page: LetterPage; ownerName: string; isOwner: boolean; joined: boolean; onSaved: () => void }) {
  const { db } = useSession();
  const [state, setState] = useState<'idle' | 'finding' | 'tracing' | 'review' | 'saving' | 'saved'>('idle');
  const [found, setFound] = useState<Found | null>(null);
  const [picked, setPicked] = useState<Set<LiftedLetter>>(new Set());
  const [join, setJoin] = useState(true);
  const [words, setWords] = useState(true);
  const [note, setNote] = useState('');
  const lines = page.transcript?.lines.map((l) => l.text) ?? [];
  const chosen = useMemo(() => (found ? chooseLetters(found.result.letters) : null), [found]);
  const whole = useMemo(() => (found ? wordLetters(found.result, page.id) : []), [found, page.id]);
  const wordCount = useMemo(() => new Set(whole.map((l) => l.origin.w)).size, [whole]);

  async function find() {
    setNote('');
    setState('finding');
    try {
      const f = await findLetters(page.image, lines);
      const c = chooseLetters(f.result.letters);
      setFound(f);
      setPicked(new Set(c.picked));
      setState(c.groups.length ? 'tracing' : 'idle');
      if (!c.groups.length) setNote('No letters were found. Check that the reading has one entry per written line.');
    } catch (e) {
      setState('idle');
      setNote(explain(e));
    }
  }

  async function save() {
    if (!found) return;
    const list = [...picked];
    const kept = words ? whole : [];
    setState('saving');
    try {
      const ids = await addTraces(db, page.owner_id, page.id, [
        ...list.map((l) => ({ ch: l.ch, n: normalized(l) })),
        ...kept.map((l) => ({ ch: l.letter.ch, n: l.n, origin: l.origin })),
      ]);
      if (isOwner) {
        await decideTraces(db, ids, 'accepted');
        if (join && !joined) await updateHand(db, page.owner_id, { joined: true });
      }
      setState('saved');
      const what = kept.length ? `${list.length} letters and ${wordCount} whole words` : `${list.length} letters`;
      setNote(isOwner ? `${what} from this letter are now in your hand.` : `${what} are waiting for ${ownerName} to accept them on the family page.`);
      onSaved();
    } catch (e) {
      setState('review');
      setNote(explain(e));
    }
  }

  const count = chosen ? chosen.groups.reduce((n, g) => n + g.letters.length, 0) : 0;
  return (
    <section className="lift">
      <h2>Find the letters in the ink</h2>
      {state === 'idle' && (
        <>
          <p>
            The app follows the ink of every word in the reading and cuts it where the pen joins one letter to the
            next. Each letter it keeps is ink from this photo: the path of the pen, and how wide the ink is along it. You choose which letters go into {isOwner ? 'your' : `${ownerName}'s`} hand.
          </p>
          <button className="btn" onClick={find} disabled={lines.length === 0}>
            Find the letters
          </button>
        </>
      )}
      {state === 'finding' && (
        <div className="ink-trail scanning">
          <img src={page.image} alt="The old letter while its letters are found" />
          <p className="trail-note" role="status">Following the ink of {lines.length} lines…</p>
        </div>
      )}
      {found && (state === 'tracing' || state === 'review' || state === 'saving' || state === 'saved') && (
        <InkTrail found={found} letters={found.result.letters} onDone={() => setState((s) => (s === 'tracing' ? 'review' : s))} />
      )}
      {found && chosen && (state === 'review' || state === 'saving' || state === 'saved') && (
        <>
          <p className="lede" role="status">
            {count} letters for {chosen.groups.length} characters, found in {(found.ms / 1000).toFixed(1)} s. The best of each is selected: tap a letter to add or remove it.
            {wordCount > 0 && <> {wordCount} words came out clean enough to keep whole.</>}
          </p>
          <div className="found-grid">
            {chosen.groups.map((g) => (
              <div className="found-group" key={g.ch}>
                <span className="found-ch" aria-hidden="true">{g.ch}</span>
                {g.letters.map((l, i) => (
                  <Thumb
                    key={i}
                    found={found}
                    letter={l}
                    on={picked.has(l)}
                    onToggle={() =>
                      setPicked((p) => {
                        const next = new Set(p);
                        if (next.has(l)) next.delete(l);
                        else next.add(l);
                        return next;
                      })
                    }
                  />
                ))}
              </div>
            ))}
          </div>
          {wordCount > 0 && (
            <label className="check">
              <input type="checkbox" checked={words} onChange={(e) => setWords(e.target.checked)} /> Also keep {wordCount} whole words as they are written, with their own joins. New cards use them where their words, or parts of them, come up.
            </label>
          )}
          {isOwner && !joined && (
            <label className="check">
              <input type="checkbox" checked={join} onChange={(e) => setJoin(e.target.checked)} /> Join the letters on my cards, as this letter does
            </label>
          )}
          {state !== 'saved' ? (
            <button className="btn" onClick={save} disabled={picked.size === 0 || state === 'saving'}>
              {state === 'saving' ? 'Saving…' : isOwner ? `Add ${picked.size} letters to my hand` : `Send ${picked.size} letters for ${ownerName} to accept`}
            </button>
          ) : (
            isOwner && (
              <p>
                <Link className="btn" to="/write">
                  Write a card
                </Link>
              </p>
            )
          )}
        </>
      )}
      {note && <p className={`say ${state === 'saved' ? 'ok' : 'warn'}`}>{note}</p>}
    </section>
  );
}
