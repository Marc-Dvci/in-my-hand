import { moveGaps, wordsOf } from '../../src/core/alignment';
import { scoreWords } from '../../evaluation/reading-benchmark';
import { describe, expect, it, vi } from 'vitest';
import { cer, levenshtein, normalise, wrongWords } from '../../evaluation/reading-benchmark';
import type { Reader } from '../../server/app';
import { chatReader, mantleUrl, pairedReader } from '../../server/mantle';
import { markDoubts, matchedIndexes, ReadingError, wordKey, type Reading } from '../../server/reading';

const reading = (...lines: string[]): Reading => ({
  lines: lines.map((t) => ({ text: t, words: t.split(' ').map((w) => ({ text: w, crossed: false, underlined: false, doubt: false })), confidence: 0.9 })),
});
const input = { bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/png', mode: 'note' as const };

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe('chatReader', () => {
  it('sends one image and the instruction to the Chat Completions endpoint with the bearer token', async () => {
    const { f, calls } = fakeFetch(200, { choices: [{ message: { content: '{"lines":[{"text":"Bonjour","words":[{"text":"Bonjour"}]}]}' } }] });
    const r = chatReader({ url: mantleUrl('us-east-1'), model: 'm', token: async () => 'tok', fetch: f });
    const out = await r.read(input);
    expect(out.lines[0].text).toBe('Bonjour');
    expect(calls[0].url).toBe('https://bedrock-mantle.us-east-1.api.aws/v1/chat/completions');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe('m');
    expect(body.temperature).toBe(0);
    expect(body.messages[0].content[0].image_url.url).toBe('data:image/png;base64,AQID');
    expect(body.messages[0].content[1].text).toMatch(/tremor/);
  });

  it('asks for line boxes when reading an old letter', async () => {
    const { f, calls } = fakeFetch(200, { choices: [{ message: { content: '{"lines":[]}' } }] });
    await chatReader({ url: 'u', model: 'm', token: async () => 't', fetch: f }).read({ ...input, mode: 'letter' });
    expect(JSON.parse(String(calls[0].init.body)).messages[0].content[1].text).toMatch(/bounding box/);
  });

  it('reports an endpoint refusal or a network failure as unavailable', async () => {
    const refused = chatReader({ url: 'u', model: 'm', token: async () => 't', fetch: fakeFetch(403, 'denied').f });
    await expect(refused.read(input)).rejects.toMatchObject({ code: 'READING_UNAVAILABLE' });
    const down = chatReader({ url: 'u', model: 'm', token: async () => 't', fetch: (async () => { throw new Error('offline'); }) as unknown as typeof fetch });
    await expect(down.read(input)).rejects.toMatchObject({ code: 'READING_UNAVAILABLE' });
    const noToken = chatReader({ url: 'u', model: 'm', token: async () => { throw new Error('no creds'); }, fetch: fakeFetch(200, {}).f });
    await expect(noToken.read(input)).rejects.toMatchObject({ code: 'READING_UNAVAILABLE' });
  });

  it('reports a reply without text as a failed reading', async () => {
    const r = chatReader({ url: 'u', model: 'm', token: async () => 't', fetch: fakeFetch(200, { choices: [] }).f });
    await expect(r.read(input)).rejects.toMatchObject({ code: 'READING_FAILED' });
  });
});

const fixed = (model: string, out: Reading | Error, delayMs = 0): Reader => ({
  model,
  read: () => new Promise((resolve, reject) => setTimeout(() => (out instanceof Error ? reject(out) : resolve(out)), delayMs)),
});

describe('pairedReader', () => {
  it('returns the first reading with the words the second read differently marked', async () => {
    const r = pairedReader(fixed('a', reading('Tämän on kannis päivä')), fixed('b', reading('Tänään on kaunis päivä')));
    const out = await r.read(input);
    expect(out.lines[0].words.map((w) => [w.text, w.doubt])).toEqual([
      ['Tämän', true],
      ['on', false],
      ['kannis', true],
      ['päivä', false],
    ]);
    expect(out.checked).toBe(true);
    expect(r.model).toBe('a + b');
  });

  it('falls back to the second reader when the first fails, and fails when both do', async () => {
    const second = reading('Bonjour');
    expect(await pairedReader(fixed('a', new Error('down')), fixed('b', second)).read(input)).toEqual({ ...second, checked: false });
    await expect(pairedReader(fixed('a', new ReadingError('READING_UNAVAILABLE', 'x')), fixed('b', new Error('down'))).read(input)).rejects.toBeInstanceOf(ReadingError);
  });

  it('returns the first reading unmarked, and says so, when the second fails or is too slow', async () => {
    const first = reading('Que voulez-vous ?');
    expect(await pairedReader(fixed('a', first), fixed('b', new Error('down'))).read(input)).toEqual({ ...first, checked: false });
    vi.useFakeTimers();
    const pending = pairedReader(fixed('a', first), fixed('b', reading('Quoi'), 60_000), 500).read(input);
    await vi.advanceTimersByTimeAsync(600);
    expect(await pending).toEqual({ ...first, checked: false });
    vi.useRealTimers();
  });

  it('waits longer for the second reader when a card is read back', async () => {
    vi.useFakeTimers();
    const slow = () => pairedReader(fixed('a', reading('Dear Anna')), fixed('b', reading('Dear Anna'), 15_000));
    const note = slow().read(input);
    const card = slow().read({ ...input, mode: 'card' });
    await vi.advanceTimersByTimeAsync(16_000);
    expect((await note).checked).toBe(false);
    expect((await card).checked).toBe(true);
    vi.useRealTimers();
  });
});

describe('doubt marking', () => {
  it('compares words without case or surrounding punctuation', () => {
    expect(wordKey('«Bonjour,»')).toBe('bonjour');
    expect(wordKey('vous ?')).toBe('vous');
    expect(wordKey('L’été')).toBe("l'été");
  });

  it('keeps the longest run of words both readings share', () => {
    expect([...matchedIndexes(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'd'])]).toEqual([0, 2, 3]);
    expect([...matchedIndexes([], ['a'])]).toEqual([]);
  });

  it('flags nothing when both readers agree, across line breaks', () => {
    const out = markDoubts(reading('Dear Emma,', 'happy birthday'), reading('Dear Emma, happy', 'birthday!'));
    expect(out.lines.flatMap((l) => l.words).some((w) => w.doubt)).toBe(false);
  });

  it('flags a word the second reader left out', () => {
    const out = markDoubts(reading('La démarche est aussi gênée'), reading('La démarche aussi gênée'));
    expect(out.lines[0].words.filter((w) => w.doubt).map((w) => w.text)).toEqual(['est']);
  });
});

