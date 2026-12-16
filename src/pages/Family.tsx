import { LoadError } from '../components/LoadError';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { BANK_SECTIONS, smoothPathData, bounds } from '../core';
import { explain } from '../lib/backend';
import { dateText } from '../lib/cards';
import {
  acceptInvite,
  addPage,
  bankCoverage,
  closureVotes,
  createInvite,
  decideTrace,
  decideTraces,
  deletePage,
  familyOf,
  getHand,
  listInvites,
  listPages,
  listTraces,
  myMemberships,
  removeMember,
  updateHand,
  voteClosure,
  type Trace,
} from '../lib/data';
import { fileToJpeg, urlToDataUrl } from '../lib/ink';
import { LETTER_SAMPLES } from '../lib/samples';
import { useSession } from '../lib/session';
import { useLoad } from '../lib/useLoad';

const ALL = BANK_SECTIONS.flatMap((s) => s.chars);

function TracePreview({ t }: { t: Trace }) {
  const b = bounds(t.strokes);
  const vb = `${b.minX - 0.3} ${Math.min(b.minY, -2) - 0.3} ${Math.max(b.maxX - b.minX, 1) + 0.6} ${Math.max(b.maxY, 1) - Math.min(b.minY, -2) + 0.6}`;
  return (
    <svg viewBox={vb} width={56} height={64} role="img" aria-label={`A traced ${t.ch}`}>
      <line x1={b.minX - 0.3} x2={b.maxX + 0.3} y1={0} y2={0} stroke="#c3d2ea" strokeWidth={0.04} />
      <path d={t.strokes.map((s) => smoothPathData(s, 3)).join('')} fill="none" stroke="#1b2f6b" strokeWidth={0.09} strokeLinecap="round" />
    </svg>
  );
}

