import { useState, useCallback, useEffect, useMemo, type ReactNode } from 'react';
import { backend, explain } from './backend';
import { Ctx, type Identity, type SessionState } from './session';

const STORE = 'imh:identities';
const ACTIVE = 'imh:active';

function readStore(): Identity[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [sessionError, setSessionError] = useState('');
  const [attempt, retry] = useState(0);
  const [ready, setReady] = useState(false);
  const [identities, setIdentities] = useState<Identity[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const stored = readStore();
      const live: Identity[] = [];
      for (const id of stored) {
        const { data, error } = await backend(id.key).auth.getSession();
        if (error && /network|fetch|connection/i.test(error.message)) throw error;
        if (data.session?.user?.id === id.userId) live.push(id);
      }
      if (!alive) return;
      localStorage.setItem(STORE, JSON.stringify(live));
      const want = localStorage.getItem(ACTIVE);
      setIdentities(live);
      setActiveKey(live.find((i) => i.key === want)?.key ?? live[0]?.key ?? null);
      setReady(true);
    })().catch((e) => {
      if (alive) setSessionError(explain(e) || 'Unable to restore the previous sign-in.');
    });
    return () => {
      alive = false;
    };
  }, [attempt]);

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
  return <Ctx.Provider value={value}>
    {sessionError && <div className="shell" role="alert">{sessionError}{' '}
      <button className="btn quiet" onClick={() => {setSessionError('');retry((v) => v+1);}}>Retry sign-in</button>
    </div>}
    {children}
  </Ctx.Provider>;
}
