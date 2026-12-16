import { Hono } from 'hono';
import { decodeImage, ReadingError, type Reading, type ReadMode } from './reading';

/** The calls the API makes to the database, always as the signed-in user. */
export interface UserLedger {
  /** Records one reading call for the user. Fails when the token is not a live session. */
  record(kind: 'read_note' | 'read_letter'): Promise<{ ok: true } | { ok: false; status: number }>;
  /** The user's own calls since midnight UTC. */
  mine(): Promise<number>;
  /** The whole service's calls since midnight UTC (a count, no rows). */
  service(): Promise<number>;
}

export interface Reader {
  model: string;
  read(input: { bytes: Uint8Array; mediaType: string; mode: ReadMode }): Promise<Reading>;
}

export interface AppDeps {
  ledgerFor(jwt: string): UserLedger;
  reader: Reader | null;
  limits: { perUser: number; service: number; maxImageBytes: number };
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.get('/api/health', (c) => c.json({ ok: true, reading: deps.reader ? deps.reader.model : null }));

  app.post('/api/read', async (c) => {
    const auth = c.req.header('authorization') ?? '';
    const jwt = /^Bearer (\S+)$/.exec(auth)?.[1];
    if (!jwt) return c.json({ code: 'SIGN_IN_REQUIRED', message: 'Sign in to have your writing read.' }, 401);

    let body: { image?: unknown; mode?: unknown };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ code: 'BAD_REQUEST', message: 'The request body must be JSON.' }, 400);
    }
    const mode: ReadMode = body.mode === 'letter' || body.mode === 'card' ? body.mode : 'note';
    const image = decodeImage(body.image, deps.limits.maxImageBytes);
    if (!image) {
      return c.json({ code: 'BAD_IMAGE', message: 'Send one PNG, JPEG or WebP image as a data URL.' }, 400);
    }

    try {
      const ledger = deps.ledgerFor(jwt);
      const rec = await ledger.record(mode === 'letter' ? 'read_letter' : 'read_note');
      if (!rec.ok && (rec.status === 401 || rec.status === 403)) {
        return c.json({ code: 'SIGN_IN_REQUIRED', message: 'Your session has ended. Sign in again.' }, 401);
      }
      // The database refuses a user's 51st call of the day: the same answer as the allowance below.
      if (!rec.ok && (rec.status === 0 || rec.status >= 500)) throw new Error('Counter unavailable');
      if (!rec.ok) return c.json({ code: 'DAILY_LIMIT', message: 'Reading is paused for today. You can type the lines instead.' }, 429);
      const [mine, service] = await Promise.all([ledger.mine(), ledger.service()]);
      if (!Number.isSafeInteger(mine) || !Number.isSafeInteger(service)) throw new Error('Counter unavailable');
      if (mine > deps.limits.perUser || service > deps.limits.service) {
        return c.json({ code: 'DAILY_LIMIT', message: 'Reading is paused for today. You can type the lines instead.' }, 429);
      }
    } catch {
      return c.json({ code: 'READING_UNAVAILABLE', message: 'Reading is temporarily unavailable. Try again or type the lines.' }, 503);
    }

    if (!deps.reader) {
      return c.json({ code: 'READING_UNAVAILABLE', message: 'Reading is not available right now. You can type the lines instead.' }, 503);
    }
    const started = Date.now();
    try {
      const reading = await deps.reader.read({ ...image, mode });
      return c.json({ ...reading, model: deps.reader.model, ms: Date.now() - started });
    } catch (e) {
      if (e instanceof ReadingError && e.code === 'READING_FAILED') {
        return c.json({ code: e.code, message: 'The writing could not be read this time. You can type the lines instead.' }, 502);
      }
      return c.json({ code: 'READING_UNAVAILABLE', message: 'Reading is not available right now. You can type the lines instead.' }, 503);
    }
  });

  app.notFound((c) => c.json({ code: 'NOT_FOUND' }, 404));
  return app;
}
