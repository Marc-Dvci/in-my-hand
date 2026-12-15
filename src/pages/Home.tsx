import { LoadError } from '../components/LoadError';
import { useState } from 'react';
import { Link } from 'react-router';
import { BANK_SECTIONS, signatureWordsFor } from '../core';
import { explain } from '../lib/backend';
import { dateText, pct } from '../lib/cards';
import { bankCoverage, closureVotes, createHand, getHand, listCards, myMemberships, type Card } from '../lib/data';
import { useSession } from '../lib/session';
import { useLoad, useClock } from '../lib/useLoad';

const ALL_CHARS = BANK_SECTIONS.flatMap((s) => s.chars);

export function CardRow({ card, names, me, now }: { now: number; card: Card; names: Record<string, string>; me: string }) {
  const sealed = card.status === 'approved' && card.open_at && Date.parse(card.open_at) > now;
  return (
    <li>
      <div className="grow">
        <Link to={`/cards/${card.id}`}>
          <strong>{card.recipient ? `To ${card.recipient}` : 'A card'}</strong>
        </Link>{' '}
        <span className="muted small">
          in {names[card.owner_id] ?? 'a family hand'}'s hand · {card.author_id === me ? 'drafted by you' : card.author_id === card.owner_id ? 'written by the owner' : 'drafted by family'} ·{' '}
          {dateText(card.created_at)}
        </span>
      </div>
      {card.status === 'draft' && <span className="tag draft">Waiting for approval</span>}
      {card.status === 'approved' && !sealed && <span className="tag ok">Approved · {pct(card.real_share)} from stored letters</span>}
      {sealed && <span className="tag seal">Sealed until {dateText(card.open_at)}</span>}
    </li>
  );
}

export function Home() {
  const now = useClock();
  const { active, db } = useSession();
  const me = active!.userId;
  const [error, setError] = useState('');
  const { data, reload, error: loadError } = useLoad(async () => {
    const [hand, memberships, cards] = await Promise.all([getHand(db, me), myMemberships(db, me), listCards(db)]);
    const coverage = hand ? await bankCoverage(db, me) : {};
    const votes = hand ? await closureVotes(db, me) : [];
    return { hand, memberships, cards, coverage, votes };
  }, [db, me]);

  if (loadError) return <LoadError error={loadError} reload={reload} />;
  if (!data) return <div className="shell">Loading…</div>;
  const { hand, memberships, cards, coverage, votes } = data;
  const names: Record<string, string> = {};
  if (hand) names[hand.owner_id] = hand.display_name;
  for (const m of memberships) names[m.owner_id] = m.hand?.display_name ?? 'family';
  const covered = ALL_CHARS.filter((c) => (coverage[c] ?? 0) > 0).length;
  const letters = Object.values(coverage).reduce((a, b) => a + b, 0);
  const membersSection = memberships.length > 0 && (

        <section>
          <h2>Families you belong to</h2>
          <ul className="lines-list">
            {memberships.map((m) => (
              <li key={m.owner_id}>
                <div className="grow">
                  <strong>{m.hand?.display_name ?? 'A family'}</strong>{' '}
                  <span className="muted small">you are {m.role === 'family' ? 'family' : 'a carer'}</span>
                </div>
                <Link className="btn ghost" to={`/write?for=${m.owner_id}`}>
                  Draft a card for {m.hand?.display_name}
                </Link>
                <Link className="btn quiet" to={`/family?hand=${m.owner_id}`}>
                  Family page
                </Link>
              </li>
            ))}
          </ul>
        </section>
  );
  const waiting = cards.filter((c) => c.status === 'draft' && c.owner_id === me && c.author_id !== me);

  return (
    <div className="shell">
      <h1>Hello, {active!.name.replace(/ \(.*\)$/, '')}</h1>
      {active?.demo && <div className="say">
        <strong>Demo family · Jean starts with UJI-W11 sample handwriting.</strong>
        {hand ? <>
          {waiting.length > 0 && <p><Link to={'/cards/' + waiting[0].id}>Open the family draft for {waiting[0].recipient}</Link> to review it as Jean. Switch to Léa above to compare permissions.</p>}
          <Link to="/write?sample=charcot-1879-metzger">Try reading a date from 1869</Link>
        </> : <p>You can draft a message here. Switch to Jean above to review and approve it.</p>}
        <div className="small">Use fictional messages. Anyone using this browser can switch between these accounts.</div>
      </div>}
      {hand && votes.length >= 2 && (
        <p className="say guard">Your family closed this hand. No new card can be written in it.</p>
      )}
      {!hand && membersSection}
      {hand ? (
        <section className="two">
          <div>
            <h2>Your hand</h2>
            <p>
              <strong>{letters}</strong> letters banked, covering <strong>{covered}</strong> of the {ALL_CHARS.length}{' '}
              characters the bank asks for.
            </p>
            <div className="row">
              <Link className="btn" to="/write">
                Write a card
              </Link>
              <Link className="btn ghost" to="/bank">
                Add letters
              </Link>
            </div>
          </div>
          <div>
            <h2>Waiting for you</h2>
            {waiting.length === 0 ? (
              <p className="muted">No drafts from your family right now.</p>
            ) : (
              <ul className="lines-list">
                {waiting.map((c) => (
                  <CardRow key={c.id} card={c} names={names} me={me} now={now} />
                ))}
              </ul>
            )}
          </div>
        </section>
      ) : (
        <NewHand
          onCreate={async (name, full, joined) => {
            try {
              await createHand(db, { display_name: name, signature_words: signatureWordsFor(full || name), joined });
              await reload();
            } catch (e) {
              setError(explain(e));
            }
          }}
          helping={memberships.length > 0}
        />
      )}
      {error && <p className="say warn">{error}</p>}
      {hand && membersSection}

      <section>
        <h2>Cards</h2>
        {cards.length === 0 ? (
          <p className="muted">No cards yet.</p>
        ) : (
          <ul className="lines-list">
            {cards.map((c) => (
              <CardRow key={c.id} card={c} names={names} me={me} now={now} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function NewHand({ onCreate, helping }: { onCreate: (name: string, full: string, joined: boolean) => Promise<void>; helping: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <section>
      <h2>{helping ? 'Keep your own hand too' : 'Keep your hand'}</h2>
      <p className="muted">
        Your hand is your bank of letters. Only you will ever be able to write with it.
      </p>
      <form
        className="stack narrow"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setBusy(true);
          await onCreate(String(f.get('display')).trim(), String(f.get('full')).trim(), f.get('joined') === 'on');
          setBusy(false);
        }}
      >
        <div>
          <label htmlFor="display">The name your family uses for you</label>
          <input id="display" name="display" type="text" required maxLength={60} placeholder="Grandpa Jean" />
        </div>
        <div>
          <label htmlFor="full">Your full name</label>
          <input id="full" name="full" type="text" maxLength={80} placeholder="Jean Martin" />
          <p className="field-note">Cards are checked for these names and initials. Keep your signature out of your letter bank.</p>
        </div>
        <label className="row" style={{ fontWeight: 400 }}>
          <input type="checkbox" name="joined" /> I join my letters (joined, cursive writing)
        </label>
        <button className="btn" disabled={busy}>
          Create my hand
        </button>
      </form>
    </section>
  );
}
