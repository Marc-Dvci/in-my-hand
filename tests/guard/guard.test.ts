/**
 * The guard, tested where it lives: a real Amplify Gen 3 backend, through its Data API, as five
 * real signed-in users. Nothing here talks to the database as an administrator.
 *
 *   AMPLIFY_BACKEND_URL=... AMPLIFY_BACKEND_PUBLISHABLE_KEY=... npm run test:guard
 */
import { appendFileSync } from 'node:fs';
import { createClient } from '@aws-amplifygen3/backend-client-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Bank, compactLayout, glyphFromRow, layoutCard, linesFromTyped, type CardLayout } from '../../src/core';

const url = process.env.AMPLIFY_BACKEND_URL ?? '';
const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? '';
const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const password = `guard-${Math.random().toString(36).slice(2)}-${Date.now()}`;

type Client = ReturnType<typeof createClient<any>>;
interface User {
  db: Client;
  id: string;
  email: string;
}

async function user(name: string): Promise<User> {
  const db = createClient(url, key);
  const email = `guard-${name}-${tag}@example.org`;
  const up = await db.auth.signUp.email({ email, password, name });
  if (up.error) throw new Error(`sign-up ${name}: ${up.error.message}`);
  const inn = await db.auth.signIn.email({ email, password });
  if (inn.error) throw new Error(`sign-in ${name}: ${inn.error.message}`);
  const { data } = await db.auth.getSession();
  if (process.env.GUARD_USERS_FILE) appendFileSync(process.env.GUARD_USERS_FILE, `${email}\n`);
  return { db, id: data.session!.user.id, email };
}

const glyphRow = (ch: string) => ({
  ch,
  strokes: [[[0, 0], [0.5, -1], [1, 0]]],
  width: 1,
  top: -1,
  bottom: 0,
  ink_length: 2.24,
  source: 'written',
});
// A card's ink as the app makes it: the engine lays the owner's banked letters (a, b and c) out.
let bank: Bank;
const inkFor = (text: string): CardLayout => compactLayout(layoutCard(linesFromTyped(text), bank, { seed: 3 }));
// The words of the cards the owner approves in these tests, and their ink (set in beforeAll).
const WORDS = 'abc cab\nbac';
let render: CardLayout;
const pathMm = (pts: number[][]) => pts.slice(1).reduce((n, q, i) => n + Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]), 0);
const future = () => new Date(Date.now() + 3 * 86400000).toISOString();

let owner: User; // Jean
let lea: User; // family
let paul: User; // family
let carer: User; // carer
let stranger: User;
const anon = () => createClient(url, key);

async function draft(by: User, text = 'Dear Tom, happy birthday') {
  const card = await by.db.from('cards').insert({ owner_id: owner.id, recipient: 'Tom' }).select().single();
  if (card.error) return { card, content: null };
  const content = await by.db.from('card_content').insert({ card_id: card.data.id, owner_id: owner.id, body: { lines: [] }, plain_text: text });
  return { card, content };
}

beforeAll(async () => {
  if (!url || !key) throw new Error('Set AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY');
  [owner, lea, paul, carer, stranger] = await Promise.all(['owner', 'lea', 'paul', 'carer', 'stranger'].map(user));
  const hand = await owner.db.from('hands').insert({ display_name: 'Jean', signature_words: ['Jean', 'Jean Martin', 'J.M.'] });
  expect(hand.error).toBeNull();
  const g = await owner.db.from('glyphs').insert(['a', 'b', 'c'].map(glyphRow));
  expect(g.error).toBeNull();
  const rows = await owner.db.from('glyphs').select('id, ch, strokes, width, top, bottom, ink_length, source');
  bank = new Bank(rows.data!.map(glyphFromRow));
  render = inkFor(WORDS);
  expect(render.missing).toEqual([]);
  for (const [who, role] of [
    [lea, 'family'],
    [paul, 'family'],
    [carer, 'carer'],
  ] as const) {
    const inv = await owner.db.from('invites').insert({ role, label: role }).select().single();
    expect(inv.error).toBeNull();
    const ok = await who.db.rpc('accept_invite', { p_token: inv.data.token, p_name: role });
    expect(ok.error).toBeNull();
    expect(ok.data).toBe('Jean');
  }
});

afterAll(async () => {
  if (owner) await owner.db.from('hands').delete().eq('owner_id', owner.id);
  if (stranger) await stranger.db.from('hands').delete().eq('owner_id', stranger.id);
  for (const u of [owner, lea, paul, carer, stranger].filter(Boolean)) await u.db.from('writing_sessions').delete().eq('user_id', u.id);
});

