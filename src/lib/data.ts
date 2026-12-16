import { Bank, glyphFromRow, type CardLayout, type CardLine, type Glyph, type GlyphOrigin, type GlyphRow, type InkLengths, type InkName, type NormalizedGlyph } from '../core';
import { backend, type Backend } from './backend';

export interface Hand {
  demo_created_at?: string | null;
  owner_id: string;
  display_name: string;
  signature_words: string[];
  joined: boolean;
  created_at: string;
}

export interface Membership {
  owner_id: string;
  member_id: string;
  role: 'family' | 'carer';
  member_name: string;
  created_at: string;
}

export interface Card {
  id: number;
  /** Opens the card, once approved and once its date has come. */
  code: string;
  /** Only checks whose hand wrote the card and when it was approved; never opens it. */
  check_code: string;
  owner_id: string;
  author_id: string;
  recipient: string | null;
  status: 'draft' | 'approved';
  approved_at: string | null;
  open_at: string | null;
  real_share: number | null;
  ink_mm: InkLengths | null;
  created_at: string;
  updated_at: string;
}

export interface CardBody {
  lines: CardLine[];
  joined?: boolean;
  size?: 'a6' | 'a5' | 'postcard';
  ink?: InkName;
}

export interface CardContent {
  card_id: number;
  owner_id: string;
  body: CardBody;
  plain_text: string;
  render: CardLayout | null;
}

export interface Invite {
  token: string;
  owner_id: string;
  role: 'family' | 'carer';
  label: string | null;
  created_at: string;
  expires_at: string;
  used_by: string | null;
  used_at: string | null;
}

export interface LetterLine {
  text: string;
  words: { text: string }[];
  confidence: number;
  box?: number[];
}

export interface LetterPage {
  id: number;
  owner_id: string;
  added_by: string;
  title: string | null;
  image: string;
  width: number | null;
  height: number | null;
  transcript: { lines: LetterLine[]; model?: string } | null;
  created_at: string;
}

export interface Trace {
  id: number;
  owner_id: string;
  page_id: number | null;
  traced_by: string;
  ch: string;
  strokes: number[][][];
  width: number;
  top: number;
  bottom: number;
  ink_length: number;
  status: 'pending' | 'accepted' | 'declined';
  created_at: string;
  /** For a letter kept inside a word of an old letter: where it stood (see GlyphOrigin). */
  origin?: GlyphOrigin | null;
}

export interface WritingSession {
  id: number;
  created_at: string;
  x_height_mm: number | null;
  steadiness: number | null;
  guides: boolean;
  stroke_count: number | null;
}

function must<T>(r: { data: T | null; error: unknown }): T {
  if (r.error) throw r.error;
  return r.data as T;
}

export async function getHand(db: Backend, ownerId: string): Promise<Hand | null> {
  return must(await db.from('hands').select('*').eq('owner_id', ownerId).maybeSingle()) as Hand | null;
}

export async function createHand(db: Backend, h: Pick<Hand, 'display_name' | 'signature_words' | 'joined' | 'demo_created_at'>): Promise<Hand> {
  return must(await db.from('hands').insert(h).select().single()) as Hand;
}

export async function updateHand(db: Backend, ownerId: string, h: Partial<Pick<Hand, 'display_name' | 'signature_words' | 'joined'>>): Promise<void> {
  must(await db.from('hands').update(h).eq('owner_id', ownerId).select());
}

/** Hands the user helps with, and their role around each. */
export async function myMemberships(db: Backend, userId: string): Promise<(Membership & { hand: Pick<Hand, 'display_name'> | null })[]> {
  const rows = must(await db.from('members').select('*, hand:hands(display_name)').eq('member_id', userId)) as (Membership & {
    hand: Pick<Hand, 'display_name'> | null;
  })[];
  return rows;
}

export async function familyOf(db: Backend, ownerId: string): Promise<Membership[]> {
  return must(await db.from('members').select('*').eq('owner_id', ownerId).order('created_at')) as Membership[];
}

export async function removeMember(db: Backend, ownerId: string, memberId: string): Promise<void> {
  must(await db.from('members').delete().eq('owner_id', ownerId).eq('member_id', memberId).select());
}

