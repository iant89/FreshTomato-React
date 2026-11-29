import { useSyncExternalStore } from 'react';

/** Tiny hash router — keeps the app deployable as static files (e.g. on the router's /www). */
export const ROUTES = {
  dashboard: '/',
  internet: '/internet',
  network: '/network',
  wifi: '/wifi',
  wirelessClient: '/wifi/wireless-client',
  analyzer: '/wifi/analyzer',
  clients: '/clients',
  access: '/access',
  system: '/system',
  diagnostics: '/diagnostics',
  shell: '/diagnostics/shell',
} as const;

export type RoutePath = (typeof ROUTES)[keyof typeof ROUTES];

function currentPath(): string {
  const hash = window.location.hash.replace(/^#/, '');
  return hash.split('?')[0] || '/';
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

export function useRoute(): string {
  return useSyncExternalStore(subscribe, currentPath);
}

export function navigate(path: string) {
  if (currentPath() !== path) window.location.hash = path;
  window.scrollTo({ top: 0 });
}

export function href(path: string) {
  return `#${path}`;
}

/** True when `path` is the current route or one of its children. */
export function isActive(current: string, path: string) {
  if (path === '/') return current === '/';
  return current === path || current.startsWith(`${path}/`);
}