describe('only the owner can use the hand', () => {
  it('lets the owner read their letters', async () => {
    const { data } = await owner.db.from('glyphs').select('id, ch');
    expect(data?.map((r: { ch: string }) => r.ch).sort()).toEqual(['a', 'b', 'c']);
  });

  it('returns no letter to family, carer or stranger', async () => {
    for (const u of [lea, paul, carer, stranger]) {
      const { data } = await u.db.from('glyphs').select('id').eq('owner_id', owner.id);
      expect(data).toEqual([]);
    }
  });

  it('refuses a signed-out read of the letters', async () => {
    const { data, error } = await anon().from('glyphs').select('id');
    expect(data ?? []).toEqual([]);
    expect(error).not.toBeNull();
  });

  it('refuses letters added to someone else\'s hand', async () => {
    const { error } = await lea.db.from('glyphs').insert({ ...glyphRow('z'), owner_id: owner.id });
    expect(error).not.toBeNull();
    const { data } = await owner.db.from('glyphs').select('id').eq('ch', 'z');
    expect(data).toEqual([]);
  });

  it('tells the family how many of each letter exist, never the strokes', async () => {
    const { data } = await lea.db.rpc('bank_coverage', { p_owner: owner.id });
    expect((data as { ch: string; n: number }[]).map((r) => [r.ch, Number(r.n)]).sort()).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 1],
    ]);
    const outsider = await stranger.db.rpc('bank_coverage', { p_owner: owner.id });
    expect(outsider.data).toEqual([]);
  });
});

describe('a helper drafts, only the owner approves', () => {
  it('lets family and carers draft cards in the owner\'s hand', async () => {
    for (const u of [lea, carer]) {
      const { card, content } = await draft(u);
      expect(card.error).toBeNull();
      expect(content?.error).toBeNull();
      expect(card.data.status).toBe('draft');
    }
  });

  it('keeps other drafts and the final link out of a carer session', async () => {
    const { card: familyDraft } = await draft(lea, WORDS);
    const { card } = await draft(carer, WORDS);
    expect((await carer.db.from('card_content').select('plain_text').eq('card_id',familyDraft.data.id)).data).toEqual([]);
    expect((await carer.db.rpc('bank_coverage',{ p_owner:owner.id })).data).toEqual([]);
    const args = { p_card_id: card.data.id, p_render: render, p_open_at: null };
    expect((await carer.db.rpc('approve_inked_card',args)).error).not.toBeNull();
    const res = await owner.db.rpc('approve_inked_card',args);
    expect(res.error).toBeNull();
    const approved = (res.data as {code:string;ink_mm:{written:number}}[])[0];
    expect(approved.code).not.toBe(card.data.code);
    expect(approved.ink_mm.written).toBeGreaterThan(0);
    expect((await carer.db.from('cards').select('id').eq('id',card.data.id)).data).toEqual([]);
    expect((await carer.db.from('card_content').select('plain_text').eq('card_id',card.data.id)).data).toEqual([]);
    expect((await anon().rpc('open_card',{p_code:card.data.code})).data).toEqual([]);
    const renewed = await owner.db.rpc('rotate_card_link',{p_card_id:card.data.id});
    expect(renewed.error).toBeNull();
    expect((await anon().rpc('open_card',{p_code:approved.code})).data).toEqual([]);
    expect((await anon().rpc('open_card',{p_code:renewed.data})).data).toHaveLength(1);
  });

  it('refuses a draft from someone outside the family', async () => {
    const { card } = await draft(stranger);
    expect(card.error).not.toBeNull();
  });

  it('refuses a card inserted as already approved', async () => {
    const { error } = await lea.db.from('cards').insert({ owner_id: owner.id, status: 'approved' });
    expect(error).not.toBeNull();
  });

  it('refuses ink from any session but the owner\'s', async () => {
    const { card } = await draft(lea);
    const { error } = await lea.db.from('card_content').update({ render }).eq('card_id', card.data.id).select();
    expect(error).not.toBeNull();
    const { data } = await owner.db.from('card_content').select('render').eq('card_id', card.data.id).single();
    expect(data!.render).toBeNull();
  });

  it('refuses approval from the helper who drafted it', async () => {
    const { card } = await draft(lea);
    const res = await lea.db.from('cards').update({ status: 'approved' }).eq('id', card.data.id).select();
    expect(res.error !== null || (res.data ?? []).length === 0).toBe(true);
    const { data } = await owner.db.from('cards').select('status').eq('id', card.data.id).single();
    expect(data!.status).toBe('draft');
  });

  it('refuses approval of a card with no ink, even from the owner', async () => {
    const { card } = await draft(lea);
    const res = await owner.db.from('cards').update({ status: 'approved' }).eq('id', card.data.id).select();
    expect(res.error).not.toBeNull();
  });

  it('approves when the owner inks and approves, and stamps the date and the share from stored letters', async () => {
    const { card } = await draft(lea, WORDS);
    expect((await owner.db.from('card_content').update({ render }).eq('card_id', card.data.id).select()).error).toBeNull();
    const res = await owner.db.from('cards').update({ status: 'approved' }).eq('id', card.data.id).select().single();
    expect(res.error).toBeNull();
    expect(res.data.status).toBe('approved');
    expect(res.data.approved_at).not.toBeNull();
    expect(res.data.real_share).toBe(1);
  });

  it('never changes an approved card', async () => {
    const { card } = await draft(owner, WORDS);
    await owner.db.from('card_content').update({ render }).eq('card_id', card.data.id);
    await owner.db.from('cards').update({ status: 'approved' }).eq('id', card.data.id);
    const meta = await owner.db.from('cards').update({ recipient: 'Someone else' }).eq('id', card.data.id).select();
    expect(meta.error).not.toBeNull();
    const words = await owner.db.from('card_content').update({ plain_text: 'Changed' }).eq('card_id', card.data.id).select();
    expect(words.error !== null || (words.data ?? []).length === 0).toBe(true);
    const { data } = await owner.db.from('card_content').select('plain_text').eq('card_id', card.data.id).single();
    expect(data!.plain_text).toBe(WORDS);
  });

  it('lets only the owner and the author edit a draft', async () => {
    const { card } = await draft(owner, 'Owner words');
    const res = await lea.db.from('card_content').update({ plain_text: 'Not hers' }).eq('card_id', card.data.id).select();
    expect(res.error !== null || (res.data ?? []).length === 0).toBe(true);
  });

  it('clears the ink when a draft\'s words change after inking', async () => {
    const { card } = await draft(lea, 'First words');
    await owner.db.from('card_content').update({ render }).eq('card_id', card.data.id);
    await lea.db.from('card_content').update({ plain_text: 'Other words' }).eq('card_id', card.data.id);
    const { data } = await owner.db.from('card_content').select('render, plain_text').eq('card_id', card.data.id).single();
    expect(data!.plain_text).toBe('Other words');
    expect(data!.render).toBeNull();
  });
});

