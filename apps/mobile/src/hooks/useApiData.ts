import { useCallback, useEffect, useState, type DependencyList } from 'react';

import { ApiError } from '@/lib/api';

type State<T> = { data: T | null; error: string | null; loading: boolean };

/**
 * Loads data from the API when the screen opens (and when `deps` change).
 * Keeps the last good data while reloading, so pull-to-refresh doesn't blank the screen.
 */
export function useApiData<T>(load: () => Promise<T>, deps: DependencyList) {
  const [state, setState] = useState<State<T>>({ data: null, error: null, loading: true });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let active = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    load()
      .then((data) => {
        if (active) setState({ data, error: null, loading: false });
      })
      .catch((err: unknown) => {
        if (!active) return;
        const message = err instanceof ApiError || err instanceof Error ? err.message : 'Something went wrong.';
        setState((s) => ({ data: s.data, error: message, loading: false }));
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, reload };
}
