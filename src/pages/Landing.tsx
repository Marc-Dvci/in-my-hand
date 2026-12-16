import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { InkTrail } from '../components/LiftPanel';
import { Bank, layoutCard, linesFromTyped, makeGlyph, smoothPathData, type Glyph } from '../core';
import { explain } from '../lib/backend';
import { chooseLetters, findLetters, normalized, wordLetters, type Found } from '../lib/lifting';
import { LETTER_SAMPLES, sampleHand } from '../lib/samples';

export function GuardRules() {
  return <ul className="guard-list">
    <li><strong>The letter bank is private.</strong> Only the owner's session can load the stored shapes. A carer sees their own drafts. Invited family can see drafts, released cards and the archive.</li>
    <li><strong>The owner approves.</strong> PostgreSQL checks the letter shapes against the stored versions and the message. It measures the ink from captures, letters from old letters, samples and added marks.</li>
    <li><strong>Checking is separate from reading.</strong> A check link shows the approving account and date. The opening link reveals the card when released. The owner can replace it.</li>
    <li><strong>This is for cards.</strong> The app blocks configured names and initials. It cannot verify the person holding the pen or control copies of exported ink. Keep signatures out of the bank.</li>
    <li><strong>A seal delays access.</strong> The database withholds a sealed message until its date. Two family members can close a hand to future approvals. Keep your own copies of released cards.</li>
  </ul>;
}

const LETTER = LETTER_SAMPLES[0];
const START = 'Dear Mary,\nI hope the sea is warm\nand that you are all well.\nOur love to you all,';
/** Inks that tell the pieces of a card apart, on the card and around their source on the old letter. */
const PIECE_INK = ['#c2410c', '#0f766e', '#7c3aed', '#be123c', '#1d4ed8', '#a16207'];

type Box = [number, number, number, number];

interface Piece {
  /** Where the piece's ink comes from on the old letter, in finder pixels. */
  box: Box;
  /** Letters in it. */
  size: number;
  /** A word of the card written whole by a word of the old letter. */
  whole: boolean;
}