/** The owner inks a draft with this render and approves it; returns the approval's result. */
async function approveWith(ink: unknown, words = WORDS) {
  const { card } = await draft(owner, words);
  expect((await owner.db.from('card_content').update({ render: ink }).eq('card_id', card.data.id).select()).error).toBeNull();
  const res = await owner.db.from('cards').update({ status: 'approved' }).eq('id', card.data.id).select().single();
  const after = await owner.db.from('cards').select('status').eq('id', card.data.id).single();
  return { res, status: after.data!.status as string };
}
const clone = (): CardLayout => JSON.parse(JSON.stringify(render));

describe('the database checks the ink', () => {
  it('measures the share from stored letters from the ink, whatever the browser claims', async () => {
    const ink = clone();
    const mark = [[ink.placed[0].x, ink.placed[0].y - 1], [ink.placed[2].x + 3, ink.placed[2].y - 1.1]];
    ink.paths.push({ kind: 'mark', points: mark });
    ink.realShare = 1;
    const real = render.paths.reduce((n, p) => n + pathMm(p.points), 0);
    const { res } = await approveWith(ink);
    expect(res.error).toBeNull();
    expect(res.data.real_share).toBeCloseTo(real / (real + pathMm(mark)), 4);
    expect(res.data.real_share).toBeLessThan(1);
  });

  it('refuses a stroke the owner never wrote', async () => {
    const ink = clone();
    ink.paths[1].points[1] = [ink.paths[1].points[1][0] + 0.8, ink.paths[1].points[1][1]];
    const { res, status } = await approveWith(ink);
    expect(res.error).not.toBeNull();
    expect(status).toBe('draft');
  });

  it('refuses a letter taken from another person\'s bank', async () => {
    expect((await stranger.db.from('hands').insert({ display_name: 'Sam' })).error).toBeNull();
    const theirs = await stranger.db.from('glyphs').insert(glyphRow('a')).select('id').single();
    expect(theirs.error).toBeNull();
    const ink = clone();
    ink.placed[0].glyphId = String(theirs.data!.id);
    const { res, status } = await approveWith(ink);
    expect(res.error).not.toBeNull();
    expect(status).toBe('draft');
  });

  it('refuses a letter drawn with marks or joins', async () => {
    const { x, y } = render.placed[0];
    const drawn = clone();
    drawn.paths.push({ kind: 'mark', points: [[x, y], [x + 1, y - 4], [x + 2, y]] });
    expect((await approveWith(drawn)).res.error).not.toBeNull();
    const long = clone();
    long.paths.push({ kind: 'join', points: [[x, y], [x + 30, y]] });
    expect((await approveWith(long)).res.error).not.toBeNull();
    const unknown = clone();
    unknown.paths.push({ kind: 'pen' as never, points: [[x, y], [x + 1, y]] });
    expect((await approveWith(unknown)).res.error).not.toBeNull();
    // Leaving a stroke out is allowed only for the dot of an i: never for an a.
    const cut = clone();
    cut.placed[0].glyphId = `${cut.placed[0].glyphId}~`;
    cut.paths.splice(0, 1);
    expect((await approveWith(cut)).res.error).not.toBeNull();
  });

  it('refuses ink that is not the card\'s words', async () => {
    const ink = clone();
    ink.placed = ink.placed.slice(1);
    expect((await approveWith(ink)).res.error).not.toBeNull();
    expect((await approveWith({ realShare: 1, paths: [{ kind: 'glyph', points: [[10, 20], [11, 21]] }] })).res.error).not.toBeNull();
    // Real ink of other words, the same letters in another order, two words run into one, a letter missing,
    // a letter that says it is another.
    expect((await approveWith(inkFor('cab abc\nbac'))).res.error).not.toBeNull();
    expect((await approveWith(inkFor('abccab\nbac'))).res.error).not.toBeNull();
    expect((await approveWith(inkFor('abc ab\nbac'))).res.error).not.toBeNull();
    const relabelled = clone();
    relabelled.placed[0].ch = 'b';
    expect((await approveWith(relabelled, 'bbc cab\nbac')).res.error).not.toBeNull();
    // Words the bank cannot write are never approved with a gap.
    const gap = inkFor('abc cab\nbad');
    expect(gap.missing).toEqual(['d']);
    expect((await approveWith(gap, 'abc cab\nbad')).res.error).not.toBeNull();
    // The same words with their own ink pass.
    expect((await approveWith(inkFor(WORDS))).res.error).toBeNull();
  });
});

