import { LoadError } from '../components/LoadError';
import { Navigate, useParams } from 'react-router';
import { CardView, ShareMeter } from '../components/CardView';
import { dateText } from '../lib/cards';
import { checkCard, openCard } from '../lib/data';
import { useLoad } from '../lib/useLoad';
import { CardActions } from './CardPage';

/** /check/:code — confirms the approving account, never its words. */
export function Check() {
  const { code = '' } = useParams();
  const { data, loading, error, reload } = useLoad(() => checkCard(code), [code]);
  if (data?.code && data.code !== code) return <Navigate replace to={`/check/${data.code}`} />;
  return (
    <div className="shell narrow">
      <h1>Check a card</h1>
      <p className="muted mono">{data && `Code ${data.code}`}</p>
      {loading && !data && <p>Checking…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {!loading && !error && !data && <p className="say warn">No card has this code.</p>}
      {data && (
        <section>
          {data.status === 'approved' ? (
            <p className="say ok" style={{ fontSize: '1.15rem' }}>
              The <strong>{data.owner_name}</strong> account approved this card on <strong>{dateText(data.approved_at)}</strong>.{' '}
              <ShareMeter share={data.real_share} lengths={data.ink_mm} />
            </p>
          ) : (
            <p className="say warn">This card is a draft. {data.owner_name} has not approved it.</p>
          )}
          {data.sealed_until && (
            <p className="say guard">
              It is sealed until <strong>{dateText(data.sealed_until)}</strong>. The app withholds the message until then.
            </p>
          )}
          {data.hand_closed && <p className="muted">{data.owner_name}'s hand has since been closed by the family. Cards approved before stay valid.</p>}
          <p className="muted small">
            This record confirms account approval. It cannot identify who physically drew each letter. The words stay private.
          </p>
        </section>
      )}
    </div>
  );
}

/** /card/:code — the card itself, for whoever holds the link, once approved and once its date has come. */
export function OpenCard() {
  const { code = '' } = useParams();
  const { data, loading, error, reload } = useLoad(async () => {
    const card = await openCard(code);
    return { card, check: card ? null : await checkCard(code) };
  }, [code]);
  return (
    <div className="shell">
      {loading && !data && <p>Opening…</p>}
      {error && <LoadError error={error} reload={reload} />}
      {data?.card && (
        <section>
          <h1>{data.card.recipient ? `For ${data.card.recipient}` : 'A card for you'}</h1>
          <div className="card-wrap print-area">
            <CardView layout={data.card.render} label={`From ${data.card.owner_name}. ${data.card.render.text}`} />
          </div>
          <div className="card-meta">
            <span className="tag ok">
              Approved by {data.card.owner_name} on {dateText(data.card.approved_at)}
            </span>
            <ShareMeter share={data.card.real_share} lengths={data.card.ink_mm} />
          </div>
          <CardActions layout={data.card.render} code={code} checkCode={data.card.check_code} />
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
