import { createClient } from '@aws-amplifygen3/backend-client-js';

export type Backend = ReturnType<typeof createClient<any>>;

const url = import.meta.env.AMPLIFY_BACKEND_URL as string;
const key = import.meta.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY as string;

const clients = new Map<string, Backend>();

/**
 * One client per stored session. The demo family keeps several people signed in at once in
 * one browser, each under their own storage key, so the page can switch between them.
 */
export function backend(storageKey = 'imh'): Backend {
  let c = clients.get(storageKey);
  if (!c) {
    c = createClient(url, key, { auth: { storageKey } });
    clients.set(storageKey, c);
  }
  return c;
}

export const backendConfigured = Boolean(url && key);

/** The signed-in user's JWT for the API routes, or null. */
export async function accessToken(storageKey: string): Promise<string | null> {
  const { data } = await backend(storageKey).auth.getSession();
  return (data.session as { access_token?: string } | null)?.access_token ?? null;
}

/** A plain sentence for a database or auth error. */
export function explain(error: unknown): string {
  if (!error) return '';
  const e = error as { code?: string; message?: string; status?: number };
  const msg = e.message ?? '';
  if (e.status === 0 || /failed to fetch/i.test(msg)) return 'The server cannot be reached. Check the connection and try again.';
  if (/name or initials/i.test(msg)) return "A name or initials blocked by the owner appeared in this draft. Try a family nickname.";
  if (/only the owner/i.test(msg)) return 'Only the owner can do this, from their own session.';
  if (/hand is closed/i.test(msg)) return 'This hand is closed. No new card can be written in it.';
  if (/approved card cannot change/i.test(msg)) return 'An approved card cannot change.';
  if (/seal date/i.test(msg)) return 'The opening date must be in the future.';
  if (/no ink/i.test(msg)) return 'The card has no ink yet. Render it first.';
  if (/invitation/i.test(msg)) return 'This invitation is not valid any more. Ask for a new link.';
  if (e.code === 'INVALID_EMAIL_OR_PASSWORD') return 'That email and password do not match.';
  if (e.code === 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL') return 'An account already uses this email. Sign in instead.';
  if (e.code === 'PASSWORD_TOO_SHORT') return 'Choose a password of at least 10 characters.';
  if (e.code === '42501' || e.status === 403 || e.status === 409) return 'This is not allowed for your account.';
  return msg || 'Something went wrong. Try again.';
}
