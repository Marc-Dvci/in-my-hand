import { linesFromTyped } from '../core';
import { backend } from './backend';
import { writeAndApprove } from './cards';
import { acceptInvite, addGlyphs, createDraft, createHand, createInvite, loadBank } from './data';
import { sampleHand } from './samples';
import { randomToken, type Identity } from './session';

export const DEMO_HAND = 'uji-w11';

export interface DemoStep {
  label: string;
  state: 'todo' | 'now' | 'done';
}

const PEOPLE = [
  { role: 'owner', name: 'Jean', label: 'Jean (owner)' },
  { role: 'family', name: 'Léa', label: 'Léa (daughter)' },
  { role: 'family', name: 'Paul', label: 'Paul (son)' },
] as const;

async function signUp(key: string, name: string, tag: string, password: string): Promise<Identity> {
  const db = backend(key);
  const email = `${name.normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase()}-${tag}@example.org`;
  const up = await db.auth.signUp.email({ email, password, name });
  if (up.error) throw up.error;
  let session = up.data?.session;
  if (!session) {
    const inn = await db.auth.signIn.email({ email, password });
    if (inn.error) throw inn.error;
    session = inn.data?.session;
  }
  const { data } = await db.auth.getSession();
  const userId = data.session?.user?.id;
  if (!userId) throw new Error('The demo account could not sign in');
  return { key, userId, email, name, demo: true };
}

/**
 * Creates a family of three real accounts in this browser: Jean, whose hand is banked from
 * a sample writer, and his children Léa and Paul. Then it writes what a family would have
 * after a few weeks: an approved card, a card sealed until a granddaughter's eighteenth
 * birthday, and a draft from Léa waiting for Jean.
 */
export async function createDemoFamily(onStep: (steps: DemoStep[]) => void): Promise<Identity[]> {
  const labels = [
    'Create Jean, Léa and Paul',
    'Bank Jean’s hand from a sample writer',
    'Invite Léa and Paul into the family',
    'Write Jean’s first cards',
  ];
  const steps: DemoStep[] = labels.map((label) => ({ label, state: 'todo' }));
  const mark = (i: number) => {
    steps.forEach((s, k) => (s.state = k < i ? 'done' : k === i ? 'now' : 'todo'));
    onStep(steps.map((s) => ({ ...s })));
  };

  const tag = randomToken(8);
  const password = randomToken(24);
  mark(0);
  const ids: Identity[] = [];
  for (const p of PEOPLE) ids.push(await signUp(`imh-demo-${p.name.normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase()}`, p.name, tag, password));
  const [jean, lea, paul] = ids;
  const jdb = backend(jean.key);

  mark(1);
  await createHand(jdb, { display_name: 'Jean', demo_created_at: new Date().toISOString(), signature_words: ['Jean', 'Jean Martin', 'Martin', 'JM', 'J.M.'], joined: false });
  const hand = await sampleHand(DEMO_HAND);
  await addGlyphs(
    jdb,
    hand.glyphs.map((g) => ({ ch: g.ch, n: g, source: 'sample' as const, note: `${hand.credit}, ${g.note}` })),
  );

  mark(2);
  for (const member of [lea, paul]) {
    const inv = await createInvite(jdb, 'family', member.name);
    await acceptInvite(backend(member.key), inv.token, member.name);
  }

  mark(3);
  const { bank } = await loadBank(jdb, jean.userId);
  await writeAndApprove(
    jdb,
    jean.userId,
    bank,
    linesFromTyped('Dear Léa,\nMerry Christmas! I hope you\nlike the book about birds.\n\nLove, Dad'),
    'Léa',
    null,
  );
  const inEightYears = new Date(Date.UTC(2034, 2, 14, 8, 0, 0)).toISOString();
  await writeAndApprove(
    jdb,
    jean.userId,
    bank,
    linesFromTyped('Dear Emma,\nToday you are eighteen.\nI wrote this for you in December 2026,\nwith the hand I had.\n\nLove, Grandpa'),
    'Emma, on her 18th birthday',
    inEightYears,
  );
  const draft = linesFromTyped('Dear Tom,\nHappy birthday! Twelve already.\nSee you on Sunday.\n\nGrandpa');
  await createDraft(backend(lea.key), {
    ownerId: jean.userId,
    recipient: 'Tom',
    body: { lines: draft },
    plainText: draft.map((l) => l.words.map((w) => w.text).join(' ')).join('\n'),
  });
  steps.forEach((s) => (s.state = 'done'));
  onStep(steps.map((s) => ({ ...s })));
  return [
    { ...jean, name: PEOPLE[0].label },
    { ...lea, name: PEOPLE[1].label },
    { ...paul, name: PEOPLE[2].label },
  ];
}