export async function loadBankRows(db: Backend, ownerId: string): Promise<GlyphRow[]> {
  const out: GlyphRow[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = must(
      await db.from('glyphs').select('id, ch, strokes, width, top, bottom, ink_length, source, source_note, origin').eq('owner_id', ownerId).order('id').range(from, from + 999),
    ) as GlyphRow[];
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

export async function loadBank(db: Backend, ownerId: string): Promise<{ bank: Bank; glyphs: Glyph[] }> {
  const glyphs = (await loadBankRows(db, ownerId)).map(glyphFromRow);
  return { bank: new Bank(glyphs), glyphs };
}

export async function addGlyphs(
  db: Backend,
  items: { ch: string; n: NormalizedGlyph; source: 'written' | 'sample'; note?: string }[],
): Promise<void> {
  for (let i = 0; i < items.length; i += 100) {
    const batch = items.slice(i, i + 100).map((it) => ({
      ch: it.ch,
      strokes: it.n.strokes,
      width: it.n.width,
      top: it.n.top,
      bottom: it.n.bottom,
      ink_length: it.n.inkLength,
      source: it.source,
      source_note: it.note ?? null,
    }));
    must(await db.from('glyphs').insert(batch));
  }
}

/** Removes the letters kept inside words of old letters (single letters chosen from them stay). */
export async function removeWordLetters(db: Backend, ownerId: string): Promise<void> {
  must(await db.from('glyphs').delete().eq('owner_id', ownerId).not('origin', 'is', null));
}

export async function removeSamples(db: Backend, ownerId: string): Promise<void> {
  must(await db.from('glyphs').delete().eq('owner_id', ownerId).eq('source', 'sample'));
}

export async function deletePage(db: Backend, id: number): Promise<void> {
  must(await db.from('letter_pages').delete().eq('id', id).select('id').single());
}

export async function replaceLink(db: Backend, id: number): Promise<void> {
  must(await db.rpc('rotate_card_link', { p_card_id: id }));
}

export async function deleteGlyph(db: Backend, id: string): Promise<void> {
  must(await db.from('glyphs').delete().eq('id', Number(id)).select());
}

export async function listCards(db: Backend): Promise<Card[]> {
  return must(await db.from('cards').select('*').order('created_at', { ascending: false }).limit(200)) as Card[];
}

export async function getCard(db: Backend, id: number): Promise<{ card: Card; content: CardContent | null } | null> {
  const card = must(await db.from('cards').select('*').eq('id', id).maybeSingle()) as Card | null;
  if (!card) return null;
  const content = must(await db.from('card_content').select('*').eq('card_id', id).maybeSingle()) as CardContent | null;
  return { card, content };
}

/** Saves a draft: the card, then its words. A refused text removes the empty card again. */
export async function createDraft(
  db: Backend,
  d: { ownerId: string; recipient: string | null; body: CardBody; plainText: string; render?: CardLayout | null },
): Promise<Card> {
  const card = must(
    await db.from('cards').insert({ owner_id: d.ownerId, recipient: d.recipient }).select().single(),
  ) as Card;
  const res = await db.from('card_content').insert({
    card_id: card.id,
    owner_id: d.ownerId,
    body: d.body,
    plain_text: d.plainText,
    render: d.render ?? null,
  });
  if (res.error) {
    await db.from('cards').delete().eq('id', card.id);
    throw res.error;
  }
  return card;
}

export async function editDraft(db: Backend, cardId: number, body: CardBody, plainText: string) {
  must(await db.from('card_content').update({ body, plain_text: plainText, render: null }).eq('card_id',cardId).select('card_id').single());
}

/** Both writes share one transaction. A refused approval leaves a text-only draft. */
export async function approveCard(db: Backend, cardId: number, render: CardLayout, openAt: string | null): Promise<Card> {
  const rows = must(await db.rpc('approve_inked_card', { p_card_id: cardId, p_render: render, p_open_at: openAt })) as Card[];
  if (!rows.length) throw new Error('Only the owner approves a card');
  return rows[0];
}

export async function deleteCard(db: Backend, cardId: number): Promise<void> {
  must(await db.from('cards').delete().eq('id', cardId).select());
}

export async function createInvite(db: Backend, role: 'family' | 'carer', label: string | null): Promise<Invite> {
  return must(await db.from('invites').insert({ role, label }).select().single()) as Invite;
}

export async function listInvites(db: Backend): Promise<Invite[]> {
  return must(await db.from('invites').select('*').order('created_at', { ascending: false })) as Invite[];
}

export async function acceptInvite(db: Backend, token: string, name: string): Promise<string> {
  return must(await db.rpc('accept_invite', { p_token: token, p_name: name })) as string;
}

export async function closureVotes(db: Backend, ownerId: string): Promise<{ voter_id: string; created_at: string }[]> {
  return must(await db.from('closure_votes').select('voter_id, created_at').eq('owner_id', ownerId)) as {
    voter_id: string;
    created_at: string;
  }[];
}

export async function voteClosure(db: Backend, ownerId: string): Promise<void> {
  must(await db.from('closure_votes').insert({ owner_id: ownerId }));
}

export async function bankCoverage(db: Backend, ownerId: string): Promise<Record<string, number>> {
  const rows = must(await db.rpc('bank_coverage', { p_owner: ownerId })) as { ch: string; n: number }[];
  return Object.fromEntries(rows.map((r) => [r.ch, Number(r.n)]));
}

export async function listPages(db: Backend, ownerId: string): Promise<Omit<LetterPage, 'image'>[]> {
  return must(
    await db.from('letter_pages').select('id, owner_id, added_by, title, width, height, transcript, created_at').eq('owner_id', ownerId).order('created_at'),
  ) as Omit<LetterPage, 'image'>[];
}

export async function getPage(db: Backend, id: number): Promise<LetterPage | null> {
  return must(await db.from('letter_pages').select('*').eq('id', id).maybeSingle()) as LetterPage | null;
}

export async function addPage(
  db: Backend,
  p: { owner_id: string; title: string | null; image: string; width: number; height: number },
): Promise<LetterPage> {
  return must(await db.from('letter_pages').insert(p).select('id, owner_id, added_by, title, width, height, transcript, created_at').single()) as LetterPage;
}

export async function savePageTranscript(db: Backend, id: number, transcript: LetterPage['transcript']): Promise<void> {
  must(await db.from('letter_pages').update({ transcript }).eq('id', id).select('id'));
}

export async function listTraces(db: Backend, ownerId: string): Promise<Trace[]> {
  return must(await db.from('traces').select('*').eq('owner_id', ownerId).order('created_at', { ascending: false })) as Trace[];
}

export async function addTrace(db: Backend, t: { owner_id: string; page_id: number | null; ch: string; n: NormalizedGlyph }): Promise<void> {
  must(
    await db.from('traces').insert({
      owner_id: t.owner_id,
      page_id: t.page_id,
      ch: t.ch,
      strokes: t.n.strokes,
      width: t.n.width,
      top: t.n.top,
      bottom: t.n.bottom,
      ink_length: t.n.inkLength,
    }),
  );
}

/**
 * Several letters at once (letters lifted from a photo), pending the owner's decision, in batches. A letter kept
 * inside an old word carries its place in it. Returns their ids.
 */
export async function addTraces(
  db: Backend,
  ownerId: string,
  pageId: number | null,
  letters: { ch: string; n: NormalizedGlyph; origin?: GlyphOrigin }[],
): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < letters.length; i += 100) {
    const rows = letters.slice(i, i + 100).map((t) => ({
      owner_id: ownerId,
      page_id: pageId,
      ch: t.ch,
      strokes: t.n.strokes,
      width: t.n.width,
      top: t.n.top,
      bottom: t.n.bottom,
      ink_length: t.n.inkLength,
      origin: t.origin ?? null,
    }));
    ids.push(...(must(await db.from('traces').insert(rows).select('id')) as { id: number }[]).map((r) => r.id));
  }
  return ids;
}

