import { LoadError } from '../components/LoadError';
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { InkPad, type InkPadHandle } from '../components/InkPad';
import { BANK_SECTIONS, bounds, glyphFromRow, normalizeCapture, smoothPathData, type Glyph } from '../core';
import { explain } from '../lib/backend';
import { addGlyphs, closureVotes, deleteGlyph, removeSamples, removeWordLetters, getHand, loadBankRows } from '../lib/data';
import { sampleHand, sampleHands } from '../lib/samples';
import { useSession } from '../lib/session';
import { useLoad } from '../lib/useLoad';

const BOX_H = 200;
const BASELINE = 128;
const XH = 44;

function GlyphPreview({ g }: { g: Glyph }) {
  const b = bounds(g.strokes);
  const pad = 0.3;
  const vb = `${b.minX - pad} ${Math.min(b.minY, -2) - pad} ${Math.max(b.maxX - b.minX, 1) + pad * 2} ${Math.max(b.maxY, 1) - Math.min(b.minY, -2) + pad * 2}`;
  return (
    <svg viewBox={vb} width={56} height={64} role="img" aria-label={`A banked ${g.ch}`}>
      <line x1={b.minX - pad} x2={b.maxX + pad} y1={0} y2={0} stroke="#c3d2ea" strokeWidth={0.04} />
      <path d={g.strokes.map((s) => smoothPathData(s, 3)).join('')} fill="none" stroke="#1b2f6b" strokeWidth={0.09} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Bank() {
  const { active, db } = useSession();
  const me = active!.userId;
  const [current, setCurrent] = useState<string>('a');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pads = useRef<(InkPadHandle | null)[]>([]);

  const { data, reload, error } = useLoad(async () => {
    const hand = await getHand(db, me);
    if (!hand) return { hand: null, glyphs: [] as Glyph[], closed: false, samples: [] };
    const [rows, votes, samples] = await Promise.all([loadBankRows(db, me), closureVotes(db, me), sampleHands()]);
    return { hand, glyphs: rows.map(glyphFromRow), closed: votes.length >= 2, samples };
  }, [db, me]);

  const byChar = useMemo(() => {
    const m = new Map<string, Glyph[]>();
    for (const g of data?.glyphs ?? []) if (!g.origin) m.set(g.ch, [...(m.get(g.ch) ?? []), g]);
    return m;
  }, [data]);
  const kept = useMemo(() => {
    const inWords = (data?.glyphs ?? []).filter((g) => g.origin);
    return { letters: inWords.length, words: new Set(inWords.map((g) => g.origin!.w)).size };
  }, [data]);

  if (error) return <LoadError error={error} reload={reload} />;
  if (!data) return <div className="shell">Loading…</div>;
  if (!data.hand) {
    return (
      <div className="shell narrow">
        <h1>My hand</h1>
        <p>
          You have no hand yet. <Link to="/home">Create it from your home page.</Link>
        </p>
      </div>
    );
  }
  if (data.closed) {
    return (
      <div className="shell narrow">
        <h1>My hand</h1>
        <p className="say guard">This hand is closed. Its letters can no longer be read or added to.</p>
      </div>
    );
  }

  const order = BANK_SECTIONS.flatMap((s) => s.chars);
  const nextChar = () => order.find((c, i) => i > order.indexOf(current) && (byChar.get(c)?.length ?? 0) < 3) ?? order.find((c) => (byChar.get(c)?.length ?? 0) < 3) ?? current;

  async function save() {
    setBusy(true);
    setMessage('');
    try {
      const items = pads.current
        .map((p) => p?.strokes() ?? [])
        .filter((s) => s.length > 0)
        .map((strokes) => ({ ch: current, n: normalizeCapture(strokes, { baselineY: BASELINE, xHeightPx: XH }), source: 'written' as const }));
      if (items.length === 0) {
        setMessage(`Write the ${current} in at least one box first.`);
        return;
      }
      await addGlyphs(db, items);
      pads.current.forEach((p) => p?.clear());
      await reload();
      setCurrent(nextChar());
    } catch (e) {
      setMessage(explain(e));
    } finally {
      setBusy(false);
    }
  }

  async function adopt(id: string) {
    setBusy(true);
    setMessage('');
    try {
      const hand = await sampleHand(id);
      await addGlyphs(db, hand.glyphs.map((g) => ({ ch: g.ch, n: g, source: 'sample' as const, note: `${hand.credit}, ${g.note}` })));
      await reload();
      setMessage(`Added ${hand.glyphs.length} letters from ${hand.name}.`);
    } catch (e) {
      setMessage(explain(e));
    } finally {
      setBusy(false);
    }
  }

  const samples = data.glyphs.filter((g) => g.source === 'sample').length;
  const extras = [...byChar.keys()].filter((ch) => !BANK_SECTIONS.some((s) => s.chars.includes(ch)));
  const variants = byChar.get(current) ?? [];
  return (
    <div className="shell">
      <h1>My hand</h1>
      <p className="lede">
        One example is enough. Put each letter on the dark line. Save more versions to vary repeated letters.
        Or <Link to="/write">start with a message</Link> and draw just the letters it needs.
      </p>

      <section className="two" style={{ alignItems: 'start' }}>
        <div>
          <h2>
            Write “<span style={{ fontFamily: 'var(--display)' }}>{current}</span>”
          </h2>
          <div className="boxes">
            {[0, 1, 2].map((i) => (
              <div className="pad-wrap" key={`${current}-${i}`}>
                <InkPad ref={(node) => { pads.current[i] = node; }} height={BOX_H} box={{ baselineY: BASELINE, xHeight: XH }} penWidth={3} ariaLabel={`Box ${i + 1} for the letter ${current}`} />
              </div>
            ))}
          </div>
          <div className="pad-tools">
            <button className="btn" onClick={save} disabled={busy}>
              Keep these
            </button>
            <button className="btn ghost" onClick={() => pads.current.forEach((p) => p?.clear())} disabled={busy}>
              Clear
            </button>
            <button className="btn quiet" onClick={() => setCurrent(nextChar())}>
              Skip
            </button>
          </div>
          {message && <p className="say">{message}</p>}
          {variants.length > 0 && (
            <>
              <h3 style={{ marginTop: 24 }}>Your {current} so far</h3>
              <div className="row">
                {variants.map((g) => (
                  <span key={g.id} className="row" style={{ gap: 2 }}>
                    <GlyphPreview g={g} /> <small>{g.source}</small>
                    <button
                      className="btn quiet small"
                      aria-label={`Remove this ${current}`}
                      onClick={async () => {
                        if (!window.confirm('Remove this version from future cards?')) return;
                        try { await deleteGlyph(db, g.id); await reload(); } catch (e) { setMessage(explain(e)); }
                      }}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
        <div>
          {[...BANK_SECTIONS, ...(extras.length ? [{ id: 'other', title: 'Other characters', chars: extras }] : [])].map((s) => (
            <div key={s.id} style={{ marginBottom: 18 }}>
              <h3>{s.title}</h3>
              <div className="letter-grid">
                {s.chars.map((c) => {
                  const n = byChar.get(c)?.length ?? 0;
                  return (
                    <button key={c} className={`${n >= 3 ? 'has3' : n === 2 ? 'has2' : n === 1 ? 'has1' : ''} ${c === current ? 'current' : ''}`} onClick={() => setCurrent(c)}>
                      {c}
                      {n > 0 && <small aria-hidden="true">{n}</small>}
                      <span className="visually-hidden">, {n} banked</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {kept.words > 0 && (
        <>
          <hr className="rule" />
          <section className="narrow" style={{ marginTop: 0 }}>
            <h2>Words from old letters</h2>
            <p className="muted">
              {kept.words} words ({kept.letters} letters) are kept whole, as they are written in your old letters, with
              their own joins. A card uses them, or runs of letters from them, wherever its words come up, and joins the
              letters above between them.
            </p>
            <button className="btn ghost" disabled={busy} onClick={async () => {
              if (!window.confirm('Remove the words kept from old letters? Letters chosen one by one, and approved cards, stay intact.')) return;
              setBusy(true);
              try { await removeWordLetters(db, me); await reload(); setMessage('Words from old letters removed.'); }
              catch (e) { setMessage(explain(e)); } finally { setBusy(false); }
            }}>Remove these words</button>
          </section>
        </>
      )}

      <hr className="rule" />
      <section className="narrow" style={{ marginTop: 0 }}>
        <h2>Lend your bank a sample hand</h2>
        <p className="muted">
          To try the app before writing your own letters, add the letters of a writer from the UJI Pen Characters set
          (CC BY 4.0). They are marked as sample letters in your bank, and you can remove them any time. Captured letters take priority, followed by accepted traces. Remove an existing sample before adding another.
        </p>
        <div className="row">
          {samples > 0 && <button className="btn ghost" disabled={busy} onClick={async () => {
            if (!window.confirm('Remove all sample letters? Captured letters, traces and approved cards stay intact.')) return;
            setBusy(true);
            try { await removeSamples(db, me); await reload(); setMessage('Sample letters removed.'); }
            catch (e) { setMessage(explain(e)); } finally { setBusy(false); }
          }}>Remove all {samples} sample letters</button>}
          {data.samples.map((h) => (
            <button key={h.id} className="btn ghost" disabled={busy || samples > 0} onClick={() => adopt(h.id)}>
              {h.name}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
