import { useParams } from 'react-router';
import { CardView, ShareMeter } from '../components/CardView';
import { dateText, pct } from '../lib/cards';
import { checkCard, openCard } from '../lib/data';
import { useLoad } from '../lib/useLoad';
import { CardActions } from './CardPage';

/** /check/:code — confirms who wrote a card and that the owner approved it, never its words. */
export function Check() {
  const { code = '' } = useParams();
  const { data, loading, error } = useLoad(() => checkCard(code), [code]);
  return (
    <div className="shell narrow">
      <h1>Check a card</h1>
      <p className="muted mono">Code {code}</p>
      {loading && !data && <p>Checking…</p>}
      {error && <p className="say warn">{error}</p>}
      {!loading && !error && !data && <p className="say warn">No card has this code.</p>}
      {data && (
        <section>
          {data.status === 'approved' ? (
            <p className="say ok" style={{ fontSize: '1.15rem' }}>
              This card was written in <strong>{data.owner_name}</strong>'s hand and approved by {data.owner_name} on{' '}
              <strong>{dateText(data.approved_at)}</strong>. {data.real_share !== null && <>{pct(data.real_share)} of its ink is {data.owner_name}'s own strokes.</>}
            </p>
          ) : (
            <p className="say warn">This card is a draft. {data.owner_name} has not approved it.</p>
          )}
          {data.sealed_until && (
            <p className="say guard">
              It is sealed until <strong>{dateText(data.sealed_until)}</strong>. Until then nobody can read it.
            </p>
          )}
          {data.hand_closed && <p className="muted">{data.owner_name}'s hand has since been closed by the family. Cards approved before stay valid.</p>}
          <p className="muted small">
            This page shows whose hand wrote the card, the approval and its date. It never shows the words.
          </p>
        </section>
      )}
    </div>
  );
}

/** /card/:code — the card itself, for whoever holds the link, once approved and once its date has come. */
export function OpenCard() {
  const { code = '' } = useParams();
  const { data, loading, error } = useLoad(async () => {
    const card = await openCard(code);
    return { card, check: card ? null : await checkCard(code) };
  }, [code]);
  return (
    <div className="shell">
      {loading && !data && <p>Opening…</p>}
      {error && <p className="say warn">{error}</p>}
      {data?.card && (
        <section>
          <h1>{data.card.recipient ? `For ${data.card.recipient}` : 'A card for you'}</h1>
          <div className="card-wrap print-area">
            <CardView layout={data.card.render} label={`A handwritten card from ${data.card.owner_name}`} />
          </div>
          <div className="card-meta">
            <span className="tag ok">
              In {data.card.owner_name}'s hand, approved {dateText(data.card.approved_at)}
            </span>
            <ShareMeter share={data.card.real_share ?? data.card.render.realShare} />
          </div>
          <CardActions layout={data.card.render} code={code} checkCode={code} />
        </section>
      )}
      {data && !data.card && (
        <section className="narrow">
          <h1>This card is not open</h1>
          {data.check?.sealed_until ? (
            <p className="say guard">
              {data.check.owner_name} sealed it until <strong>{dateText(data.check.sealed_until)}</strong>. Come back
              that day.
            </p>
          ) : data.check ? (
            data.check.status === 'approved' ? (
              <p className="say">
                This is the link that checks {data.check.owner_name}'s card. The card itself opens with the link its sender
                shared.
              </p>
            ) : (
              <p className="say warn">{data.check.owner_name} has not approved it yet.</p>
            )
          ) : (
            <p className="say warn">No card has this code.</p>
          )}
        </section>
      )}
    </div>
  );
}
