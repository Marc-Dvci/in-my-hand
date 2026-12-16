import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { LoadError } from '../components/LoadError';
import { CardReview } from '../components/CardReview';
import { moveGaps, wordsOf, type EditableWord } from '../core/alignment';
import { InkPad, type InkPadHandle } from '../components/InkPad';
import { Bank, inkOf, INKS, linePlacement, linesFromTyped, measureWriting, plainText, segmentLines, signatureHit, toCardLines, withoutInk, type CardLayout, type CardLine, type InkName, type Stroke } from '../core';
import { explain } from '../lib/backend';
import { readHandwriting, type ReadLine } from '../lib/api';
import { CARD_SIZES, readyForApproval, renderCard, type CardSize } from '../lib/cards';
import { addWritingSession, approveCard, createDraft, editDraft, getCard, getHand, loadBank, myMemberships, type Hand } from '../lib/data';
import { photoLines, strokesToPng, urlToDataUrl } from '../lib/ink';
import { IMPAIRED_SAMPLES } from '../lib/samples';
import { useSession } from '../lib/session';
import { useClock, useLoad } from '../lib/useLoad';

interface EditLine {
  words: EditableWord[];
  gaps?: ReadLine['gaps'];
  edited?: boolean;
  image?: string;
  /** The line as the writer is typing it, spaces included; the words are read from it. */
  raw?: string;
}

const GUIDE_SIZES = { small: 22, medium: 34, large: 50 } as const;
const INK_NAMES = Object.keys(INKS) as InkName[];

function toEdit(r: ReadLine, image?: string): EditLine {
  return { words: r.words, gaps: r.gaps, image };
}

export function Write() {
  const { active, db } = useSession();
  const [params] = useSearchParams();
  const id = Number(params.get('draft'));
  const { data, error, reload } = useLoad(async () => {
    const found = id ? await getCard(db, id) : null;
    if (id && (!found?.content || found.card.owner_id !== active?.userId || found.card.status !== 'draft')) throw new Error('This draft is unavailable.');
    return { found };
  }, [db, id, active?.userId]);
  if (error) return <LoadError error={error} reload={reload} />;
  return data ? <Composer draft={data.found} /> : <div className="shell">Loading…</div>;
}

