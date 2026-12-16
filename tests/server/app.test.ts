import { describe, expect, it } from 'vitest';
import { createApp, type AppDeps, type Reader, type UserLedger } from '../../server/app';
import { decodeImage, parseReading, ReadingError } from '../../server/reading';

const PNG = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a0000', 'hex').toString('base64')}`;

function ledger(opts: { ok?: boolean; status?: number; mine?: number; service?: number } = {}): UserLedger & { kinds: string[] } {
  const kinds: string[] = [];
  return {
    kinds,
    async record(kind) {
      kinds.push(kind);
      return opts.ok === false ? { ok: false, status: opts.status ?? 401 } : { ok: true };
    },
    async mine() {
      return opts.mine ?? 1;
    },
    async service() {
      return opts.service ?? 1;
    },
  };
}

const reader = (reply: () => Promise<unknown>): Reader => ({
  model: 'test-model',
  read: async () => (await reply()) as never,
});

function app(over: Partial<AppDeps> = {}, l = ledger()) {
  const tokens: string[] = [];
  const a = createApp({
    ledgerFor: (jwt) => {
      tokens.push(jwt);
      return l;
    },
    reader: reader(async () => ({ lines: [{ text: 'Bonjour Emma', words: [{ text: 'Bonjour', crossed: false, underlined: false }, { text: 'Emma', crossed: false, underlined: false }], confidence: 0.9 }] })),
    limits: { perUser: 40, service: 600, maxImageBytes: 1000 },
    ...over,
  });
  return { a, tokens, l };
}

const post = (a: ReturnType<typeof createApp>, body: unknown, token: string | null = 'jwt-1') =>
  a.request('/api/read', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('POST /api/read', () => {
  it('reads an image for a signed-in user and records the call under their own session', async () => {
    const { a, tokens, l } = app();
    const r = await post(a, { image: PNG, mode: 'note' });
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.lines[0].text).toBe('Bonjour Emma');
    expect(body.model).toBe('test-model');
    expect(tokens).toEqual(['jwt-1']);
    expect(l.kinds).toEqual(['read_note']);
  });

  it('records old-letter reading as its own kind, and a card read back as a note', async () => {
    const modes: string[] = [];
    const { a, l } = app({ reader: { model: 'm', read: async ({ mode }) => (modes.push(mode), { lines: [] }) } });
    await post(a, { image: PNG, mode: 'letter' });
    await post(a, { image: PNG, mode: 'card' });
    await post(a, { image: PNG, mode: 'anything' });
    expect(l.kinds).toEqual(['read_letter', 'read_note', 'read_note']);
    expect(modes).toEqual(['letter', 'card', 'note']);
  });

  it('refuses a request without a session token before touching anything', async () => {
    const { a, tokens } = app();
    const r = await post(a, { image: PNG }, null);
    expect(r.status).toBe(401);
    expect((await r.json()).code).toBe('SIGN_IN_REQUIRED');
    expect(tokens).toEqual([]);
  });

  it('refuses a token the database does not accept', async () => {
    const { a } = app({}, ledger({ ok: false }));
    const r = await post(a, { image: PNG });
    expect(r.status).toBe(401);
  });

  it('pauses reading when the database refuses a call past the daily cap', async () => {
    const { a } = app({}, ledger({ ok: false, status: 400 }));
    const r = await post(a, { image: PNG });
    expect(r.status).toBe(429);
    expect((await r.json()).code).toBe('DAILY_LIMIT');
  });

  it('refuses a body that is not JSON, and images that are not PNG, JPEG or WebP', async () => {
    const { a } = app();
    expect((await post(a, 'not json')).status).toBe(400);
    expect((await post(a, { image: 'data:image/gif;base64,R0lGOD' })).status).toBe(400);
    expect((await post(a, { image: 42 })).status).toBe(400);
  });

  it('refuses an image over the size limit', async () => {
    const { a } = app();
    const big = `data:image/png;base64,${Buffer.alloc(2000, 1).toString('base64')}`;
    expect((await post(a, { image: big })).status).toBe(400);
  });

  it('stops at the per-user and whole-service daily allowances', async () => {
    expect((await post(app({}, ledger({ mine: 41 })).a, { image: PNG })).status).toBe(429);
    expect((await post(app({}, ledger({ service: 601 })).a, { image: PNG })).status).toBe(429);
    expect((await post(app({}, ledger({ mine: 40, service: 600 })).a, { image: PNG })).status).toBe(200);
  });

  it('says reading is unavailable when no model is configured', async () => {
    const { a } = app({ reader: null });
    const r = await post(a, { image: PNG });
    expect(r.status).toBe(503);
    expect((await r.json()).code).toBe('READING_UNAVAILABLE');
  });

  it('turns a model failure into a plain 503 and a bad reply into a 502', async () => {
    const down = app({ reader: reader(() => Promise.reject(new ReadingError('READING_UNAVAILABLE', 'x'))) });
    expect((await post(down.a, { image: PNG })).status).toBe(503);
    const crash = app({ reader: reader(() => Promise.reject(new Error('boom'))) });
    expect((await post(crash.a, { image: PNG })).status).toBe(503);
    const garbled = app({ reader: reader(() => Promise.reject(new ReadingError('READING_FAILED', 'x'))) });
    const r = await post(garbled.a, { image: PNG });
    expect(r.status).toBe(502);
    expect((await r.json()).message).toMatch(/type the lines/);
  });
});

