import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { backend, type Backend } from './backend';

export interface Identity {
  key: string;
  userId: string;
  email: string;
  name: string;
  /** A person in a demo family, created in this browser. */
  demo?: boolean;
}

interface SessionState {
  ready: boolean;
  identities: Identity[];
  active: Identity | null;
  db: Backend;
  setActive: (key: string) => void;
  add: (id: Identity) => void;
  signOut: (key?: string) => Promise<void>;
  signOutAll: () => Promise<void>;
}

const STORE = 'imh:identities';
const ACTIVE = 'imh:active';

const Ctx = createContext<SessionState | null>(null);

function readStore(): Identity[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [identities, setIdentities] = useState<Identity[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const stored = readStore();
      const live: Identity[] = [];
      for (const id of stored) {
        const { data } = await backend(id.key).auth.getSession();
        if (data.session?.user?.id === id.userId) live.push(id);
      }
      if (!alive) return;
      localStorage.setItem(STORE, JSON.stringify(live));
      const want = localStorage.getItem(ACTIVE);
      setIdentities(live);
      setActiveKey(live.find((i) => i.key === want)?.key ?? live[0]?.key ?? null);
      setReady(true);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const persist = (list: Identity[], key: string | null) => {
    localStorage.setItem(STORE, JSON.stringify(list));
    if (key) localStorage.setItem(ACTIVE, key);
    else localStorage.removeItem(ACTIVE);
    setIdentities(list);
    setActiveKey(key);
  };

  const add = useCallback((id: Identity) => {
    const list = [...readStore().filter((i) => i.key !== id.key), id];
    persist(list, id.key);
  }, []);

  const setActive = useCallback((key: string) => {
    localStorage.setItem(ACTIVE, key);
    setActiveKey(key);
  }, []);

  const signOut = useCallback(
    async (key?: string) => {
      const k = key ?? activeKey;
      if (!k) return;
      await backend(k).auth.signOut();
      const list = readStore().filter((i) => i.key !== k);
      persist(list, list[0]?.key ?? null);
    },
    [activeKey],
  );

  const signOutAll = useCallback(async () => {
    for (const i of readStore()) await backend(i.key).auth.signOut();
    persist([], null);
  }, []);

  const active = identities.find((i) => i.key === activeKey) ?? null;
  const value = useMemo<SessionState>(
    () => ({ ready, identities, active, db: backend(active?.key ?? 'imh'), setActive, add, signOut, signOutAll }),
    [ready, identities, active, setActive, add, signOut, signOutAll],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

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