/** A new card in the hand of the 1897 letter: letters and words lifted live in this browser, nothing stored. */
function useCard(found: Found | null, fallback: Glyph[], text: string) {
  return useMemo(() => {
    if (!found) return null;
    const { picked } = chooseLetters(found.result.letters, 0.8);
    const singles = [...picked];
    const words = wordLetters(found.result, 'p');
    const lifted = [
      ...singles.map((l, i) => makeGlyph(`l${i}`, l.ch, normalized(l), 'traced')),
      ...words.map((w, i) => ({ ...makeGlyph(`w${i}`, w.letter.ch, w.n, 'traced'), origin: w.origin })),
    ];
    const all = [...lifted, ...fallback];
    const byId = new Map(all.map((g) => [g.id, g]));
    const letterOf = (id: string) => (id[0] === 'l' ? singles[Number(id.slice(1))] : id[0] === 'w' ? words[Number(id.slice(1))].letter : null);
    const layout = layoutCard(linesFromTyped(text), new Bank(all), { joined: true, seed: 5, widthMm: 148, heightMm: 105, marginMm: 12, maxXHeightMm: 6.5, penMm: 0.5, wrapBelowMm: 3 });
    // Each placed letter belongs to a piece: a run from an old word, or a letter of its own.
    const pieceOf: number[] = [];
    const pieces: Piece[] = [];
    const union = (ids: string[]): Box | null => {
      const boxes = ids.map(letterOf).filter((l) => l !== null).map((l) => l!.box);
      if (!boxes.length) return null;
      return [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
    };
    const inRun = new Map<number, number>();
    for (const r of layout.runs ?? []) {
      const ids = layout.placed.slice(r.first, r.first + r.count).map((p) => p.glyphId.replace(/~$/, ''));
      const box = union(ids);
      if (!box) continue;
      const a = byId.get(ids[0])?.origin;
      const whole = !!a && r.from === 0 && r.to === a.n;
      for (let k = r.first; k < r.first + r.count; k += 1) inRun.set(k, pieces.length);
      pieces.push({ box, size: r.count, whole });
    }
    layout.placed.forEach((p, k) => {
      if (inRun.has(k)) pieceOf[k] = inRun.get(k)!;
      else {
        const box = union([p.glyphId.replace(/~$/, '')]);
        pieceOf[k] = box ? pieces.push({ box, size: 1, whole: false }) - 1 : -1;
      }
    });
    const glyphPaths = layout.paths.filter((p) => p.kind === 'glyph');
    let n = 0;
    const marks: { d: string; sample: boolean; piece: number }[] = [];
    layout.placed.forEach((item, k) => {
      const g = byId.get(item.glyphId.replace(/~$/, ''));
      for (let s = 0; s < (g?.strokes.length ?? 0) && n < glyphPaths.length; s += 1)
        marks.push({ d: smoothPathData(glyphPaths[n++].points, 3), sample: g?.source === 'sample', piece: pieceOf[k] });
    });
    const joins = layout.paths.filter((p) => p.kind !== 'glyph').map((p) => smoothPathData(p.points, 3)).join('');
    const sampled = [...new Set(layout.placed.filter((p) => byId.get(p.glyphId.replace(/~$/, ''))?.source === 'sample').map((p) => p.ch))];
    const cardWords = text.split(/\s+/).filter(Boolean).length;
    return { layout, marks, joins, sampled, pieces, cardWords, keptWords: new Set(words.map((w) => w.origin.w)).size, letters: singles.length };
  }, [found, fallback, text]);
}

type Card = NonNullable<ReturnType<typeof useCard>>;

/** Outlines on the old letter around where each piece of the card comes from. */
function Sources({ found, card }: { found: Found; card: Card }) {
  const W = found.image.naturalWidth * found.scale;
  const H = found.image.naturalHeight * found.scale;
  const pad = found.result.xHeight * 0.25;
  return (
    <svg className="sources" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      {card.pieces.map((p, i) => (
        <rect key={i} x={p.box[0] - pad} y={p.box[1] - pad} width={p.box[2] - p.box[0] + 2 * pad} height={p.box[3] - p.box[1] + 2 * pad} rx={pad}
          fill={PIECE_INK[i % PIECE_INK.length]} fillOpacity={0.12} stroke={PIECE_INK[i % PIECE_INK.length]} strokeWidth={Math.max(2.5, found.result.penPx * 0.9)} />
      ))}
    </svg>
  );
}

function NewCard({ found, card, text, sources }: { found: Found; card: Card; text: string; sources: boolean }) {
  const { layout, marks, joins, sampled, pieces } = card;
  const whole = pieces.filter((p) => p.whole).length;
  const runs = pieces.filter((p) => p.size > 1 && !p.whole).length;
  return (
    <figure className="new-card">
      <svg className="card-sheet" viewBox={`0 0 ${layout.widthMm} ${layout.heightMm}`} role="img" aria-label={text}>
        <g fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth={layout.penMm}>
          {marks.map((m, i) => (
            <path key={i} d={m.d} stroke={m.sample ? '#9aa6bf' : sources && m.piece >= 0 ? PIECE_INK[m.piece % PIECE_INK.length] : '#1b2f6b'} />
          ))}
          <path d={joins} stroke="#1b2f6b" />
        </g>
      </svg>
      <figcaption className="small" role="status">
        Found in the 1897 letter in {(found.ms / 1000).toFixed(1)} s, in this browser: {card.letters} chosen letters and {card.keptWords} words clean enough to keep whole.
        {' '}On this card, {whole} {whole === 1 ? 'word is' : 'words are'} the writer’s own, whole, and {runs} {runs === 1 ? 'is' : 'are'} built from runs of their letters, with their joins.
        {sampled.length > 0 && <> No clean <span className="mono">{sampled.join(' ')}</span> was found in the letter: those come from sample writer UJI-W11, in grey.</>}
      </figcaption>
    </figure>
  );
}

export function Landing() {
  const [found, setFound] = useState<Found | null>(null);
  const [fallback, setFallback] = useState<Glyph[]>([]);
  const [state, setState] = useState<'idle' | 'finding' | 'tracing' | 'done'>('idle');
  const [error, setError] = useState('');
  const [text, setText] = useState(START);
  const [sources, setSources] = useState(false);
  const card = useCard(found, fallback, text);

  async function find() {
    setError('');
    setState('finding');
    try {
      const [f, uji] = await Promise.all([findLetters(LETTER.src, [...LETTER.lines]), sampleHand('uji-w11')]);
      setFallback(uji.glyphs.map((g, i) => makeGlyph(`s${i}`, g.ch, g, 'sample')));
      setFound(f);
      setState('tracing');
    } catch (e) {
      setError(explain(e));
      setState('idle');
    }
  }

  return <div className="shell">
    <section className="hero-lift">
      <div className="intro">
        <h1>In My Hand</h1>
        <p className="tagline">Write with the hand you have.<br />Your family reads the hand you had.</p>
        <p className="desktop-intro">For anyone whose handwriting has changed with Parkinson’s, a stroke or a tremor. Photograph letters written years ago: the app finds every letter and word in the ink, and new cards come out in that hand, built from the writer’s own words and joins. Try it on a letter from 1897.</p>
      </div>
      <div className="lift-demo">
        <figure className="old-letter">
          {found && state !== 'finding' ? (
            <InkTrail found={found} letters={found.result.letters} onDone={() => setState('done')} overlay={sources && card && state === 'done' ? <Sources found={found} card={card} /> : null} />
          ) : (
            <div className={`ink-trail${state === 'finding' ? ' scanning' : ''}`}>
              <img src={LETTER.src} alt="A handwritten letter from Tuskegee, 8 January 1897" />
              {state === 'finding' && <p className="trail-note" role="status">Following the ink of 22 lines…</p>}
            </div>
          )}
          <figcaption className="small muted">Unsigned letter from Tuskegee Institute, 8 January 1897. National Park Service, public domain. <Link to="/credits">Source</Link></figcaption>
        </figure>
        <div className="new-side">
          {state === 'idle' || state === 'finding' ? (
            <div className="stack">
              <h2>Bring this hand back</h2>
              <p>The app follows the ink of every word, cuts it where the pen joins one letter to the next and keeps each letter’s pen path. Then it writes whatever you type in that hand: whole words where the letter has them, runs of letters with their own joins where it does not.</p>
              <button className="btn" onClick={find} disabled={state === 'finding'}>{state === 'finding' ? 'Finding the letters…' : 'Find the letters'}</button>
              <p className="small muted">Runs in this browser. No account, nothing stored.</p>
              {error && <p className="say warn">{error}</p>}
            </div>
          ) : found && card && (
            <div className={`stack reveal${state === 'done' ? ' in' : ''}`}>
              <NewCard found={found} card={card} text={text} sources={sources} />
              <label className="check sources-toggle">
                <input type="checkbox" checked={sources} onChange={(e) => setSources(e.target.checked)} /> Show where each piece comes from in the letter
              </label>
              <label htmlFor="say">Write something new</label>
              <textarea id="say" rows={4} maxLength={240} value={text} onChange={(e) => setText(e.target.value)} />
            </div>
          )}
        </div>
      </div>
      <div className="row try-next">
        <Link className="btn" to="/start?demo=1">Try the demo family</Link>
        <Link className="btn ghost" to="/start">Use my own hand</Link>
      </div>
    </section>
    <section className="steps">
      <div><h2>Photograph old letters</h2><p>Amazon Bedrock reads each page. The app finds every letter in the ink. The family chooses which ones go into the hand. <Link to="/how#lift">How the letters are found</Link></p></div>
      <div><h2>Write as you can today</h2><p>Type, or write with a shaky hand. Two readers on Amazon Bedrock compare your handwriting. You choose the words when they disagree.</p></div>
      <div><h2>Approve the card</h2><p>A helper can prepare a draft. Only you approve the ink. Print it at actual size, send it to a pen plotter or share a link.</p></div>
    </section>
    <section className="two">
      <div><h2>1859 or 1869?</h2>
        <p>Two readers saw different years on this page. Compare the date yourself in the demo family.</p>
        <Link to="/start?demo=1&next=%2Fwrite%3Fsample%3Dcharcot-1879-metzger">Read the historical sample</Link>
      </div>
      <figure style={{ margin: 0 }}><img src="/samples/charcot-1879-metzger.png" alt="Catherine Metzger, 13 Octobre 1869" />
        <figcaption className="small muted">Charcot, 1879, figure 7, public domain. <Link to="/credits">Sources</Link></figcaption>
      </figure>
    </section>
    <section><h2>Who controls the handwriting?</h2><GuardRules /><p><Link to="/how">How it works</Link></p></section>
  </div>;
}