describe('GET /api/health and unknown routes', () => {
  it('reports whether reading is configured', async () => {
    expect(await (await app().a.request('/api/health')).json()).toEqual({ ok: true, reading: 'test-model' });
    expect(await (await app({ reader: null }).a.request('/api/health')).json()).toEqual({ ok: true, reading: null });
    expect((await app().a.request('/api/nope')).status).toBe(404);
  });
});

describe('parseReading', () => {
  it('takes the JSON object out of a reply with prose around it', () => {
    const r = parseReading('Here it is:\n{"lines":[{"text":"a b","words":[{"text":"a"},{"text":"b","crossed":true}],"confidence":0.7}]}\nDone.');
    expect(r.lines[0].words[1]).toEqual({ text: 'b', crossed: true, underlined: false, doubt: false });
  });

  it('rebuilds each line from its words, and splits a line given only as text', () => {
    const r = parseReading('{"lines":[{"text":"wrong","words":[{"text":"Chère"},{"text":"Léa"}]},{"text":"Bonne année","words":[]},{"text":"","words":[]}]}');
    expect(r.lines.map((l) => l.text)).toEqual(['Chère Léa', 'Bonne année']);
  });

  it('keeps a box for old-letter lines', () => {
    const r = parseReading('{"lines":[{"text":"x","words":[{"text":"x"}],"box":[0.1,0.2,0.8,0.3]}]}');
    expect(r.lines[0].box).toEqual([0.1, 0.2, 0.8, 0.3]);
  });

  it('rejects replies with no JSON, broken JSON, or the wrong shape', () => {
    expect(() => parseReading('I cannot read this.')).toThrow(ReadingError);
    expect(() => parseReading('{"lines": [}')).toThrow(/valid JSON/);
    expect(() => parseReading('{"lines":"nope"}')).toThrow(/schema/);
    expect(() => parseReading('{"lines":[{"words":[{"text":"x"}],"confidence":3}]}')).toThrow(/schema/);
  });
});

describe('decodeImage', () => {
  it('accepts the three image types within the limit', () => {
    expect(decodeImage(PNG, 100)?.mediaType).toBe('image/png');
    expect(decodeImage(PNG.replace('png', 'jpeg'), 100)?.mediaType).toBe('image/jpeg');
    expect(decodeImage(PNG.replace('png', 'webp'), 100)?.mediaType).toBe('image/webp');
  });

  it('rejects other types, empty data and oversized images', () => {
    expect(decodeImage('data:image/svg+xml;base64,PHN2Zz4=', 100)).toBeNull();
    expect(decodeImage('data:image/png;base64,', 100)).toBeNull();
    expect(decodeImage(PNG, 3)).toBeNull();
    expect(decodeImage(undefined, 100)).toBeNull();
  });
});

it('does not send an image if the usage counter cannot answer', async () => {
  let calls = 0;
  const { a, l } = app({ reader: reader(async () => { calls++; return { lines: [] }; }) });
  l.service = async () => { throw new Error('offline'); };
  expect((await post(a,{image:PNG})).status).toBe(503);
  expect(calls).toBe(0);
});
