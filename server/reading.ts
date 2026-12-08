import { z } from 'zod';

/** What the reader returns for one written line. */
export const WordSchema = z.object({
  text: z.string().min(1).max(80),
  crossed: z.boolean().default(false),
  underlined: z.boolean().default(false),
});

export const LineSchema = z.object({
  text: z.string().max(400).default(''),
  words: z.array(WordSchema).max(60),
  confidence: z.number().min(0).max(1).default(0.5),
  box: z.array(z.number().min(0).max(1)).length(4).optional(),
});

export const ReadingSchema = z.object({ lines: z.array(LineSchema).max(60) });

export type Reading = z.infer<typeof ReadingSchema>;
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

export const LETTER_PROMPT = `The image is a photograph of an old handwritten letter, card or postcard. Transcribe it line by line, top to bottom, in its own language. Keep the writer's spelling. For each line give its bounding box as fractions of the image size: [left, top, right, bottom], each between 0 and 1.

Reply with JSON only, no prose:
{"lines":[{"text":"the line","words":[{"text":"word","crossed":false,"underlined":false}],"confidence":0.9,"box":[0.1,0.2,0.8,0.25]}]}`;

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
      const words = l.words.length > 0 ? l.words : l.text.split(/\s+/).filter(Boolean).map((t) => ({ text: t, crossed: false, underlined: false }));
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
