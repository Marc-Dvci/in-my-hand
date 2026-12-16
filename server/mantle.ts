import type { Reader } from './app';
import { LETTER_PROMPT, markDoubts, NOTE_PROMPT, parseReading, ReadingError, type Reading, type ReadMode } from './reading';

export interface ChatReaderOptions {
  /** Full Chat Completions URL. */
  url: string;
  model: string;
  /** Returns the bearer token for the endpoint. */
  token: () => Promise<string>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Bedrock's OpenAI-compatible endpoint (bedrock-mantle) in a region. */
export const mantleUrl = (region: string) => `https://bedrock-mantle.${region}.api.aws/v1/chat/completions`;

/**
 * Reads handwriting with a vision model behind a Chat Completions endpoint: one image and one
 * instruction in, one JSON reading out. The app uses Amazon Bedrock's endpoint; the evaluation
 * runs the same code against other endpoints to compare models.
 */
export function chatReader(o: ChatReaderOptions): Reader {
  const doFetch = o.fetch ?? fetch;
  return {
    model: o.model,
    async read({ bytes, mediaType, mode }) {
      let res: Response;
      try {
        const token = await o.token();
        res = await doFetch(o.url, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          signal: AbortSignal.timeout(o.timeoutMs ?? 60_000),
          body: JSON.stringify({
            model: o.model,
            temperature: 0,
            // A letter page can hold thirty lines: room for all of them.
            max_tokens: mode === 'letter' ? 6000 : 2000,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'image_url', image_url: { url: `data:${mediaType};base64,${Buffer.from(bytes).toString('base64')}` } },
                  { type: 'text', text: mode === 'letter' ? LETTER_PROMPT : NOTE_PROMPT },
                ],
              },
            ],
          }),
        });
      } catch (e) {
        console.error('reader request', (e as Error).name, (e as Error).message);
        throw new ReadingError('READING_UNAVAILABLE', 'The model call failed');
      }
      if (!res.ok) {
        console.error('reader status', res.status, (await res.text().catch(() => '')).slice(0, 300));
        throw new ReadingError('READING_UNAVAILABLE', `The model endpoint answered ${res.status}`);
      }
      const body = (await res.json().catch(() => null)) as { choices?: { message?: { content?: unknown } }[] } | null;
      const content = body?.choices?.[0]?.message?.content;
      if (typeof content !== 'string') throw new ReadingError('READING_FAILED', 'The reply had no text');
      return parseReading(content);
    },
  };
}

/**
 * How long the second reader may take once the first has answered, by what is read. A card read back before approval
 * waits longest: it is the last check, and a word counts as read when either reader saw it.
 */
export const GRACE_MS: Record<ReadMode, number> = { note: 6000, letter: 6000, card: 25_000 };

/**
 * Two readers on the same image, in parallel. The first one's reading is returned, with the
 * words the second read differently marked as doubtful. The second gets `graceMs` after the
 * first answers; if it is slower, or fails, the first reading goes back unmarked, with `checked: false` so the
 * writer is told to check every line. If the first fails, the second's reading is used, so one model being down
 * does not stop the writer.
 */
export function pairedReader(first: Reader, second: Reader, graceMs: number | Record<ReadMode, number> = GRACE_MS): Reader {
  return {
    model: `${first.model} + ${second.model}`,
    async read(input) {
      const other = second.read(input).then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      let main: Reading;
      try {
        main = await first.read(input);
      } catch (error) {
        const b = await other;
        if (b.ok) return { ...b.value, checked: false };
        throw error;
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), typeof graceMs === 'number' ? graceMs : graceMs[input.mode]);
      });
      const b = await Promise.race([other, late]);
      clearTimeout(timer);
      return b && b.ok ? { ...markDoubts(main, b.value), checked: true } : { ...main, checked: false };
    },
  };
}
