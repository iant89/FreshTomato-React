import { useSyncExternalStore } from 'react';

/** App-wide UI flags (which global overlay is open). Kept separate from router state. */
type UiState = { connectionOpen: boolean; pendingOpen: boolean; statusOpen: boolean; navOpen: boolean; advanced: boolean };

const ADVANCED_KEY = 'ft.ui.advanced';

function readAdvanced(): boolean {
  try {
    return window.localStorage.getItem(ADVANCED_KEY) === '1';
  } catch {
    return false;
  }
}

let state: UiState = { connectionOpen: false, pendingOpen: false, statusOpen: false, navOpen: false, advanced: readAdvanced() };
const listeners = new Set<() => void>();

export const ui = {
  get: () => state,
  set(patch: Partial<UiState>) {
    state = { ...state, ...patch };
    if (patch.advanced !== undefined) {
      try {
        window.localStorage.setItem(ADVANCED_KEY, patch.advanced ? '1' : '0');
      } catch {
        /* storage unavailable: the choice lasts for this page view only */
      }
    }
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
