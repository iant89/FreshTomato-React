import { useSyncExternalStore } from 'react';

/** App-wide UI flags (which global overlay is open). Kept separate from router state. */
type UiState = { connectionOpen: boolean; pendingOpen: boolean; statusOpen: boolean; navOpen: boolean };

let state: UiState = { connectionOpen: false, pendingOpen: false, statusOpen: false, navOpen: false };
const listeners = new Set<() => void>();

export const ui = {
  get: () => state,
  set(patch: Partial<UiState>) {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useUi<T>(selector: (s: UiState) => T): T {
  return useSyncExternalStore(ui.subscribe, () => selector(state));
}