export function Family() {
  const { active, db } = useSession();
  const me = active!.userId;
  const [params] = useSearchParams();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const navigate = useNavigate();

  const { data, error, reload, loading } = useLoad(async () => {
    const memberships = await myMemberships(db, me);
    const own = await getHand(db, me);
    const ownerId = params.get('hand') ?? (own ? me : memberships[0]?.owner_id);
    if (!ownerId) return null;
    const isOwner = ownerId === me;
    if (!isOwner && !memberships.some((m) => m.owner_id === ownerId)) return null;
    const hand = isOwner ? own : await getHand(db, ownerId);
    const [members, votes, pages, traces, coverage, invites] = await Promise.all([
      familyOf(db, ownerId),
      closureVotes(db, ownerId),
      listPages(db, ownerId),
      listTraces(db, ownerId),
      bankCoverage(db, ownerId),
      isOwner ? listInvites(db) : Promise.resolve([]),
    ]);
    const myRole = memberships.find((m) => m.owner_id === ownerId)?.role ?? null;
    return { ownerId, isOwner, hand, members, votes, pages, traces, coverage, invites, myRole };
  }, [db, me, params.get('hand')]);

  if (error) return <LoadError error={error} reload={reload} />;
  if (data === null && !loading) {
    return (
      <div className="shell narrow">
        <h1>Family</h1>
        <p>
          You have no hand and no family yet. <Link to="/home">Start from your home page</Link>, or open an invitation
          link.
        </p>
      </div>
    );
  }
  if (!data) return <div className="shell">Loading…</div>;
  const { ownerId, isOwner, hand, members, votes, pages, traces, coverage, invites, myRole } = data;
  const name = hand?.display_name ?? 'this hand';
  const closed = votes.length >= 2;
  const missing = ALL.filter((c) => !(coverage[c] > 0));
  const pending = traces.filter((t) => t.status === 'pending');
  const pendingWords = pending.filter((t) => t.origin);
  const pendingLetters = pending.filter((t) => !t.origin);
  // Words from old letters are joined writing: accepting them joins the letters between them as well.
  const accept = async (list: Trace[]) => {
    await decideTraces(db, list.map((t) => t.id), 'accepted');
    if (list.some((t) => t.origin) && hand && !hand.joined) await updateHand(db, ownerId, { joined: true });
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNote('');
    try {
      await fn();
      await reload();
    } catch (e) {
      setNote(explain(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="shell">
      <h1>{isOwner ? 'Your family' : `${name}'s family`}</h1>
      {closed && <p className="say guard">{name}'s hand is closed. No new card can be written in it. Sealed cards still open on their dates.</p>}
      {note && <p className="say warn">{note}</p>}

      <section className="two" style={{ alignItems: 'start' }}>
        <div>
          <h2>People</h2>
          <ul className="lines-list">
            <li>
              <div className="grow">
                <strong>{name}</strong> <span className="muted small">owner of the hand</span>
              </div>
            </li>
            {members.map((m) => (
              <li key={m.member_id}>
                <div className="grow">
                  <strong>{m.member_name}</strong>{' '}
                  <span className="muted small">
                    {m.role === 'family' ? 'family: drafts cards, adds old letters, traces letters' : 'carer: drafts cards'}
                    {m.member_id === me ? ' · you' : ''}
                  </span>
                </div>
                {(isOwner || m.member_id === me) && (
                  <button className="btn quiet" disabled={busy} onClick={() => run(() => removeMember(db, ownerId, m.member_id))}>
                    {m.member_id === me ? 'Leave' : 'Remove'}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {isOwner && !closed && (
            <form
              className="stack"
              style={{ marginTop: 20 }}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void run(async () => {
                  const inv = await createInvite(db, f.get('role') === 'carer' ? 'carer' : 'family', String(f.get('label') || '') || null);
                  setLink(`${window.location.origin}/join/${inv.token}`);
                });
              }}
            >
              <h3>Invite someone</h3>
              <p className="small">Carers can prepare and see only their own drafts for this hand. Family can see all drafts, unsealed cards, photos and transcripts, add letters and suggest traces. Two family members can close the hand permanently. Only your account can approve a card.</p>
              <div className="row">
                <input name="label" type="text" aria-label="Who is it for" placeholder="Who is it for? (Léa)" style={{ flex: '1 1 180px', width: 'auto' }} maxLength={60} />
                <select name="role" className="field" style={{ width: 'auto' }} aria-label="Role">
                  <option value="carer">Carer</option>
                  <option value="family">Family</option>
                </select>
                <button className="btn" disabled={busy}>
                  Make a link
                </button>
              </div>
              {link && (
                <p className="say ok">
                  Send this link: <span className="mono">{link}</span>. It works once, for 14 days.
                </p>
              )}
              {invites.filter((i) => !i.used_by).length > 0 && (
                <p className="muted small">{invites.filter((i) => !i.used_by).length} invitation(s) not used yet.</p>
              )}
            </form>
          )}
        </div>

        {myRole === 'carer' ? <p>You can <Link to={`/write?for=${ownerId}`}>draft a card</Link>. Once approved, it leaves your list.</p> : <div>
          <h2>Rebuild the hand from old letters</h2>
          <p>
            Photograph a letter or a postcard {name} wrote. Amazon Bedrock reads it, then the app finds each letter in
            the ink and keeps the pen path of the ones you choose. {isOwner ? 'They go straight into your hand.' : `${name} accepts them before they enter the hand.`}
          </p>
          <p className="muted small">
            Only upload photos you have permission to share. The owner and family can see the photo and transcript.
            Choosing “Read this letter” sends the photo to Amazon Bedrock.
          </p>
          <p>
            <strong>{ALL.length - missing.length}</strong> of {ALL.length} characters banked.{' '}
            {missing.length > 0 && (
              <span className="muted">
                Missing: <span className="mono">{missing.slice(0, 40).join(' ')}</span>
              </span>
            )}
          </p>
          {(isOwner || myRole === 'family') && !closed && (
            <label className="btn ghost" style={{ cursor: 'pointer' }}>
              Add a photo of an old letter
              <input
                type="file"
                accept="image/*"
                className="visually-hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  void run(async () => {
                    // Old letters keep more detail than notes: the letter finder follows each stroke.
                    let img = await fileToJpeg(file, 2400, 0.85);
                    if (img.dataUrl.length > 1_900_000) img = await fileToJpeg(file, 2000, 0.78);
                    const page = await addPage(db, { owner_id: ownerId, title: file.name.replace(/\.[^.]+$/, ''), image: img.dataUrl, width: img.width, height: img.height });
                    navigate(`/letters/${page.id}`);
                  });
                }}
              />
            </label>
          )}
          {(isOwner || myRole === 'family') && !closed && LETTER_SAMPLES.map((sample) => (
            <button
              key={sample.id}
              className="btn ghost"
              style={{ marginLeft: 8 }}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const image = await urlToDataUrl(sample.src);
                  const page = await addPage(db, { owner_id: ownerId, title: sample.title, image, width: 2339, height: 2400 });
                  navigate(`/letters/${page.id}`);
                })
              }
            >
              Try a letter from 1897
            </button>
          ))}
          <ul className="lines-list" style={{ marginTop: 16 }}>
            {pages.map((p) => (
              <li key={p.id}>
                <div className="grow">
                  <Link to={`/letters/${p.id}`}>{p.title || 'An old letter'}</Link>{' '}
                  <span className="muted small">{p.transcript ? `${p.transcript.lines.length} lines read` : 'not read yet'}</span>
                </div>
                {(isOwner || p.added_by === me) && <button className="btn quiet" disabled={busy} onClick={() => {
                  if (window.confirm('Delete this photo and transcript? Existing traces and cards will remain.')) void run(() => deletePage(db, p.id));
                }}>Delete photo</button>}
              </li>
            ))}
          </ul>
        </div>}
      </section>

      {isOwner && pending.length > 0 && (
        <section>
          <h2>Letters your family found or traced</h2>
          <p className="muted">They enter your hand only if you accept them.</p>
          {pending.length > 1 && (
            <button className="btn" disabled={busy} onClick={() => run(() => accept(pending))}>
              Accept all {pending.length}
            </button>
          )}
          <ul className="lines-list">
            {pendingWords.length > 0 && (
              <li>
                <div className="grow">
                  {new Set(pendingWords.map((t) => t.origin!.w)).size} whole words from old letters ({pendingWords.length} letters), kept with their own joins
                </div>
                <button className="btn" disabled={busy} onClick={() => run(() => accept(pendingWords))}>
                  Accept into my hand
                </button>
                <button className="btn quiet" disabled={busy} onClick={() => run(() => decideTraces(db, pendingWords.map((t) => t.id), 'declined'))}>
                  Decline
                </button>
              </li>
            )}
            {pendingLetters.map((t) => (
              <li key={t.id}>
                <TracePreview t={t} />
                <div className="grow">
                  “{t.ch}” {t.page_id ? 'from an old letter' : 'traced'}, {dateText(t.created_at)}
                </div>
                <button className="btn" disabled={busy} onClick={() => run(() => decideTrace(db, t.id, 'accepted'))}>
                  Accept into my hand
                </button>
                <button className="btn quiet" disabled={busy} onClick={() => run(() => decideTrace(db, t.id, 'declined'))}>
                  Decline
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!isOwner && myRole === 'family' && !closed && (
        <section className="narrow">
          <h2>If {name} has died</h2>
          <p className="muted">
            When two family members confirm it, {name}'s hand closes for good: nobody can write a new card in it, and
            its letters can no longer be read. Cards {name} sealed for later still open on their dates.
          </p>
          <p>
            {votes.length} of 2 confirmations.{' '}
            {votes.some((v) => v.voter_id === me) && <span className="muted">You have confirmed.</span>}
          </p>
          {!votes.some((v) => v.voter_id === me) &&
            (confirmClose ? (
              <div className="row">
                <button className="btn danger" disabled={busy} onClick={() => run(() => voteClosure(db, ownerId))}>
                  I confirm {name} has died
                </button>
                <button className="btn quiet" onClick={() => setConfirmClose(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button className="btn ghost" onClick={() => setConfirmClose(true)}>
                Confirm {name}'s death
              </button>
            ))}
        </section>
      )}
    </div>
  );
}

/** /join/:token — accepts an invitation into a family. */
export function Join() {
  const { token = '' } = useParams();
  const { active, db } = useSession();
  const navigate = useNavigate();
  const [note, setNote] = useState('');
  if (!active) {
    return (
      <div className="shell narrow">
        <h1>You are invited</h1>
        <p>Create an account or sign in, then this link adds you to the family.</p>
        <Link className="btn" to={`/start?next=/join/${token}`}>
          Continue
        </Link>
      </div>
    );
  }
  return (
    <div className="shell narrow">
      <h1>Join the family</h1>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const name = String(new FormData(e.currentTarget).get('name'));
          try {
            const owner = await acceptInvite(db, token, name);
            setNote(`You are now in ${owner}'s family.`);
            setTimeout(() => navigate('/home'), 900);
          } catch (err) {
            setNote(explain(err));
          }
        }}
      >
        <div>
          <label htmlFor="jname">Your name, as the family says it</label>
          <input id="jname" name="name" type="text" required defaultValue={active.name.replace(/ \(.*\)$/, '')} maxLength={60} />
        </div>
        <button className="btn">Join</button>
      </form>
      {note && <p className="say">{note}</p>}
    </div>
  );
}
