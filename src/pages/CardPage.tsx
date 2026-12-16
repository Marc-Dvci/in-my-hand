import { LoadError } from '../components/LoadError';
import { CardReview } from '../components/CardReview';
import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { CardView, ShareMeter } from '../components/CardView';
import { Bank, inkOf, layoutToPlotterSvg, plainText, withoutInk, type CardLayout } from '../core';
import { explain } from '../lib/backend';
import { dateText, readyForApproval, renderCard } from '../lib/cards';
import { approveCard, deleteCard, getCard, getHand, loadBank, replaceLink, myMemberships } from '../lib/data';
import { download } from '../lib/ink';
import { useSession } from '../lib/session';
import { useClock, useLoad } from '../lib/useLoad';

export function CardActions({ layout, code, checkCode }: { layout: CardLayout; code: string; checkCode: string }) {
  const [copied, setCopied] = useState('');
  const [manual, setManual] = useState('');
  const origin = window.location.origin;
  const copy = async (what: string, url: string) => {
    setCopied('');
    setManual('');
    try {
      await navigator.clipboard.writeText(url);
      setCopied(what);
    } catch { setManual(url); }
  };
  return (
    <div className="stack" style={{ marginTop: 20 }}>
      <div className="row">
        <button className="btn" onClick={() => window.print()}>
          Print at true size
        </button>
        <button className="btn ghost" onClick={async () => {
            const { layoutToPdf } = await import('../lib/pdf');
            download(`in-my-hand.pdf`, layoutToPdf(layout));
          }}>
          Download PDF
        </button>
        <button className="btn ghost" onClick={() => download(`in-my-hand-plotter.svg`, layoutToPlotterSvg(layout), 'image/svg+xml')}>
          Pen plotter file (SVG)
        </button>
      </div>
      <div className="row">
        <button className="btn quiet" onClick={() => copy('open', `${origin}/card/${code}`)}>
          Copy the link to send
        </button>
        {checkCode && checkCode !== code && <>
        <button className="btn quiet" onClick={() => copy('check', `${origin}/check/${checkCode}`)}>
          Copy the check link
        </button>
        <Link className="btn quiet" to={`/check/${checkCode}`}>
          Open the check page
        </Link>
        </>}
        {manual && <label role="status">Copy this link manually
          <input type="text" readOnly value={manual} onFocus={(e) => e.target.select()} />
        </label>}
        {copied && (
          <span className="muted small" role="status">
            {copied === 'open' ? 'Card link copied.' : 'Check link copied.'}
          </span>
        )}
      </div>
    </div>
  );
}

