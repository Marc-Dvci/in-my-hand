import { aligned } from '../src/core/alignment';
import { z } from 'zod';

/** What the reader returns for one written line. */
export const WordSchema = z.object({
  text: z.string().min(1).max(80),
  crossed: z.boolean().default(false),
  underlined: z.boolean().default(false),
  /** Set when a second reader read this word differently: the writer should check it. */
  doubt: z.boolean().default(false),
});

export const LineSchema = z.object({
  text: z.string().max(400).default(''),
  words: z.array(WordSchema).max(60).default([]),
  confidence: z.number().min(0).max(1).default(0.5),
  // Fractions of the image; some readers answer on a 0 to 1000 scale, and a box that fits neither is dropped.
  box: z
    .array(z.number())
    .length(4)
    .optional()
    .catch(undefined)
    .transform((b) => (!b ? undefined : b.every((v) => v >= 0 && v <= 1) ? b : b.every((v) => v >= 0 && v <= 1000) ? b.map((v) => v / 1000) : undefined))
    .optional(),
});

export const ReadingSchema = z.object({
  lines: z.array(LineSchema).max(60),
  /** Set by the paired reader: whether the second reader answered in time, so doubts could be marked. */
  checked: z.boolean().optional(),
});

type ParsedLine = z.infer<typeof LineSchema>;
type ComparedLine = Omit<ParsedLine, 'words'> & {
  words: (ParsedLine['words'][number] & { alternative?: string })[];
  gaps?: { before: number; text: string }[];
};
export type Reading = { lines: ComparedLine[]; checked?: boolean };
export type ReadMode = 'note' | 'letter';

export const NOTE_PROMPT = `You are reading handwriting by a person whose hand is affected by a tremor, by micrographia (small writing that shrinks along the line) or who writes with their other hand after a stroke. The image shows what they wrote on a tablet.

Transcribe exactly what they wrote, in the language they wrote it (often French or English).
- One entry per written line, top to bottom. Keep their line breaks.
- Keep their words and spelling. Do not add, complete, translate or correct anything.
- A word with a line drawn through it is crossed out: keep it, with "crossed": true.
- A word with a line under it has "underlined": true.
- If a word is hard to read, give your best reading and lower that line's confidence.

Reply with JSON only, no prose:
{"lines":[{"text":"the line","words":[{"text":"word","crossed":false,"underlined":false}],"confidence":0.9}]}`;

export const LETTER_PROMPT = `The image is a photograph of an old handwritten letter, card or postcard. Transcribe the handwriting line by line, top to bottom, exactly as written: one entry per written line, in its own language, with the writer's spelling and punctuation. Leave out printed text such as a letterhead. For each line give its bounding box as fractions of the image size: [left, top, right, bottom], each between 0 and 1.

Reply with JSON only, no prose:
{"lines":[{"text":"the line","confidence":0.9,"box":[0.1,0.2,0.8,0.25]}]}`;

/** Pulls the first JSON object out of a model reply and checks it against the schema. */
export function parseReading(reply: string): Reading {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) throw new ReadingError('READING_FAILED', 'The reply held no JSON object');
  let raw: unknown;
  try {
    raw = JSON.parse(reply.slice(start, end + 1));
  } catch {
    throw new ReadingError('READING_FAILED', 'The reply was not valid JSON');
  }
  const parsed = ReadingSchema.safeParse(raw);
  if (!parsed.success) throw new ReadingError('READING_FAILED', 'The reply did not match the reading schema');
  // The words are the source of truth: a line's text is always its words joined by spaces.
  const lines = parsed.data.lines
    .map((l) => {
      const words = l.words.length > 0 ? l.words.map((w) => ({ ...w, doubt: false })) : l.text.split(/\s+/).filter(Boolean).map((t) => ({ text: t, crossed: false, underlined: false, doubt: false }));
      return { ...l, words, text: words.map((w) => w.text).join(' ') };
    })
    .filter((l) => l.words.length > 0);
  return { lines };
}

export class ReadingError extends Error {
  constructor(
    readonly code: 'READING_FAILED' | 'READING_UNAVAILABLE',
    message: string,
  ) {
    super(message);
  }
}

/** A data URL decoded and checked: PNG, JPEG or WebP, at most maxBytes. */
export function decodeImage(dataUrl: unknown, maxBytes: number): { bytes: Uint8Array; mediaType: string } | null {
  if (typeof dataUrl !== 'string') return null;
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  const bytes = Uint8Array.from(Buffer.from(m[2], 'base64'));
  if (bytes.length === 0 || bytes.length > maxBytes) return null;
  return { bytes, mediaType: m[1] };
}

/** A word in a comparable form: composed, lower case, without surrounding punctuation. */
export function wordKey(w: string): string {
  if (!/[\p{L}\p{N}]/u.test(w)) return '';
  return w
    .normalize('NFC')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/^[\s"'«»([]+|[\s"'«».,;:!?)\]–—-]+$/g, '');
}

/** Indexes of `a` that a longest common subsequence with `b` keeps (word by word). */
export function matchedIndexes(a: string[], b: string[]): Set<number> {
  return new Set(aligned(a, b).map(([i]) => i));
}

/** Only compare lexical tokens. Show disagreements on either side without changing the transcription. */
export function markDoubts(primary: Reading, secondary: Reading): Reading {
  const lines: ComparedLine[] = primary.lines.map(({ words, ...line }) => ({
    ...line, words: words.map((w) => ({ ...w, doubt: false })),
  }));
  const main = lines.flatMap((line) => line.words.map((word, index) => ({ line, index, word, key: wordKey(word.text) }))).filter((w) => w.key);
  const other = secondary.lines.flatMap((line) => line.words).filter((w) => wordKey(w.text));
  const pairs = aligned(main.map((w) => w.key), other.map((w) => wordKey(w.text)));
  let i = 0, j = 0;
  for (const [end, stop] of [...pairs, [main.length, other.length]]) {
    while (i < end) {
      const { word } = main[i++];
      word.doubt = true;
      if (j < stop) word.alternative = other[j++].text;
    }
    if (j < stop) {
      if (!lines.length) lines.push({ text: '', words: [], confidence: 0 });
      const line = main[i]?.line ?? lines[lines.length - 1];
      (line.gaps ??= []).push({
        before: main[i]?.index ?? line.words.length,
        text: other.slice(j, stop).map((w) => w.text).join(' '),
      });
    }
    i = end + 1;
    j = stop + 1;
  }
  return { lines };
}
