import { aligned, wordKey } from './alignment';
import type { CardLayout, Glyph } from './types';

/** A word of a card that was read back as something else. */
export interface Misread {
  /** Its place on the card, counting every word from 0 (as `PlacedGlyph.word`). */
  index: number;
  text: string;
  /** What the readers saw there, or null when they saw nothing. */
  read: string | null;
}

const gapWords = (gaps: { before: number; text: string }[] | undefined, at: number): { text: string; alternative?: string }[] =>
  (gaps ?? []).filter((g) => g.before === at).flatMap((g) => g.text.split(/\s+/).filter(Boolean).map((text) => ({ text })));

/**
 * Compares what a card should say with what was read from a picture of it. A word counts as read when either
 * reader saw it: a family member who knows the writer needs no more than that. Capitals and punctuation are ignored.
 */
export function misreadWords(text: string, lines: { words: { text: string; alternative?: string }[]; gaps?: { before: number; text: string }[] }[]): Misread[] {
  const wanted = text.split(/\s+/).filter(Boolean).map((t, index) => ({ t, index, key: wordKey(t) })).filter((w) => w.key);
  // Words only the second reader saw stand where it saw them.
  const all = lines.flatMap((l) => l.words.flatMap((w, i) => [...gapWords(l.gaps, i), w]).concat(gapWords(l.gaps, l.words.length)));
  const seen = all.map((w) => ({ text: w.text, keys: [wordKey(w.text), wordKey(w.alternative ?? '')].filter(Boolean) })).filter((w) => w.keys.length > 0);
  const pairs = aligned(wanted, seen, (a, b) => b.keys.includes(a.key));
  const out: Misread[] = [];
  let i = 0;
  let j = 0;
  for (const [end, stop] of [...pairs, [wanted.length, seen.length]]) {
    for (; i < end; i += 1) {
      out.push({ index: wanted[i].index, text: wanted[i].t, read: j < stop ? seen[j].text : null });
      if (j < stop) j += 1;
    }
    i = end + 1;
    j = stop + 1;
  }
  return out;
}

/** What a word of the card was written with: old words (`w:`) and single letters (`g:`), to write it another way. */
export function inkOf(layout: CardLayout, glyphs: Glyph[], words: number[]): string[] {
  const byId = new Map(glyphs.map((g) => [g.id, g]));
  const out = new Set<string>();
  for (const p of layout.placed) {
    if (p.word === undefined || !words.includes(p.word)) continue;
    const id = p.glyphId.replace(/~$/, '');
    const origin = byId.get(id)?.origin;
    out.add(origin ? `w:${origin.w}` : `g:${id}`);
  }
  return [...out];
}

/** The letters left once some ink is set aside; a character with no other letter keeps the ones it has. */
export function withoutInk(glyphs: Glyph[], avoid: Iterable<string>): Glyph[] {
  const out = new Set(avoid);
  const kept = glyphs.filter((g) => !out.has(g.origin ? `w:${g.origin.w}` : `g:${g.id}`));
  const have = new Set(kept.map((g) => g.ch));
  return have.size === new Set(glyphs.map((g) => g.ch)).size ? kept : glyphs.filter((g) => kept.includes(g) || !have.has(g.ch));
}