export function CardPage() {
  const { id } = useParams();
  const { active, db } = useSession();
  const me = active!.userId;
  const navigate = useNavigate();
  const now = useClock();
  const [preview, setPreview] = useState<CardLayout | null>(null);
  const [before, setBefore] = useState<CardLayout | null>(null);
  const avoid = useRef(new Set<string>());
  const [showOther, setShowOther] = useState(false);
  const [sealOn, setSealOn] = useState(false);
  const [sealDate, setSealDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const { data, loading, error, reload } = useLoad(async () => {
    const found = await getCard(db, Number(id));
    if (!found) return null;
    const [hand, memberships] = await Promise.all([getHand(db, found.card.owner_id), myMemberships(db, me)]);
    return { ...found, ownerName: hand?.display_name ?? memberships.find((m) => m.owner_id === found.card.owner_id)?.hand?.display_name ?? 'the owner', hand };
  }, [db, id, me]);

  if (error) return <LoadError error={error} reload={reload} />;
  if (!data) return <div className="shell">{loading ? 'Loading…' : error || 'This card does not exist, or it is not yours to see.'}</div>;
  const { card, content, ownerName, hand } = data;
  const isOwner = card.owner_id === me;
  const sealed = card.status === 'approved' && card.open_at !== null && Date.parse(card.open_at) > now;
  const layout = content?.render ?? null;

  const minDate = new Date(now + 86400000).toISOString().slice(0, 10);
  async function rotate() {
    if (!window.confirm('Replace the opening link? The old link stops working. Copies already saved by readers stay with them.')) return;
    setBusy(true);
    try {
      await replaceLink(db, card.id);
      await reload();
      setNote('Opening link replaced. The check link stays the same.');
    } catch (e) { setNote(explain(e)); } finally { setBusy(false); }
  }
  async function ink(rewrite: number[] = []) {
    setBusy(true);
    setNote('');
    try {
      const { glyphs } = await loadBank(db, me);
      if (preview) for (const k of inkOf(preview, glyphs, rewrite)) avoid.current.add(k);
      setBefore(rewrite.length ? preview : null);
      setPreview(renderCard(new Bank(withoutInk(glyphs, avoid.current)), { ...content!.body, joined: hand?.joined ?? content!.body.joined }));
    } catch (e) {
      setNote(explain(e));
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!preview || !readyForApproval(preview)) return;
    setBusy(true);
    setNote('');
    try {
      await approveCard(db, card.id, preview, sealOn && sealDate ? new Date(`${sealDate}T08:00:00Z`).toISOString() : null);
      setPreview(null);
      await reload();
      window.scrollTo({ top: 0 });
    } catch (e) {
      setNote(explain(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="shell">
      <p className="muted small">
        <Link to="/home">Home</Link> / card {card.id}
      </p>
      <h1>{card.recipient ? `To ${card.recipient}` : 'A card'}</h1>
      <p className="muted">
        In {ownerName}'s hand · {card.author_id === card.owner_id ? `written by ${ownerName}` : 'drafted by family'} · started {dateText(card.created_at)}
      </p>

      {sealed && (
        <section className="narrow">
          <p className="say guard">
            Sealed until <strong>{dateText(card.open_at)}</strong>. The database withholds the message until it opens. Anyone with the opening link can read it after that.
          </p>
          <p>
            Approved by {ownerName} on {dateText(card.approved_at)}. Anyone can check it at{' '}
            <Link to={`/check/${card.check_code}`}>/check/{card.check_code}</Link>.
          </p>
        </section>
      )}

      {card.status === 'approved' && !sealed && layout && (
        <section>
          <div className="card-wrap print-area">
            <CardView layout={layout} showOther={showOther} label={`The approved card in ${ownerName}'s hand: ${content?.plain_text.replace(/\n/g, ' / ')}`} />
          </div>
          <div className="card-meta">
            <span className="tag ok">Approved by {ownerName} on {dateText(card.approved_at)}</span>
            <ShareMeter share={card.real_share} lengths={card.ink_mm} />
            {card.real_share !== null && card.real_share < 1 && (
              <label className="row" style={{ margin: 0, fontWeight: 400 }}>
                <input type="checkbox" checked={showOther} onChange={(e) => setShowOther(e.target.checked)} /> Show the joining ink
              </label>
            )}
          </div>
          <CardActions key={card.code} layout={layout} code={card.code} checkCode={card.check_code} />
        </section>
      )}

      {isOwner && card.status === 'approved' && <div className="stack">
        {sealed && <label>Opening link for the recipient<input type="text" readOnly onFocus={(e) => e.target.select()} value={window.location.origin + '/card/' + card.code} /></label>}
        <button className="btn quiet" disabled={busy} onClick={rotate}>Replace opening link</button>
      </div>}
      {card.status === 'approved' && !sealed && !layout && <button className="btn" onClick={reload}>Reload the released card</button>}

      {card.status === 'draft' && content && (
        <section className="two" style={{ alignItems: 'start' }}>
          <div>
            <h2>The words</h2>
            <div className="say" style={{ whiteSpace: 'pre-wrap' }}>
              {plainText(content.body.lines)}
            </div>
            {!isOwner && (
              <p className="say guard">
                Waiting for {ownerName}. Only {ownerName}'s own session can read {ownerName}'s letters, so only{' '}
                {ownerName} can put them on this card and approve it.
              </p>
            )}
            <div className="row">
              {isOwner && <Link className="btn ghost" to={'/write?draft=' + card.id}>Edit this draft</Link>}
              {(isOwner || card.author_id === me) && (
                <button
                  className="btn quiet"
                  onClick={async () => {
                    if (!window.confirm('Delete this draft?')) return;
                    try { await deleteCard(db, card.id); navigate('/home'); } catch (e) { setNote(explain(e)); }
                  }}
                >
                  Delete this draft
                </button>
              )}
            </div>
          </div>
          {isOwner && (
            <div>
              <h2>Your ink</h2>
              {!preview ? (
                <button className="btn" onClick={() => ink()} disabled={busy}>
                  Write it in my hand
                </button>
              ) : (
                <>
                  <CardReview layout={preview} refresh={ink} undo={before ? () => { setPreview(before); setBefore(null); } : undefined} lock={setBusy} busy={busy} />
                  <label className="row" style={{ fontWeight: 400, marginTop: 12 }}>
                    <input type="checkbox" checked={sealOn} onChange={(e) => setSealOn(e.target.checked)} /> Seal it until a date
                  </label>
                  {sealOn && <input type="date" aria-label="Opens on" value={sealDate} min={minDate} onChange={(e) => setSealDate(e.target.value)} />}
                  <div className="row" style={{ marginTop: 12 }}>
                    <button className="btn" onClick={approve} disabled={busy || (sealOn && sealDate < minDate) || !readyForApproval(preview)}>
                      {sealOn ? 'Approve and seal' : 'Approve this card'}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      )}
      {note && <p className="say" role="status">{note}</p>}
    </div>
  );
}
