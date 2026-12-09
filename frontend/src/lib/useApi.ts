import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

/** Fetch an API path. `path = null` skips the request. Returns { data, error, loading, reload, setData }. */
export function useApi<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(!!path);
  const seq = useRef(0);

  const load = useCallback(async (quiet = false) => {
    if (!path) { setLoading(false); return; }
    const id = ++seq.current;
    if (!quiet) setLoading(true);
    try {
      const r = await api<T>(path);
      if (id === seq.current) { setData(r); setError(null); }
    } catch (e) {
      if (id === seq.current) setError(e instanceof Error ? e.message : 'Request failed');
    } finally {
      if (id === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);

  useEffect(() => { load(); }, [load]);

  return { data, error, loading, reload: () => load(true), setData };
}