/** The owner's decision on several letters at once, in batches. */
export async function decideTraces(db: Backend, ids: number[], status: 'accepted' | 'declined'): Promise<void> {
  for (let i = 0; i < ids.length; i += 100) must(await db.from('traces').update({ status }).in('id', ids.slice(i, i + 100)).select('id'));
}

export async function decideTrace(db: Backend, id: number, status: 'accepted' | 'declined'): Promise<void> {
  must(await db.from('traces').update({ status }).eq('id', id).select('id'));
}

export async function addWritingSession(db: Backend, s: Omit<WritingSession, 'id' | 'created_at'>): Promise<void> {
  must(await db.from('writing_sessions').insert(s));
}

export async function listWritingSessions(db: Backend): Promise<WritingSession[]> {
  return must(await db.from('writing_sessions').select('*').order('created_at').limit(500)) as WritingSession[];
}

export interface CardCheck {
  code: string;
  owner_name: string;
  status: 'draft' | 'approved';
  approved_at: string | null;
  sealed_until: string | null;
  real_share: number | null;
  ink_mm: InkLengths | null;
  hand_closed: boolean;
}

export interface OpenedCard {
  check_code: string;
  code: string;
  owner_name: string;
  recipient: string | null;
  approved_at: string;
  body: CardBody;
  render: CardLayout;
  real_share: number | null;
  ink_mm: InkLengths | null;
}

/** Public reads through a client that is never signed in. */
const publicDb = () => backend('imh-public');

export async function checkCard(code: string): Promise<CardCheck | null> {
  const rows = must(await publicDb().rpc('check_card', { p_code: code })) as CardCheck[];
  return rows[0] ?? null;
}

export async function openCard(code: string): Promise<OpenedCard | null> {
  const rows = must(await publicDb().rpc('open_card', { p_code: code })) as OpenedCard[];
  return rows[0] ?? null;
}
