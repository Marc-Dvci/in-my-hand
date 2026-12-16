/**
 * How well can a card in a rebuilt hand be read? Twelve card messages are written in the hand of the 1897 letter, as
 * the app writes them, and both Bedrock readers read a picture of each card without being told what it says, with the
 * app's own reader and waits (`card` mode). Words that read as something else are written once more with other ink, as
 * "Write it with other letters" does, and read again.
 *
 * The letters are found with the letter's checked transcription, or, with `--reading bedrock`, with the reading Bedrock
 * gave in the app before anyone corrected it (`samples/tuskegee-1897-bedrock-reading.json`).
 *
 *   AWS_PROFILE=<profile> npx tsx evaluation/read-back.ts [--reading checked|bedrock]
 *
 * Writes evaluation/results/read-back-<date>-<reading>.json and prints the totals.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { getTokenProvider } from '@aws/bedrock-token-generator';
import { fromNodeProviderChain } from '@aws-sdk/credential-providers';
import { chromium } from '@playwright/test';
import type { Reader } from '../server/app';
import { chatReader, mantleUrl, pairedReader } from '../server/mantle';
import { Bank, inkOf, layoutCard, layoutToSvg, linesFromTyped, makeGlyph, misreadWords, seedFrom, withoutInk, type Glyph, type Misread } from '../src/core';
import { liftLetters } from '../src/core/lift';
import { chooseLetters, normalized, wordLetters } from '../src/lib/lifting';
import { LETTER_SAMPLES } from '../src/lib/samples';


/** Messages of the kind people put on cards, using characters the letter has. */
const MESSAGES = [
  'Dear Anna,\nYou are ten today.\nI hope the year\nis good to you.\nAll our love,',
  'Dear Mary,\nThank you for the flowers.\nThey are on my window.',
  'My dear Rose,\nforty years, and I still\nsave the last dance for you.',
  'Dear Anna,\nThank you for the photos.\nYou are the best part\nof our year.',
  'Dear Robert,\nThank you for your letter.\nI hope you are all well\nand that school is good.',
  'Dear Leo,\nI am proud of you.\nWork hard, and write\nto us soon.',
  'Dear Nora,\nThe garden is full of roses.\nWe will see you\nin the spring.',
  'My dear friends,\nThe new house is lovely.\nThank you for helping\nus move.',
  'Dear Tom,\nWe wish you luck\non Monday.\nWe are all with you.',
  'Dear Miss Williams,\nThank you for teaching\nmy son to read.',
  'Dear Rita,\nYour father and I are well.\nThe train was on time.',
  'Dear Wes,\nI still have the watch\nyou gave me.',
];

const LETTER = LETTER_SAMPLES[0];
const source = process.argv.includes('bedrock') ? 'bedrock' : 'checked';
const transcription: string[] =
  source === 'bedrock' ? JSON.parse(readFileSync(new URL('./samples/tuskegee-1897-bedrock-reading.json', import.meta.url), 'utf8')).lines : [...LETTER.lines];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 994 } });
const photo = `data:image/jpeg;base64,${readFileSync(new URL(`../public${LETTER.src}`, import.meta.url)).toString('base64')}`;
const [width, height, b64] = await page.evaluate(async (src) => {
  const img = new Image();
  img.src = src;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let s = '';
  for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
  return [c.width, c.height, btoa(s)] as const;
}, photo);
const found = liftLetters({ width, height, data: Buffer.from(b64, 'base64') }, transcription);
const glyphs: Glyph[] = [
  ...[...chooseLetters(found.letters).picked].map((l, i) => makeGlyph(`l${i}`, l.ch, normalized(l), 'traced')),
  ...wordLetters(found, 1).map((w, i) => ({ ...makeGlyph(`w${i}`, w.letter.ch, w.n, 'traced'), origin: w.origin })),
];

const token = getTokenProvider({ credentials: fromNodeProviderChain(), region: 'us-east-1', expiresInSeconds: 900 });
/** Seconds each reader took, to see how often the second one answers inside the app's wait. */
const took: Record<string, number[]> = {};
const timed = (r: Reader): Reader => ({
  model: r.model,
  async read(input) {
    const t = Date.now();
    try {
      return await r.read(input);
    } finally {
      (took[r.model] ??= []).push((Date.now() - t) / 1000);
    }
  },
});
// The app's reader, with the app's waits (server/index.ts).
const reader = pairedReader(
  timed(chatReader({ url: mantleUrl('us-east-1'), model: 'moonshotai.kimi-k2.5', token })),
  timed(chatReader({ url: mantleUrl('us-east-1'), model: 'qwen.qwen3-vl-235b-a22b-instruct', token })),
);
async function readBack(text: string, avoid: string[]) {
  // The options `renderCard` in src/lib/cards.ts uses for an A6 card.
  const layout = layoutCard(linesFromTyped(text), new Bank(withoutInk(glyphs, avoid)), { joined: true, wrapBelowMm: 3, seed: seedFrom(text) });
  if (layout.missing.length) throw new Error(`The letter has no ${layout.missing.join(' ')} for: ${text}`);
  await page.setContent(`<body style="margin:0">${layoutToSvg(layout, { ink: '#111' }).replace(/width="[^"]*" height="[^"]*"/, 'width="1400" height="994"')}`);
  const reading = await reader.read({ bytes: new Uint8Array(await page.screenshot()), mediaType: 'image/png', mode: 'card' });
  return { layout, misread: misreadWords(layout.text, reading.lines), checked: reading.checked === true, read: reading.lines.map((l) => l.text) };
}

interface Read {
  misread: Misread[];
  read: string[];
  checked: boolean;
}
const rows: { text: string; words: number; first: Read; second: Read | null }[] = [];
for (const text of MESSAGES) {
  const words = text.split(/\s+/).length;
  const first = await readBack(text, []);
  const second = first.misread.length ? await readBack(text, inkOf(first.layout, glyphs, first.misread.map((m) => m.index))) : null;
  rows.push({ text, words, first: { misread: first.misread, read: first.read, checked: first.checked }, second: second && { misread: second.misread, read: second.read, checked: second.checked } });
  console.log(`${words - first.misread.length}/${words}`, second ? `then ${words - second.misread.length}/${words}` : '', text.split('\n')[0], first.misread.map((m) => `${m.text}→${m.read}`).join(' '), second ? `| ${second.misread.map((m) => `${m.text}→${m.read}`).join(' ') || 'all read'}` : '');
}
await browser.close();
const words = rows.reduce((t, r) => t + r.words, 0);
const total = (k: 'first' | 'last') => words - rows.reduce((t, r) => t + (k === 'first' ? r.first : (r.second ?? r.first)).misread.length, 0);
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const reads = rows.flatMap((r) => [r.first, r.second].filter((x): x is Read => x !== null));
const summary = { reading: source, readsWithBothReaders: reads.filter((r) => r.checked).length, reads: reads.length, medianSeconds: Object.fromEntries(Object.entries(took).map(([m, v]) => [m, median(v)])), cards: rows.length, words, readFirst: total('first'), readAfterOneRewrite: total('last'), cardsPerfectFirst: rows.filter((r) => !r.first.misread.length).length, cardsPerfectAfterOneRewrite: rows.filter((r) => !(r.second ?? r.first).misread.length).length };
console.log(summary);
mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
writeFileSync(new URL(`./results/read-back-${new Date().toISOString().slice(0, 10)}-${source}.json`, import.meta.url), `${JSON.stringify({ letter: LETTER.id, letters: found.letters.length, summary, rows }, null, 1)}\n`);