function Composer({ draft }: { draft: Awaited<ReturnType<typeof getCard>> }) {
  const saved = draft?.content?.body;
  const draftId = useRef(draft?.card.id);
  const avoid = useRef(new Set<string>());
  const now = useClock();
  const minDate = new Date(now + 86400000).toISOString().slice(0, 10);
  const photoBox = useRef<HTMLElement>(null);
  const [failedRead, setFailedRead] = useState(false);
  const [drawing, setDrawing] = useState<Stroke[]>([]);
  const [changed, setChanged] = useState(false);
  const { active, db } = useSession();
  const me = active!.userId;
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const pad = useRef<InkPadHandle>(null);
  const [guides, setGuides] = useState<keyof typeof GUIDE_SIZES | 'off'>('large');
  const [step, setStep] = useState<'write' | 'confirm' | 'card'>(saved ? 'confirm' : 'write');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<(typeof IMPAIRED_SAMPLES)[number] | null>(() => IMPAIRED_SAMPLES.find((s) => s.id === params.get('sample')) ?? null);
  const [typed, setTyped] = useState('');
  const [lines, setLines] = useState<EditLine[]>(() => saved?.lines.map((l) => ({ words: l.words.map((w) => ({ text: w.text, crossed: !!w.crossed, underlined: !!w.underlined })) })) ?? []);
  const [placement, setPlacement] = useState<{ indent: number; gapBefore: number }[]>(() => saved?.lines.map((l) => ({ indent: l.indent ?? 0, gapBefore: l.gapBefore ?? 0 })) ?? []);
  const [readInfo, setReadInfo] = useState('');
  const [recipient, setRecipient] = useState(draft?.card.recipient ?? '');
  const [size, setSize] = useState<CardSize>(saved?.size ?? 'a6');
  const [ink, setInk] = useState<InkName | undefined>(saved?.ink);
  const [layout, setLayout] = useState<CardLayout | null>(null);
  const [before, setBefore] = useState<CardLayout | null>(null);
  const [sealOn, setSealOn] = useState(false);
  const [sealDate, setSealDate] = useState('');
  const [record, setRecord] = useState(false);
  const [written, setWritten] = useState<Stroke[]>([]);

  // Each step starts at the top of the page, where its result is.
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

  const { data, error, reload } = useLoad(async () => {
    const [own, memberships] = await Promise.all([getHand(db, me), myMemberships(db, me)]);
    return { own, memberships };
  }, [db, me]);

  const target: { ownerId: string; name: string; hand: Hand | null } | null = useMemo(() => {
    if (!data) return null;
    const wanted = draft ? me : params.get('for');
    if (wanted && wanted !== me) {
      const m = data.memberships.find((x) => x.owner_id === wanted);
      return m ? { ownerId: m.owner_id, name: m.hand?.display_name ?? 'them', hand: null } : null;
    }
    if (data.own) return { ownerId: me, name: data.own.display_name, hand: data.own };
    const m = data.memberships[0];
    return m ? { ownerId: m.owner_id, name: m.hand?.display_name ?? 'them', hand: null } : null;
  }, [data, params, me, draft]);
  useEffect(() => {
    if (photo && step === 'write' && data) {
      photoBox.current?.focus({ preventScroll: true });
      photoBox.current?.scrollIntoView({ block: 'start' });
    }
  }, [photo, step, data]);
  if (error) return <LoadError error={error} reload={reload} />;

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

  function acceptReading(next: EditLine[]) {
    setLines((prior) => Array.from({ length: Math.max(next.length, !changed ? prior.length : 0) }, (_, i) =>
      !changed && prior[i]?.edited ? prior[i] : next[i] ?? { words: [] }));
    setChanged(false);
  }
  async function read() {
    setBusy(true);
    setNote('');
    setReadInfo('');
    setFailedRead(false);
    try {
      let image: string;
      let lineImages: string[] = [];
      if (photo) {
        setWritten([]);
        image = await urlToDataUrl(photo.src);
        setPlacement([]);
      } else {
        const strokes = pad.current?.strokes() ?? drawing;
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
      const expected = res.ok && res.lines.length ? res.lines.length : photo?.text.split(' / ').length ?? 0;
      if (photo && expected && expected <= 8) lineImages = await photoLines(photo.src, expected).catch(() => []);
      if (res.ok && res.lines.length > 0) {
        acceptReading(res.lines.map((l, i) => toEdit(l, lineImages.length === res.lines.length ? lineImages[i] : undefined)));
        const issues = res.lines.some((l) => l.words.some((w) => w.doubt) || l.gaps?.length);
        const info = res.checked !== true ? 'Only one reader answered. Check every line.' :
          issues ? 'Two readers disagreed. Compare the marked words and possible omissions, then check every line.' :
          'The readers agreed on the words. Check names, punctuation and each line.';
        setReadInfo('Read on Amazon Bedrock in ' + (res.ms / 1000).toFixed(1) + ' s. ' + info);
      } else {
        setFailedRead(true);
        setNote(res.ok ? 'No writing was found. Type the lines or retry.' : res.message);
        const n = Math.max(1, lineImages.length || expected);
        if (changed || !lines.length) acceptReading(Array.from({ length: n }, (_, i) => ({ words: [], image: lineImages[i] })));
      }
      setStep('confirm');
    } catch (e) {
      setNote(explain(e));
      setFailedRead(true);
    } finally {
      setBusy(false);
    }
  }

  function useTyped() {
    setPhoto(null);
    setWritten([]);
    setNote('');
    setFailedRead(false);
    setReadInfo('');
    setChanged(true);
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

  async function refresh(rewrite: number[] = []) {
    const { glyphs } = await loadBank(db, me);
    // Words that read badly are written again with other ink, here and for the rest of this card.
    if (layout) for (const k of inkOf(layout, glyphs, rewrite)) avoid.current.add(k);
    setBefore(rewrite.length ? layout : null);
    setLayout(renderCard(new Bank(withoutInk(glyphs, avoid.current)), { lines: cardLines, joined: target!.hand?.joined, ...(ink ? { ink } : {}) }, size));
  }
  function update(i: number, patch: Partial<EditLine>) {
    setLines((prev) => prev.map((l,k) => {
      if (k !== i) return l;
      const gaps = l.gaps?.length && patch.words && !patch.gaps ? moveGaps(l.gaps, l.words, patch.words) : l.gaps;
      return { ...l, raw: undefined, gaps, ...patch, edited: true };
    }));
  }
  const pending = lines.reduce((n, l) => n + (l.gaps?.length ?? 0) + l.words.filter((w) => w.doubt).length, 0);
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
        setRecord(false);
        if (m) await addWritingSession(db, { x_height_mm: m.xHeightMm, steadiness: m.steadiness, guides: guides !== 'off', stroke_count: m.strokeCount });
      }
      if (isOwner) {
        avoid.current.clear();
        await refresh();
        setStep('card');
      } else {
        const card = await createDraft(db, {
          ownerId: target!.ownerId,
          recipient: recipient.trim() || null,
          body: { lines: cardLines, size },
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
    if (!layout || (approve && !readyForApproval(layout))) return;
    setBusy(true);
    setNote('');
    try {
      const body = { lines: cardLines, joined: target!.hand?.joined, size, ...(ink ? { ink } : {}) };
      if (draftId.current) await editDraft(db, draftId.current, body, plainText(cardLines));
      else {
        const card = await createDraft(db, { ownerId: me, recipient: recipient.trim() || null, body, plainText: plainText(cardLines) });
        draftId.current = card.id;
      }
      const id = draftId.current;
      if (approve) {
        await approveCard(db, id, layout, sealOn && sealDate ? new Date(sealDate + 'T08:00:00Z').toISOString() : null);
      }
      navigate('/cards/' + id);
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
            <p className="lede">Write at your own pace. Check each line before it becomes a card.</p>
            {photo ? (
              <figure ref={photoBox} tabIndex={-1} className="selected-photo" style={{ margin: 0 }}>
                <img src={photo.src} alt={`Handwriting sample: ${photo.title}`} style={{ border: '1px solid var(--rule)', borderRadius: 8 }} />
                <figcaption className="small muted">
                  {photo.title}. {photo.credit}
                </figcaption>
                <button className="btn quiet" disabled={busy} onClick={() => { setPhoto(null); setChanged(true); }}>
                  Write myself instead
                </button>
              </figure>
            ) : (
              <>
                <div className="pad-wrap">
                  <InkPad
                    ref={pad}
                    height={420}
                    initialStrokes={drawing}
                    onChange={(strokes) => { setDrawing(strokes); setChanged(true); }}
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
            <p className="small muted">Reading sends this image to Amazon Bedrock. Use only material you have permission to share. Typing skips this step.</p>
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
            <textarea maxLength={2000} aria-label="Type the card" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={'Dear Emma,\nHappy birthday!'} />
            <button className="btn ghost" style={{ marginTop: 10 }} disabled={busy} onClick={useTyped}>
              Use what I typed
            </button>
            <h2 style={{ marginTop: 36 }}>Or try a real sample</h2>
            <p className="muted small">Handwriting by people with Parkinson's disease, from Charcot's lectures. Public domain.</p>
            <div className="stack">
              {IMPAIRED_SAMPLES.map((s) => (
                <button key={s.id} className="btn ghost" disabled={busy} onClick={() => { if (s === photo) photoBox.current?.scrollIntoView({block:'start'});
                  else { setPhoto(s); setChanged(true); } setNote(''); }} style={{ justifyContent: 'flex-start', textAlign: 'left' }}>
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
          {failedRead && <button className="btn ghost" onClick={read} disabled={busy}>{busy ? 'Reading…' : 'Try reading again'}</button>}
          {pending > 0 && <p role="status">{pending} marked for review. Choose a reading or edit the line.</p>}
          {photo && <p className="small">Source image · {photo.title}. {active?.demo && 'The demo uses a separate sample hand to render your confirmed words.'}</p>}
          {readInfo && <p className="muted">{readInfo}</p>}
          {note && <p className="say warn">{note}</p>}
          {!photo && written.length > 0 && !lines.every((l) => l.image) && <img src={strokesToPng(written, { pad: 24, maxSide: 900 })} alt="Your original handwriting" />}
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
                    maxLength={600}
                    disabled={busy}
                    onChange={(e) => update(i, { raw: e.target.value, words: wordsOf(e.target.value, l.words) })}
                  />
                  {l.gaps?.map((gap, gi) => <div className="reading-choice" key={gi}>
                    <strong>Possible missing words “{gap.text}”</strong>
                    <div className="row">
                      <button className="btn ghost" onClick={() => {
                        const words = [...l.words];
                        words.splice(gap.before, 0, ...wordsOf(gap.text, []));
                        update(i, { words, gaps: l.gaps?.filter((g) => g !== gap).map((g) => ({ ...g, before: g.before > gap.before ? g.before + words.length - l.words.length : g.before })) });
                      }}>Insert {l.words[gap.before] ? 'before ' + l.words[gap.before].text : 'at end'}</button>
                      <button className="btn quiet" onClick={() => update(i, { gaps: l.gaps?.filter((_, j) => gi !== j) })}>Keep my line</button>
                    </div>
                  </div>)}
                  {l.words.map((w, wi) => w.doubt && <div key={wi} className="reading-choice">
                    <strong>Check word {wi + 1}</strong>
                    <div className="row">
                      {[w.text, w.alternative].map((choice, pick) => <button className="btn ghost" key={pick}
                        onClick={() => update(i, { words: choice ? l.words.map((v, k) => wi === k ? { ...v, text: choice, doubt: false } : v) : l.words.filter((_, k) => k !== wi) })}>
                        {choice ? (pick ? 'Use ' : 'Keep ') + choice : 'Remove this word'}
                      </button>)}
                    </div>
                  </div>)}
                  {l.words.length > 0 && <div className="word-chips">
                    <span className="small muted">Cross out or restore</span>
                    {l.words.map((w, wi) => <button key={wi} className={w.crossed ? 'crossed' : ''} aria-pressed={w.crossed}
                      onClick={() => update(i, { words: l.words.map((v, k) => k === wi ? { ...v, crossed: !v.crossed } : v) })}>{w.text}</button>)}
                  </div>}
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
              <input disabled={!!draft} id="to" type="text" value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="Emma" maxLength={60} />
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
          {sigHit && <p className="say guard">“{sigHit}” is the owner's name or initials. This name is blocked for this hand. Try a family nickname.</p>}
          <div className="row" style={{ marginTop: 20 }}>
            <button className="btn" onClick={makeCard} disabled={busy || pending > 0 || cardLines.length === 0 || !!sigHit}>
              {isOwner ? 'Write it in my hand' : `Send the draft to ${target.name}`}
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => {setNote('');setStep('write');}}>
              Back
            </button>
          </div>
        </section>
      )}

      {step === 'card' && layout && (
        <section>
          {photo && <p className="say">Text checked against {photo.title}. Letter shapes come from the bank shown below.</p>}
          <CardReview layout={layout} refresh={refresh} undo={before ? () => { setLayout(before); setBefore(null); } : undefined} lock={setBusy} busy={busy} />
          <label className="row" style={{ marginTop: 14 }}>
            Ink
            <select className="field" style={{ width: 'auto' }} value={INK_NAMES.find((k) => INKS[k].hex === layout.ink) ?? 'blue'} onChange={(e) => { const name = e.target.value as InkName; setInk(name); setLayout({ ...layout, ink: INKS[name].hex }); }}>
              {INK_NAMES.map((k) => <option key={k} value={k}>{INKS[k].label}</option>)}
            </select>
          </label>
          <div className="stack narrow" style={{ marginTop: 24 }}>
            <label className="row" style={{ fontWeight: 400 }}>
              <input type="checkbox" checked={sealOn} onChange={(e) => setSealOn(e.target.checked)} /> Seal it until a date
            </label>
            {sealOn && (
              <div>
                <label htmlFor="seal">Opens on</label>
                <input id="seal" type="date" value={sealDate} min={minDate} onChange={(e) => setSealDate(e.target.value)} />
                <p className="field-note">The app withholds the message until 08:00 UTC on this date. The check link still works.</p>
              </div>
            )}
            <div className="row">
              <button className="btn" onClick={() => saveAndApprove(true)} disabled={busy || (sealOn && sealDate < minDate) || !readyForApproval(layout)}>
                {sealOn ? 'Approve and seal' : 'Approve this card'}
              </button>
              <button className="btn ghost" onClick={() => saveAndApprove(false)} disabled={busy}>
                Keep as a draft
              </button>
              <button className="btn quiet" disabled={busy} onClick={() => setStep('confirm')}>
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
