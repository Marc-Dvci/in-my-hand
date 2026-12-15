import { useCallback, useEffect, useRef, useState } from 'react';
import { explain } from './backend';

/** Runs an async load when its inputs change; keeps the last result while reloading. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const run = useRef(0);

  const reload = useCallback(async () => {
    const id = ++run.current;
    setLoading(true);
    try {
      const v = await fn();
      if (id === run.current) {
        setData(v);
        setError('');
      }
    } catch (e) {
      if (id === run.current) {
        setData(null);
        setError(explain(e));
      }
    } finally {
      if (id === run.current) setLoading(false);
    }
    // Callers supply a fixed-length dependency tuple, as with useEffect.
    // oxlint-disable-next-line react/use-memo, react/exhaustive-deps
  }, deps);

  useEffect(() => {
    void reload();
    return () => { run.current += 1; };
  }, [reload]);

  return { data, error, loading, reload };
}

export function useClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}
