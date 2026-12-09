import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CardView, ShareMeter } from '../components/CardView';
import { InkPad, type InkPadHandle } from '../components/InkPad';
import { linePlacement, linesFromTyped, measureWriting, plainText, segmentLines, signatureHit, toCardLines, type CardLayout, type CardLine, type Stroke } from '../core';
import { explain } from '../lib/backend';
import { readHandwriting, type ReadLine } from '../lib/api';
import { CARD_SIZES, renderCard, type CardSize } from '../lib/cards';
import { addWritingSession, approveCard, createDraft, getHand, loadBank, myMemberships, saveRender, type Hand } from '../lib/data';
import { photoLines, strokesToPng, urlToDataUrl } from '../lib/ink';
import { IMPAIRED_SAMPLES } from '../lib/samples';
import { useSession } from '../lib/session';
import { useLoad } from '../lib/useLoad';

interface EditLine {
  words: { text: string; crossed: boolean; underlined: boolean; doubt?: boolean }[];
  image?: string;
  /** The line as the writer is typing it, spaces included; the words are read from it. */
  raw?: string;
}

const GUIDE_SIZES = { small: 22, medium: 34, large: 50 } as const;

function toEdit(r: ReadLine, image?: string): EditLine {
  return { words: r.words.map((w) => ({ text: w.text, crossed: !!w.crossed, underlined: !!w.underlined, doubt: !!w.doubt })), image };
}

function wordsOf(text: string, prev: EditLine['words']): EditLine['words'] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((t, i) => ({
      text: t,
      crossed: prev[i]?.text === t ? prev[i].crossed : false,
      underlined: prev[i]?.text === t ? prev[i].underlined : false,
      doubt: prev[i]?.text === t ? prev[i].doubt : false,
    }));
}