describe('benchmark scoring', () => {
  it('normalises apostrophes, dashes, spacing and closing punctuation', () => {
    expect(normalise('J’ai  changé — ')).toBe("J'ai changé");
    expect(normalise('Que voulez-vous ?')).toBe('Que voulez-vous?');
    expect(normalise('lettre.')).toBe('lettre');
  });

  it('measures edits between strings of characters', () => {
    expect(levenshtein('kaunis', 'kannis')).toBe(1);
    expect(levenshtein('', 'abc')).toBe(3);
    expect(levenshtein('päivä', 'päivä')).toBe(0);
  });

  it('scores against the closest accepted reading, capped at 1', () => {
    expect(cer('ma lettre', ['mes lettres', 'ma lettre'])).toBe(0);
    expect(cer('Tänään on kannis päivä', ['Tänään on kaunis päivä'])).toBeCloseTo(1 / 22, 6);
    expect(cer('a completely different and much longer text', ['short'])).toBe(1);
  });

  it('finds the wrong words of a reading', () => {
    expect(wrongWords(reading('Tämän on kannis päivä'), ['Tänään on kaunis päivä'])).toEqual([true, false, true, false]);
  });
});

it('recognizes missing negation and alternatives, including empty and trailing regions', () => {
  const compared = markDoubts(reading('I can come ?'),reading('I can never come tomorrow'));
  expect(compared.lines[0].gaps).toEqual([{ before: 2, text: 'never' }, { before: 4, text: 'tomorrow' }]);
  expect(markDoubts(reading(), reading('Yes')).lines[0].gaps).toEqual([{before:0,text:'Yes'}]);
  const dates = markDoubts(reading('Lea 1859 —'),reading('Léa 1869'));
  expect(dates.lines[0].words.map(w => w.alternative)).toEqual(['Léa','1869',undefined]);
  expect(scoreWords(reading('I can come ?'), ['I can never come'])).toMatchObject({ wrong:[false,false,false], deletions:1, errors:1 });
  expect(scoreWords(reading('Lea 1859 again —'),['Léa 1869'])).toMatchObject({ substitutions:2, insertions:1, errors:3 });
});
it('keeps marks on unchanged words as other words are edited', () => {
  const before = wordsOf('see Monday Monday again', []);
  before[2] = { ...before[2], crossed: true, underlined: true, doubt: true };
  const inserted = wordsOf('I see Monday Monday again',before);
  expect(inserted[3]).toBe(before[2]);
  expect(wordsOf('Monday Monday again',inserted)[1]).toBe(before[2]);
  expect(wordsOf('see Sunday Monday again',before)[2]).toBe(before[2]);
});

it('moves missing words with their position in an edited message', () => {
  const prior = wordsOf('I can come',[]);
  const gaps = [{before:2,text:'never'},{before:3,text:'today'}];
  expect(moveGaps(gaps,prior,wordsOf('Yes I can come',prior))).toEqual([{before:3,text:'never'},{before:4,text:'today'}]);
  expect(moveGaps(gaps,prior,wordsOf('come',prior))[0].before).toBe(0);
});
