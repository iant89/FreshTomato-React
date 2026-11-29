import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { routerService } from '../services/routerService';
import type { RouterState } from '../services/types';

/** Subscribe to a slice of router state. Selectors must return stable references. */
export function useRouterState<T>(selector: (s: RouterState) => T): T {
  return useSyncExternalStore(routerService.subscribe, () => selector(routerService.getState()));
}

/** Connection, pending changes and toasts. */
export function useRouter() {
  const settings = useRouterState((s) => s.settings);
  const status = useRouterState((s) => s.status);
  const error = useRouterState((s) => s.error);
  const pending = useRouterState((s) => s.pending);
  const rebooting = useRouterState((s) => s.rebooting);
  const lastSync = useRouterState((s) => s.lastSync);
  return {
    settings,
    status,
    error,
    pending,
    rebooting,
    lastSync,
    isSimulator: settings.mode === 'simulator',
    service: routerService,
  };
}

/** Wraps an async action with a busy flag for button progress states. */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const run = useCallback(async (...args: A): Promise<R | undefined> => {
    setBusy(true);
    try {
      return await fnRef.current(...args);
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, []);
  return [run, busy] as const;
}

/** Runs `load` once when connected and the slice has not been loaded yet. */
export function useLoadOnConnect(isIdle: boolean, load: () => void) {
  const status = useRouterState((s) => s.status);
  useEffect(() => {
    if (status === 'connected' && isIdle) load();
  }, [status, isIdle, load]);
}
