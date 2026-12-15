import { createContext, useContext } from 'react';
import type { Backend } from './backend';

export interface Identity {
  key: string;
  userId: string;
  email: string;
  name: string;
  /** A person in a demo family, created in this browser. */
  demo?: boolean;
}

export interface SessionState {
  ready: boolean;
  identities: Identity[];
  active: Identity | null;
  db: Backend;
  setActive: (key: string) => void;
  add: (id: Identity) => void;
  signOut: (key?: string) => Promise<void>;
  signOutAll: () => Promise<void>;
}

export const Ctx = createContext<SessionState | null>(null);

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

/** A random string for demo emails and passwords. */
export function randomToken(n = 12): string {
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
}