describe('never a signature', () => {
  it('refuses a card holding the owner\'s name or initials, from anyone', async () => {
    for (const [u, text] of [
      [lea, 'Love, Jean'],
      [owner, 'Bises, J.M.'],
      [carer, 'jean martin'],
    ] as const) {
      const { content } = await draft(u, text);
      expect(content?.error).not.toBeNull();
    }
  });

  it('accepts words that only contain the name', async () => {
    const { content } = await draft(lea, 'Say hello to Jeanne');
    expect(content?.error).toBeNull();
  });
});

describe('every card has a check link', () => {
  it('tells anyone whose hand and when it was approved, never the words', async () => {
    const { card } = await draft(owner, WORDS);
    await owner.db.from('card_content').update({ render }).eq('card_id', card.data.id);
    const approved = await owner.db.from('cards').update({ status: 'approved' }).eq('id', card.data.id).select().single();
    expect(approved.data.code).not.toBe(card.data.code);
    card.data.code = approved.data.code;
    const { data } = await anon().rpc('check_card', { p_code: card.data.check_code });
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ code: card.data.check_code, owner_name: 'Jean', status: 'approved', sealed_until: null, hand_closed: false });
    expect(Object.keys(data[0]).sort()).toEqual(['approved_at', 'code', 'hand_closed', 'ink_mm', 'owner_name', 'real_share', 'sealed_until', 'status']);
    // The check link's code never opens the card; the card's own link does, and it checks it too.
    expect(card.data.check_code).not.toBe(card.data.code);
    expect((await anon().rpc('open_card', { p_code: card.data.check_code })).data).toEqual([]);
    const opened = await anon().rpc('open_card', { p_code: card.data.code });
    expect(opened.data[0].check_code).toBe(card.data.check_code);
    expect(opened.data[0].body).toBeDefined();
    expect((await anon().rpc('check_card', { p_code: card.data.code })).data[0].code).toBe(card.data.check_code);
  });

  it('answers nothing for an unknown code and opens no draft', async () => {
    expect((await anon().rpc('check_card', { p_code: 'not-a-code' })).data).toEqual([]);
    const { card } = await draft(lea, 'A draft');
    expect((await anon().rpc('open_card', { p_code: card.data.code })).data).toEqual([]);
    expect((await anon().rpc('check_card', { p_code: card.data.code })).data[0].status).toBe('draft');
  });

  it('gives signed-out visitors no table at all', async () => {
    for (const t of ['cards', 'card_content', 'hands', 'members']) {
      const { data } = await anon().from(t).select('*').limit(1);
      expect(data ?? []).toEqual([]);
    }
  });
});

