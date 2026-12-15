import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { InkPad, type InkPadHandle } from '../components/InkPad';
import { LoadError } from '../components/LoadError';
import { Bank, bounds, layoutCard, linesFromTyped, makeGlyph, normalizeCapture, smoothPathData, type Stroke } from '../core';
import { sampleHand } from '../lib/samples';
import { useLoad } from '../lib/useLoad';

export function GuardRules() {
  return <ul className="guard-list">
    <li><strong>The letter bank is private.</strong> Only the owner's session can load the stored shapes. A carer sees their own drafts. Invited family can see drafts, released cards and the archive.</li>
    <li><strong>The owner approves.</strong> PostgreSQL checks the letter shapes against the stored versions and the message. It measures the ink from captures, accepted traces, samples and added marks.</li>
    <li><strong>Checking is separate from reading.</strong> A check link shows the approving account and date. The opening link reveals the card when released. The owner can replace it.</li>
    <li><strong>This is for cards.</strong> The app blocks configured names and initials. It cannot verify the person holding the pen or control copies of exported ink. Keep signatures out of the bank.</li>
    <li><strong>A seal delays access.</strong> The database withholds a sealed message until its date. Two family members can close a hand to future approvals. Keep your own copies of released cards.</li>
  </ul>;
}

const message = 'Dear Mia,\nSee you by the sea.\n\nLove, Dad';
const lines = linesFromTyped(message);

export function Landing() {
  const pad = useRef<InkPadHandle>(null);
  const [ink, setInk] = useState<Stroke[]>([]);
  const [example, setExample] = useState(false);
  const [highlight, setHighlight] = useState(true);
  const { data, error, reload } = useLoad(() => Promise.all([sampleHand('uji-w11'), sampleHand('uji-w02')]), []);
  const preview = useMemo(() => {
    if (!data) return null;
    const glyphs = data[0].glyphs.map((g, i) => makeGlyph(String(i), g.ch, g, 'sample'));
    const other = data[1].glyphs.find((g) => g.ch === 'e')!;
    const b = ink.length ? bounds(ink) : null;
    const valid = b && b.maxY - b.minY >= 5 && b.maxX - b.minX >= 4;
    const replacement = valid ? makeGlyph('mine', 'e', normalizeCapture(ink, {
      baselineY: b.maxY, xHeightPx: Math.max(b.maxY - b.minY, (b.maxX - b.minX) / 1.6),
    }), 'written') : example ? makeGlyph('example', 'e', other, 'sample') : null;
    const bank = new Bank(replacement ? [...glyphs.filter((g) => g.ch !== 'e'), replacement] : glyphs);
    const card = layoutCard(lines, bank, { seed: 17, widthMm: 148, heightMm: 94, marginMm: 13, maxXHeightMm: 6, penMm: 0.54, lineSpacing: 2.55 });
    const paths = card.paths.filter((p) => p.kind === 'glyph');
    let k = 0;
    const letters = card.placed.map((item) => {
      const glyph = bank.variants(item.ch).find((g) => g.id === item.glyphId)!;
      const d = glyph.strokes.map(() => smoothPathData(paths[k++].points, 3)).join('');
      return { ...item, d, width: item.s * glyph.width };
    });
    return { letters, valid };
  }, [data, example, ink]);

  return <div className="shell">
    <section className="hero">
      <div className="intro">
        <h1>In My Hand</h1>
        <p className="tagline">Write with the hand you have.<br />Your family reads the hand you had.</p>
        <p className="desktop-intro">If writing gets harder, you can still make a new card from letters you saved. Try replacing every <em>e</em> in this note.</p>
      </div>
      <div className="try-letter">
        <h2>Draw a small e</h2>
        <div className="pad-wrap">
          <InkPad ref={pad} height={138} box={{ baselineY: 105, xHeight: 72 }} penWidth={3.5} ariaLabel="Draw a lowercase e to change the card"
            onChange={(v) => { setExample(false); setInk(v); }} />
          {!ink.length && <span className="ghost-letter" aria-hidden="true">e</span>}
        </div>
        <div className="row">
          <button className="btn ghost" onClick={() => { pad.current?.clear(); setExample(true); }}>Try another writer’s e</button>
          <button className="btn quiet" onClick={() => pad.current?.clear()} disabled={!ink.length && !example}>Reset</button>
        </div>
        <p className="small muted">This drawing stays on this page.</p>
      </div>
      <figure className="example-note">
        {error ? <LoadError error={error} reload={reload} /> : preview ?
          <svg className="card-sheet" viewBox="0 0 148 94" role="img" aria-label={message}>
            <g stroke="#1b2f6b" fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth={0.54}>
              {preview.letters.map(({ ch, d, x, y, width }, i) => <g key={i}>
                <path d={d} stroke={highlight && ch === 'e' ? '#a02049' : undefined} />
                {highlight && ch === 'e' && <path className="guide" stroke="#b7335b" d={'M' + (x - 0.8) + ' ' + (y + 1.8) + 'h' + (width + 1.6)} />}
              </g>)}
            </g>
          </svg> : <img src="/example.svg" alt={message} />}
        <figcaption className="small" role="status">{preview?.valid ? 'Six letters came from your pen. The other shapes are from UJI-W11.' :
          ink.length ? 'Draw a larger loop to see it on the card.' :
          example ? 'Six letters now use UJI-W02’s e. Both writers are samples.' : 'The note starts with letters from sample writer UJI-W11.'}</figcaption>
        <label className="row small"><input type="checkbox" checked={highlight} onChange={(e) => setHighlight(e.target.checked)} /> Highlight each e</label>
      </figure>
      <div className="row try-next">
        <Link className="btn" to="/start?demo=1">Try the demo family</Link>
        <Link className="btn ghost" to="/start">Use my own hand</Link>
      </div>
    </section>
    <section className="steps">
      <div><h2>Save a few letters</h2><p>Start with a message. “Love, Dad” needs just eight different shapes. Draw them once or save variations for later. <Link to="/how#samples">Compare two writers.</Link></p></div>
      <div><h2>Check the words</h2><p>Type or use a pen. Two readers on Amazon Bedrock compare your handwriting. You choose the words when they disagree.</p></div>
      <div><h2>Approve the card</h2><p>A helper can prepare a draft. You review the ink and approve the result. Print it at actual size, download a PDF or send a link.</p></div>
    </section>
    <section className="two">
      <div><h2>1859 or 1869?</h2>
        <p>Two readers saw different years on this page. Compare the date yourself in the demo family.</p>
        <Link to="/start?demo=1&next=%2Fwrite%3Fsample%3Dcharcot-1879-metzger">Read the historical sample</Link>
      </div>
      <figure style={{ margin: 0 }}><img src="/samples/charcot-1879-metzger.png" alt="Catherine Metzger, 13 Octobre 1869" />
        <figcaption className="small muted">Charcot, 1879, figure 7. The demo family uses a separate UJI sample hand. <Link to="/credits">Sources</Link></figcaption>
      </figure>
    </section>
    <section><h2>Who controls the handwriting?</h2><GuardRules /><p><Link to="/how">How it works</Link></p></section>
  </div>;
}
