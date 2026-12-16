import { accessToken } from './backend';

export interface ReadWord {
  text: string;
  crossed: boolean;
  underlined: boolean;
  /** A second model read this word differently. */
  doubt?: boolean;
  alternative?: string;
}

export interface ReadLine {
  text: string;
  words: ReadWord[];
  gaps?: { before: number; text: string }[];
  confidence: number;
  box?: number[];
}

export type ReadResult =
  | { ok: true; lines: ReadLine[]; model: string; ms: number; checked?: boolean }
  | { ok: false; code: string; message: string };

/** Sends an image of handwriting to the reading route, as the signed-in user. */
export async function readHandwriting(storageKey: string, image: string, mode: 'note' | 'letter' | 'card'): Promise<ReadResult> {
  const token = await accessToken(storageKey);
  if (!token) return { ok: false, code: 'SIGN_IN_REQUIRED', message: 'Sign in to have your writing read.' };
  try {
    const r = await fetch('/api/read', {
      method: 'POST',
      signal: AbortSignal.timeout(45000),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ image, mode }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) {
      return { ok: false, code: body.code ?? `HTTP_${r.status}`, message: body.message ?? 'Reading is not available right now. You can type the lines instead.' };
    }
    return { ok: true, lines: body.lines ?? [], model: body.model, ms: body.ms, checked: body.checked };
  } catch {
    return { ok: false, code: 'NETWORK', message: 'Reading is not available right now. You can type the lines instead.' };
  }
}
