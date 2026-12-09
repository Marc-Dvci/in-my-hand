import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { CardView, ShareMeter } from '../components/CardView';
import { layoutToPlotterSvg, plainText, type CardLayout } from '../core';
import { explain } from '../lib/backend';
import { dateText, renderCard } from '../lib/cards';
import { approveCard, deleteCard, getCard, getHand, loadBank, myMemberships, saveRender } from '../lib/data';
import { download } from '../lib/ink';
import { useSession } from '../lib/session';
import { useLoad } from '../lib/useLoad';

export function CardActions({ layout, code, checkCode }: { layout: CardLayout; code: string; checkCode: string }) {
  const [copied, setCopied] = useState('');
  const origin = window.location.origin;
  const copy = async (what: string, url: string) => {
    await navigator.clipboard?.writeText(url);
    setCopied(what);
  };
  return (
    <div className="stack" style={{ marginTop: 20 }}>
      <div className="row">
        <button className="btn" onClick={() => window.print()}>
          Print at true size
        </button>
        <button className="btn ghost" onClick={async () => {
            const { layoutToPdf } = await import('../lib/pdf');
            download(`in-my-hand-${code}.pdf`, layoutToPdf(layout));
          }}>
          Download PDF
        </button>
        <button className="btn ghost" onClick={() => download(`in-my-hand-${code}-plotter.svg`, layoutToPlotterSvg(layout), 'image/svg+xml')}>
          Pen plotter file (SVG)
        </button>
      </div>
      <div className="row">
        <button className="btn quiet" onClick={() => copy('open', `${origin}/card/${code}`)}>
          Copy the link to send
        </button>
        <button className="btn quiet" onClick={() => copy('check', `${origin}/check/${checkCode}`)}>
          Copy the check link
        </button>
        <Link className="btn quiet" to={`/check/${checkCode}`}>
          Open the check page
        </Link>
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
  const [preview, setPreview] = useState<CardLayout | null>(null);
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

  if (!data) return <div className="shell">{loading ? 'Loading…' : error || 'This card does not exist, or it is not yours to see.'}</div>;
  const { card, content, ownerName, hand } = data;
  const isOwner = card.owner_id === me;
  const sealed = card.status === 'approved' && card.open_at !== null && new Date(card.open_at) > new Date();
  const layout = content?.render ?? null;

  async function ink() {
    setBusy(true);
    setNote('');
    try {
      const { bank } = await loadBank(db, me);
      setPreview(renderCard(bank, { ...content!.body, joined: hand?.joined ?? content!.body.joined }));
    } catch (e) {
      setNote(explain(e));
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!preview) return;
    setBusy(true);
    setNote('');
    try {
      await saveRender(db, card.id, preview);
      await approveCard(db, card.id, sealOn && sealDate ? new Date(`${sealDate}T08:00:00Z`).toISOString() : null);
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
        <Link to="/home">Home</Link> / card {card.code}
      </p>
      <h1>{card.recipient ? `To ${card.recipient}` : 'A card'}</h1>
      <p className="muted">
        In {ownerName}'s hand · {card.author_id === card.owner_id ? `written by ${ownerName}` : 'drafted by family'} · started {dateText(card.created_at)}
      </p>

      {sealed && (
        <section className="narrow">
          <p className="say guard">
            Sealed until <strong>{dateText(card.open_at)}</strong>. Nobody can read this card before then: not the
            family, not {isOwner ? 'you' : ownerName}. The database will not return its words or its ink until that day.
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
            <ShareMeter share={layout.realShare} />
            {layout.realShare < 1 && (
              <label className="row" style={{ margin: 0, fontWeight: 400 }}>
                <input type="checkbox" checked={showOther} onChange={(e) => setShowOther(e.target.checked)} /> Show the joining ink
              </label>
            )}
          </div>
          <CardActions layout={layout} code={card.code} checkCode={card.check_code} />
        </section>
      )}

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
              {(isOwner || card.author_id === me) && (
                <button
                  className="btn quiet"
                  onClick={async () => {
                    await deleteCard(db, card.id);
                    navigate('/home');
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
                <button className="btn" onClick={ink} disabled={busy}>
                  Write it in my hand
                </button>
              ) : (
                <>
                  <CardView layout={preview} label="Preview of the card in your hand" />
                  <div className="card-meta">
                    <ShareMeter share={preview.realShare} />
                  </div>
                  {preview.missing.length > 0 && (
                    <p className="say warn">
                      Your hand has no {preview.missing.map((c) => `“${c}”`).join(', ')} yet. A card is approved once every letter of it is in your hand.
                    </p>
                  )}
                  <label className="row" style={{ fontWeight: 400, marginTop: 12 }}>
                    <input type="checkbox" checked={sealOn} onChange={(e) => setSealOn(e.target.checked)} /> Seal it until a date
                  </label>
                  {sealOn && <input type="date" aria-label="Opens on" value={sealDate} min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)} onChange={(e) => setSealDate(e.target.value)} />}
                  <div className="row" style={{ marginTop: 12 }}>
                    <button className="btn" onClick={approve} disabled={busy || (sealOn && !sealDate) || preview.missing.length > 0}>
                      {sealOn ? 'Approve and seal' : 'Approve this card'}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      )}
      {note && <p className="say warn">{note}</p>}
    </div>
  );
}