describe('cards for later', () => {
  it('hides a sealed card from everyone, the owner included, until its date', async () => {
    const { card } = await draft(owner, WORDS);
    await owner.db.from('card_content').update({ render }).eq('card_id', card.data.id);
    const sealed = await owner.db.from('cards').update({ status: 'approved', open_at: future() }).eq('id', card.data.id).select().single();
    expect(sealed.data.code).not.toBe(card.data.code);
    card.data.code = sealed.data.code;
    expect(sealed.error).toBeNull();
    for (const u of [owner, lea, paul]) {
      const { data } = await u.db.from('card_content').select('plain_text').eq('card_id', card.data.id);
      expect(data).toEqual([]);
    }
    expect((await anon().rpc('open_card', { p_code: card.data.code })).data).toEqual([]);
    const check = await anon().rpc('check_card', { p_code: sealed.data.code });
    expect(check.data[0].sealed_until).not.toBeNull();
  });

  it('refuses a seal date in the past', async () => {
    const { card } = await draft(owner, 'Too late');
    await owner.db.from('card_content').update({ render }).eq('card_id', card.data.id);
    const res = await owner.db.from('cards').update({ status: 'approved', open_at: new Date(Date.now() - 86400000).toISOString() }).eq('id', card.data.id).select();
    expect(res.error).not.toBeNull();
  });
});

describe('family membership', () => {
  it('lets only the owner see invitations', async () => {
    const { data } = await lea.db.from('invites').select('*');
    expect(data).toEqual([]);
  });

  it('refuses a used invitation and the owner joining their own family', async () => {
    const inv = await owner.db.from('invites').insert({ role: 'family' }).select().single();
    expect((await owner.db.rpc('accept_invite', { p_token: inv.data.token, p_name: 'me' })).error).not.toBeNull();
    expect((await stranger.db.rpc('accept_invite', { p_token: inv.data.token, p_name: 'Sam' })).error).toBeNull();
    expect((await carer.db.rpc('accept_invite', { p_token: inv.data.token, p_name: 'again' })).error).not.toBeNull();
    await owner.db.from('members').delete().eq('member_id', stranger.id);
  });

  it('hides a family from people outside it', async () => {
    const { data } = await stranger.db.from('members').select('*').eq('owner_id', owner.id);
    expect(data).toEqual([]);
  });
});

describe('rebuilding a hand from old letters', () => {
  const trace = (ch: string) => ({ ...glyphRow(ch), source: undefined, owner_id: owner.id, page_id: null });
  const traceRow = (ch: string) => {
    const { source: _s, ...rest } = trace(ch);
    return rest;
  };

  it('lets family add a photo of an old letter, and not a carer or a stranger', async () => {
    const page = { owner_id: owner.id, title: 'Postcard', image: 'data:image/jpeg;base64,AAAA', width: 1, height: 1 };
    expect((await lea.db.from('letter_pages').insert(page)).error).toBeNull();
    expect((await carer.db.from('letter_pages').insert(page)).error).not.toBeNull();
    expect((await stranger.db.from('letter_pages').insert(page)).error).not.toBeNull();
    expect((await carer.db.from('letter_pages').select('id,image,transcript').eq('owner_id',owner.id)).data).toEqual([]);
    expect((await stranger.db.from('letter_pages').select('id').eq('owner_id', owner.id)).data).toEqual([]);
  });

  it('puts a traced letter in the bank only when the owner accepts it', async () => {
    const t = await lea.db.from('traces').insert(traceRow('q')).select().single();
    expect(t.error).toBeNull();
    expect(t.data.status).toBe('pending');
    expect((await carer.db.from('traces').select('id').eq('id',t.data.id)).data).toEqual([]);
    expect((await carer.db.from('traces').insert(traceRow('q'))).error).not.toBeNull();
    const self = await lea.db.from('traces').update({ status: 'accepted' }).eq('id', t.data.id).select();
    expect(self.error !== null || (self.data ?? []).length === 0).toBe(true);
    expect((await owner.db.from('glyphs').select('id').eq('ch', 'q')).data).toEqual([]);
    expect((await owner.db.from('traces').update({ status: 'accepted' }).eq('id', t.data.id).select()).error).toBeNull();
    const { data } = await owner.db.from('glyphs').select('ch, source, source_note').eq('ch', 'q');
    expect(data).toEqual([{ ch: 'q', source: 'traced', source_note: `trace ${t.data.id}` }]);
  });

  it('decides a trace only once', async () => {
    const t = await lea.db.from('traces').insert(traceRow('k')).select().single();
    await owner.db.from('traces').update({ status: 'declined' }).eq('id', t.data.id);
    expect((await owner.db.from('traces').update({ status: 'accepted' }).eq('id', t.data.id).select()).error).not.toBeNull();
  });
});

