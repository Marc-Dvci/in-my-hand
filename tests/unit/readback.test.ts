import { describe, expect, it } from 'vitest';
import { Bank, inkOf, layoutCard, linesFromTyped, misreadWords, withoutInk, type Glyph } from '../../src/core';
import { glyph } from './helpers';

const line = (...words: (string | [string, string])[]) => ({ words: words.map((w) => (typeof w === 'string' ? { text: w } : { text: w[0], alternative: w[1] })) });

describe('reading a card back', () => {
  const text = 'Dear Anna,\nYou are ten today.';

  it('finds nothing to say when every word is read, whatever the capitals and punctuation', () => {
    expect(misreadWords(text, [line('dear', 'anna'), line('You', 'are', 'ten', 'today!')])).toEqual([]);
  });

  it('names the word that reads as another, with what was read', () => {
    expect(misreadWords(text, [line('Dear', 'Anna,'), line('You', 'are', 'here', 'today.')])).toEqual([{ index: 4, text: 'ten', read: 'here' }]);
  });

  it('accepts a word that either reader saw', () => {
    expect(misreadWords(text, [line('Dear', ['Irene', 'Anna']), line('You', 'are', ['here', 'ten'], 'today')])).toEqual([]);
    expect(misreadWords(text, [line('Dear', 'Anna'), { ...line('You', 'are', 'today'), gaps: [{ before: 2, text: 'ten' }] }])).toEqual([]);
  });

  it('says when a word was not read at all, and ignores extra words', () => {
    expect(misreadWords(text, [line('Dear', 'Anna'), line('You', 'are', 'today')])).toEqual([{ index: 4, text: 'ten', read: null }]);
    expect(misreadWords(text, [line('Dear', 'my', 'Anna'), line('You', 'are', 'ten', 'today')])).toEqual([]);
    expect(misreadWords(text, [])).toHaveLength(6);
  });

  it('counts words over line breaks and skips marks that are not words', () => {
    expect(misreadWords('One -\n\ntwo', [line('One'), line('too')])).toEqual([{ index: 2, text: 'two', read: 'too' }]);
  });
});

describe('writing a word with other ink', () => {
  const inWord = (id: string, ch: string, w: string, i: number, n: number): Glyph => ({
    ...glyph(id, ch, [[[0, 0], [0.5, -0.8], [0.8, 0]]]), source: 'traced', origin: { w, i, n, x: i * 0.9, q: 0.9 },
  });
  const single = (id: string, ch: string): Glyph => ({ ...glyph(id, ch, [[[0, 0], [0.5, -0.8], [0.8, 0]]]), source: 'traced' });
  const glyphs = [inWord('1', 't', 'p.1.0', 0, 3), inWord('2', 'e', 'p.1.0', 1, 3), inWord('3', 'n', 'p.1.0', 2, 3), single('4', 't'), single('5', 'e'), single('6', 'n'), single('7', 'a')];
  const card = (g: Glyph[]) => layoutCard(linesFromTyped('a ten'), new Bank(g), { seed: 4 });

  it('knows which old word or letter each word of the card was written with', () => {
    const layout = card(glyphs);
    expect(layout.placed.map((p) => p.word)).toEqual([0, 1, 1, 1]);
    expect(inkOf(layout, glyphs, [1])).toEqual(['w:p.1.0']);
    expect(inkOf(layout, glyphs, [0])).toEqual(['g:7']);
  });

  it('sets that ink aside and still writes the word', () => {
    const left = withoutInk(glyphs, inkOf(card(glyphs), glyphs, [1]));
    expect(left.map((g) => g.id)).toEqual(['4', '5', '6', '7']);
    const again = card(left);
    expect(again.missing).toEqual([]);
    expect(again.runs ?? []).toEqual([]);
  });

  it('keeps the only letter there is for a character', () => {
    expect(withoutInk(glyphs, ['g:7', 'g:4']).map((g) => g.id)).toEqual(['1', '2', '3', '5', '6', '7']);
  });
});