export function Write() {
  const { active, db } = useSession();
  const me = active!.userId;
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const pad = useRef<InkPadHandle>(null);
  const [guides, setGuides] = useState<keyof typeof GUIDE_SIZES | 'off'>('large');
  const [step, setStep] = useState<'write' | 'confirm' | 'card'>('write');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<(typeof IMPAIRED_SAMPLES)[number] | null>(null);
  const [typed, setTyped] = useState('');
  const [lines, setLines] = useState<EditLine[]>([]);
  const [placement, setPlacement] = useState<{ indent: number; gapBefore: number }[]>([]);
  const [readInfo, setReadInfo] = useState('');
  const [recipient, setRecipient] = useState('');
  const [size, setSize] = useState<CardSize>('a6');
  const [layout, setLayout] = useState<CardLayout | null>(null);
  const [sealOn, setSealOn] = useState(false);
  const [sealDate, setSealDate] = useState('');
  const [record, setRecord] = useState(false);
  const [written, setWritten] = useState<Stroke[]>([]);

  // Each step starts at the top of the page, where its result is.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  const { data } = useLoad(async () => {
    const [own, memberships] = await Promise.all([getHand(db, me), myMemberships(db, me)]);
    return { own, memberships };
  }, [db, me]);

  const target: { ownerId: string; name: string; hand: Hand | null } | null = useMemo(() => {
    if (!data) return null;
    const wanted = params.get('for');
    if (wanted && wanted !== me) {
      const m = data.memberships.find((x) => x.owner_id === wanted);
      return m ? { ownerId: m.owner_id, name: m.hand?.display_name ?? 'them', hand: null } : null;
    }
    if (data.own) return { ownerId: me, name: data.own.display_name, hand: data.own };
    const m = data.memberships[0];
    return m ? { ownerId: m.owner_id, name: m.hand?.display_name ?? 'them', hand: null } : null;
  }, [data, params, me]);

  if (!data) return <div className="shell">Loading…</div>;
  if (!target) {
    return (
      <div className="shell narrow">
        <h1>Write a card</h1>
        <p>
          Create your hand first, or join a family. <Link to="/home">Go to your home page.</Link>
        </p>
      </div>
    );
  }
  const isOwner = target.ownerId === me;
  const xh = guides === 'off' ? 0 : GUIDE_SIZES[guides];

  async function read() {
    setBusy(true);
    setNote('');
    setReadInfo('');
    try {
      let image: string;
      let lineImages: string[] = [];
      if (photo) {
        image = await urlToDataUrl(photo.src);
        setPlacement([]);
      } else {
        const strokes = pad.current?.strokes() ?? [];
        if (strokes.length === 0) {
          setNote('Write something first, or type it below.');
          return;
        }
        setWritten(strokes);
        const segs = segmentLines(strokes);
        setPlacement(linePlacement(segs, 0, pad.current?.size().width ?? 600));
        lineImages = segs.map((l) => strokesToPng(l.strokes.map((i) => strokes[i]), { pad: 10, maxSide: 900 }));
        image = strokesToPng(strokes, { pad: 24, maxSide: 1800 });
      }
      const res = await readHandwriting(active!.key, image, 'note');
      if (photo && res.ok && res.lines.length > 0 && res.lines.length <= 8) {
        // The photo cut into one strip per line read, so each reading sits next to its handwriting.
        lineImages = await photoLines(photo.src, res.lines.length).catch(() => []);
      }
      if (res.ok && res.lines.length > 0) {
        setLines(res.lines.map((l, i) => toEdit(l, lineImages.length === res.lines.length ? lineImages[i] : undefined)));
        if (lineImages.length !== res.lines.length) setLines((ls) => ls.map((l, i) => ({ ...l, image: lineImages[i] })));
        const doubts = res.lines.reduce((n, l) => n + l.words.filter((w) => w.doubt).length, 0);
        setReadInfo(
          `Read on Amazon Bedrock in ${(res.ms / 1000).toFixed(1)} s. ${res.checked === false ? 'Only one reader answered in time, so no word is marked: check each line.' : doubts > 0 ? `Two readers disagreed on ${doubts} word${doubts > 1 ? 's' : ''}, marked in yellow: check ${doubts > 1 ? 'them' : 'it'} first.` : 'Both readers agreed. Check each line.'}`,
        );
      } else {
        setNote(res.ok ? 'No writing was found. Type the lines instead.' : res.message);
        const n = Math.max(1, lineImages.length || (photo ? photo.text.split(' / ').length : 1));
        setLines(Array.from({ length: n }, (_, i) => ({ words: [], image: lineImages[i] })));
      }
      setStep('confirm');
    } finally {
      setBusy(false);
    }
  }

  function useTyped() {
    const cardLines = linesFromTyped(typed);
    if (cardLines.length === 0) {
      setNote('Type the card first.');
      return;
    }
    setLines(cardLines.map((l) => ({ words: l.words.map((w) => ({ text: w.text, crossed: !!w.crossed, underlined: !!w.underlined })) })));
    setPlacement(cardLines.map((l) => ({ indent: 0, gapBefore: l.gapBefore ?? 0 })));
    setStep('confirm');
  }

  const cardLines: CardLine[] = toCardLines(lines, placement);
  const sigHit = target.hand ? signatureHit(plainText(cardLines), target.hand.signature_words) : null;

  async function makeCard() {
    setBusy(true);
    setNote('');
    try {
      if (cardLines.length === 0) {
        setNote('The card has no words yet.');
        return;
      }
      if (record && written.length > 0) {
        const m = measureWriting(written);
        if (m) await addWritingSession(db, { x_height_mm: m.xHeightMm, steadiness: m.steadiness, guides: guides !== 'off', stroke_count: m.strokeCount });
      }
      if (isOwner) {
        const { bank } = await loadBank(db, me);
        setLayout(renderCard(bank, { lines: cardLines, joined: target!.hand?.joined }, size));
        setStep('card');
      } else {
        const card = await createDraft(db, {
          ownerId: target!.ownerId,
          recipient: recipient.trim() || null,
          body: { lines: cardLines },
          plainText: plainText(cardLines),
        });
        navigate(`/cards/${card.id}`);
      }
    } catch (e) {
      setNote(explain(e));
    } finally {
      setBusy(false);
    }
  }

  async function saveAndApprove(approve: boolean) {
    if (!layout) return;
    setBusy(true);
    setNote('');
    try {
      const card = await createDraft(db, {
        ownerId: me,
        recipient: recipient.trim() || null,
        body: { lines: cardLines, joined: target!.hand?.joined },
        plainText: plainText(cardLines),
      });
      await saveRender(db, card.id, layout);
      if (approve) await approveCard(db, card.id, sealOn && sealDate ? new Date(`${sealDate}T08:00:00Z`).toISOString() : null);
      navigate(`/cards/${card.id}`);
    } catch (e) {
      setNote(explain(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="shell">
      <h1>{isOwner ? 'Write a card' : `Draft a card for ${target.name}`}</h1>
      {!isOwner && (
        <p className="say guard">
          You can prepare the words. Only {target.name}, from {target.name}'s own session, can put {target.name}'s ink on
          the card and approve it.
        </p>
      )}

      {step === 'write' && (
        <section className="two" style={{ alignItems: 'start' }}>
          <div>
            <p className="lede">Write as you can today. Shaky, small, slow or with the other hand: it will be read, and you will check every line.</p>
            {photo ? (
              <figure style={{ margin: 0 }}>
                <img src={photo.src} alt={`Handwriting sample: ${photo.title}`} style={{ border: '1px solid var(--rule)', borderRadius: 8 }} />
                <figcaption className="small muted">
                  {photo.title}. {photo.credit}
                </figcaption>
                <button className="btn quiet" onClick={() => setPhoto(null)}>
                  Write myself instead
                </button>
              </figure>
            ) : (
              <>
                <div className="pad-wrap">
                  <InkPad
                    ref={pad}
                    height={420}
                    guides={xh ? { lineGap: Math.round(xh * 2.6), xHeight: xh, margin: 40 } : null}
                    penWidth={2.4}
                    ariaLabel="Writing surface. Write your card here with a finger, a pen or the mouse."
                  />
                </div>
                <div className="pad-tools">
                  <button className="btn ghost" onClick={() => pad.current?.undo()}>
                    Undo
                  </button>
                  <button className="btn ghost" onClick={() => pad.current?.clear()}>
                    Clear
                  </button>
                  <label className="row" style={{ margin: 0, fontWeight: 400 }}>
                    Guide lines
                    <select className="field" style={{ width: 'auto' }} value={guides} onChange={(e) => setGuides(e.target.value as typeof guides)}>
                      <option value="large">Large</option>
                      <option value="medium">Medium</option>
                      <option value="small">Small</option>
                      <option value="off">Off</option>
                    </select>
                  </label>
                </div>
                <label className="row small" style={{ fontWeight: 400, marginTop: 8 }}>
                  <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} /> Add this writing to my private practice record
                </label>
              </>
            )}
            <div className="row" style={{ marginTop: 16 }}>
              <button className="btn" onClick={read} disabled={busy}>
                {busy ? 'Reading…' : 'Read my writing'}
              </button>
            </div>
            {note && <p className="say warn">{note}</p>}
          </div>
          <div>
            <h2>Or type it</h2>
            <p className="muted small">For days when writing is not possible. Put ~tildes~ around a word to cross it out.</p>
            <textarea aria-label="Type the card" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={'Dear Emma,\nHappy birthday!'} />
            <button className="btn ghost" style={{ marginTop: 10 }} onClick={useTyped}>
              Use what I typed
            </button>
            <h2 style={{ marginTop: 36 }}>Or try a real sample</h2>
            <p className="muted small">Handwriting by people with Parkinson's disease, from Charcot's lectures. Public domain.</p>
            <div className="stack">
              {IMPAIRED_SAMPLES.map((s) => (
                <button key={s.id} className="btn ghost" onClick={() => setPhoto(s)} style={{ justifyContent: 'flex-start', textAlign: 'left' }}>
                  {s.title}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {step === 'confirm' && (
        <section>
          <h2>Is this what you wrote?</h2>
          {readInfo && <p className="muted">{readInfo}</p>}
          {note && <p className="say warn">{note}</p>}
          {photo && !lines.every((l) => l.image) && <img src={photo.src} alt={`The handwriting being read: ${photo.title}`} style={{ maxHeight: 160, border: '1px solid var(--rule)', borderRadius: 8 }} />}
          <div>
            {lines.map((l, i) => (
              <div className={`confirm-line ${l.image ? '' : 'no-image'}`} key={i}>
                <div>{l.image ? <img src={l.image} alt={`Line ${i + 1} as written`} /> : <span className="muted small">Line {i + 1}</span>}</div>
                <div>
                  <input
                    type="text"
                    aria-label={`Line ${i + 1}`}
                    value={l.raw ?? l.words.map((w) => w.text).join(' ')}
                    onChange={(e) => setLines(lines.map((x, k) => (k === i ? { ...x, raw: e.target.value, words: wordsOf(e.target.value, x.words) } : x)))}
                  />
                  {l.words.length > 0 && (
                    <div className="word-chips" aria-label="Tap a word to mark it crossed out">
                      {l.words.map((w, wi) => (
                        <button
                          key={wi}
                          className={`${w.crossed ? 'crossed' : ''} ${w.doubt ? 'doubt' : ''}`}
                          aria-pressed={w.crossed}
                          onClick={() =>
                            setLines(lines.map((x, k) => (k === i ? { ...x, words: x.words.map((ww, kk) => (kk === wi ? { ...ww, crossed: !ww.crossed } : ww)) } : x)))
                          }
                        >
                          {w.text}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn quiet" onClick={() => setLines([...lines, { words: [] }])}>
              Add a line
            </button>
            {lines.length > 1 && (
              <button className="btn quiet" onClick={() => setLines(lines.slice(0, -1))}>
                Remove the last line
              </button>
            )}
          </div>
          <div className="two" style={{ marginTop: 24 }}>
            <div>
              <label htmlFor="to">Who is it for?</label>
              <input id="to" type="text" value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="Emma" maxLength={60} />
            </div>
            <div>
              <label htmlFor="size">Card</label>
              <select id="size" className="field" value={size} onChange={(e) => setSize(e.target.value as CardSize)}>
                {Object.entries(CARD_SIZES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {sigHit && <p className="say guard">“{sigHit}” is the owner's name or initials. The hand never writes it, so a card can't hold it. Sign the card another way, such as “Grandpa”.</p>}
          <div className="row" style={{ marginTop: 20 }}>
            <button className="btn" onClick={makeCard} disabled={busy || cardLines.length === 0 || !!sigHit}>
              {isOwner ? 'Write it in my hand' : `Send the draft to ${target.name}`}
            </button>
            <button className="btn ghost" onClick={() => setStep('write')}>
              Back
            </button>
          </div>
        </section>
      )}

      {step === 'card' && layout && (
        <section>
          <div className="card-wrap">
            <CardView layout={layout} label={`The card in your hand: ${plainText(cardLines).replace(/\n/g, ' / ')}`} />
            <div className="card-meta">
              <ShareMeter share={layout.realShare} />
              <span>x-height {layout.xHeightMm.toFixed(1)} mm</span>
            </div>
            {layout.missing.length > 0 && (
              <p className="say warn">
                Your hand has no {layout.missing.map((c) => `“${c}”`).join(', ')} yet: there is a gap where it goes. A card is approved once every
                letter of it is in your hand. <Link to="/bank">Add it to your hand</Link>, or keep the card as a draft.
              </p>
            )}
            {layout.fallbacks.length > 0 && (
              <p className="say">
                {layout.fallbacks.map((c) => `“${c}”`).join(', ')} written without the accent: your hand has no accent mark for it yet.{' '}
                <Link to="/bank">Add the accents.</Link>
              </p>
            )}
            {layout.overflow && <p className="say warn">The text is long for this card. Choose a bigger card for more comfortable writing.</p>}
          </div>
          <div className="stack narrow" style={{ marginTop: 24 }}>
            <label className="row" style={{ fontWeight: 400 }}>
              <input type="checkbox" checked={sealOn} onChange={(e) => setSealOn(e.target.checked)} /> Seal it until a date
            </label>
            {sealOn && (
              <div>
                <label htmlFor="seal">Opens on</label>
                <input id="seal" type="date" value={sealDate} min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)} onChange={(e) => setSealDate(e.target.value)} />
                <p className="field-note">Until that day nobody can read it, you included. Its check link still works.</p>
              </div>
            )}
            <div className="row">
              <button className="btn" onClick={() => saveAndApprove(true)} disabled={busy || (sealOn && !sealDate) || layout.missing.length > 0}>
                {sealOn ? 'Approve and seal' : 'Approve this card'}
              </button>
              <button className="btn ghost" onClick={() => saveAndApprove(false)} disabled={busy}>
                Keep as a draft
              </button>
              <button className="btn quiet" onClick={() => setStep('confirm')}>
                Change the words
              </button>
            </div>
            {note && <p className="say warn">{note}</p>}
          </div>
        </section>
      )}
    </div>
  );
}