describe('private records', () => {
  it('keeps reading calls and practice sessions to their own user', async () => {
    expect((await lea.db.from('ai_calls').insert({ kind: 'read_note' })).error).toBeNull();
    expect((await owner.db.from('ai_calls').select('id')).data).toEqual([]);
    expect((await lea.db.from('ai_calls').select('id')).data).toHaveLength(1);
    expect((await anon().rpc('ai_calls_today')).error).not.toBeNull();
    expect(Number((await lea.db.rpc('ai_calls_today')).data)).toBeGreaterThanOrEqual(1);
    expect((await owner.db.from('writing_sessions').insert({ x_height_mm: 2.1, steadiness: 0.8, guides: true, stroke_count: 30 })).error).toBeNull();
    expect((await lea.db.from('writing_sessions').select('id').eq('user_id', owner.id)).data).toEqual([]);
  });

  it('records at most 50 reading calls a day for one user, however they are sent', async () => {
    const rows = (n: number) => Array.from({ length: n }, () => ({ kind: 'read_note' }));
    expect((await carer.db.from('ai_calls').insert(rows(51))).error).not.toBeNull();
    expect((await carer.db.from('ai_calls').select('id')).data).toEqual([]);
    expect((await carer.db.from('ai_calls').insert(rows(50))).error).toBeNull();
    expect((await carer.db.from('ai_calls').insert(rows(1))).error).not.toBeNull();
    expect((await carer.db.from('ai_calls').select('id')).data).toHaveLength(50);
  });
});

describe('the hand closes', () => {
  it('ignores a closure vote from the owner, a carer or a stranger', async () => {
    for (const u of [owner, carer, stranger]) expect((await u.db.from('closure_votes').insert({ owner_id: owner.id })).error).not.toBeNull();
  });

  it('stays open after one family confirmation', async () => {
    expect((await lea.db.from('closure_votes').insert({ owner_id: owner.id })).error).toBeNull();
    expect((await owner.db.from('glyphs').select('id')).data).toHaveLength(4);
  });

  it('closes for good after a second family confirmation, while approved cards stay valid', async () => {
    const { card } = await draft(owner, WORDS);
    await owner.db.from('card_content').update({ render }).eq('card_id', card.data.id);
    const approved = await owner.db.from('cards').update({ status: 'approved' }).eq('id', card.data.id).select().single();
    card.data.code = approved.data.code;
    const { card: pending } = await draft(lea, 'Drafted before');

    expect((await paul.db.from('closure_votes').insert({ owner_id: owner.id })).error).toBeNull();

    expect((await owner.db.from('glyphs').select('id')).data).toEqual([]);
    expect((await owner.db.from('glyphs').insert(glyphRow('d'))).error).not.toBeNull();
    expect((await draft(lea, 'A new card')).card.error).not.toBeNull();
    await owner.db.from('card_content').update({ render }).eq('card_id', pending.data.id);
    expect((await owner.db.from('cards').update({ status: 'approved' }).eq('id', pending.data.id).select()).error).not.toBeNull();
    const check = await anon().rpc('check_card', { p_code: card.data.code });
    expect(check.data[0]).toMatchObject({ status: 'approved', hand_closed: true });
    expect((await anon().rpc('open_card', { p_code: card.data.code })).data).toHaveLength(1);
  });
});
