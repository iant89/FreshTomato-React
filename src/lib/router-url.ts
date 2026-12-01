/**
 * Router address handling for the Router Connection dialog.
 *
 * The dialog asks for one "Router IP Address". That value may be a bare IP or
 * hostname (`192.168.1.1`), an address with a port (`192.168.1.1:8080`), a full
 * URL (`https://router.lan/admin`) or a path served by the Vite dev proxy
 * (`/api/router`). `resolveRouterUrl()` turns any of those into the base URL
 * `FreshTomatoClient` expects; an empty field keeps the `/api/router` proxy so
 * the UI still works when it is hosted on the router itself.
 */

/** Path served by the Vite dev proxy (see vite.config.ts). Only meaningful under `vite` dev. */
export const DEV_PROXY_PATH = '/api/router';

/**
 * Base used when no address is entered. In the Vite dev server that is the
 * `/api/router` proxy. In a production build the UI is normally served by the
 * router itself (e.g. /ext/ui/), so the empty base makes every request
 * same-origin: `shell.cgi` becomes `/shell.cgi`, with no proxy and no CORS.
 * Outside Vite (plain Node scripts) the dev path is kept.
 */
export const DEFAULT_ROUTER_PATH: string = import.meta.env?.DEV === false ? '' : DEV_PROXY_PATH;

/**
 * Prefix of the dev-server proxy that forwards to `http://<address>` embedded in
 * the path. Browsers block cross-origin requests to a router (it sends no CORS
 * headers), so during development the address typed in the dialog is routed
 * through Vite instead. Must match `server.proxy` in vite.config.ts.
 */
export const ROUTER_PROXY_PREFIX = '/ft-router';

/**
 * Rewrites a typed address to go through the dev proxy when the app is served by
 * Vite's dev server. Anything that is already same-origin (a path, or empty)
 * passes through unchanged, as does a production build talking to a router that
 * does allow cross-origin requests (or is hosted on the router itself).
 */
export function proxyRawRouterUrl(input: string | null | undefined): string {
  // `import.meta.env` only exists under Vite; plain Node (scripts, tests) talks directly.
  if (!import.meta.env?.DEV) return resolveRouterUrl(input);
  const raw = (input ?? '').trim().replace(/\/+$/, '');
  if (!raw || raw.startsWith('/')) return resolveRouterUrl(raw);
  const scheme = /^(https?):\/\//i.exec(raw);
  const schemePrefix = scheme ? `${scheme[1]}:` : 'http:';
  const authority = scheme ? raw.slice(scheme[0].length) : raw;
  return `${ROUTER_PROXY_PREFIX}/${schemePrefix}//${authority}`;
}

/** `/ft-router/http://192.168.1.1` → `{ protocol: 'http:', host: '192.168.1.1', basePath: '' }` */
export function parseProxiedRouterUrl(pathname: string): { protocol: string; host: string; basePath: string } | null {
  if (!pathname.startsWith(`${ROUTER_PROXY_PREFIX}/`)) return null;
  const rest = pathname.slice(ROUTER_PROXY_PREFIX.length + 1);
  const match = /^(https?:)\/\/([^/]+)(\/.*)?$/i.exec(rest);
  if (!match) return null;
  return { protocol: match[1].toLowerCase(), host: match[2], basePath: match[3] ?? '' };
}

const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const NUMERIC_HOST = /^\d+(\.\d+)*$/;
const IPV6 = /^\[[0-9a-f:.]+\]$/i;

/** Normalises what the user typed into a base URL usable by the client. */
export function resolveRouterUrl(input: string | null | undefined): string {
  const raw = (input ?? '').trim().replace(/\/+$/, '');
  if (!raw) return DEFAULT_ROUTER_PATH;
  // A settings value saved while the dev proxy was the default means "same origin" once hosted on the router.
  if (import.meta.env?.DEV === false && raw === DEV_PROXY_PATH) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('/')) return raw;
  return `http://${raw}`;
}

/** Short, human-friendly version of the address (no scheme) for badges and summaries. */
export function displayRouterAddress(input: string | null | undefined): string {
  const base = resolveRouterUrl(input);
  // Same-origin: the page is served by the router, so name the host it came from.
  if (!base) return typeof window !== 'undefined' && window.location?.host ? window.location.host : 'this router';
  return base.replace(/^https?:\/\//i, '');
}

/** Returns a human-readable problem with the entered address, or null when it is usable. */
export function validateRouterAddress(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null; // empty = dev proxy (dev server) or same origin (router-hosted build)
  if (/\s/.test(raw)) return 'Addresses cannot contain spaces.';

  let rest = raw;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(rest);
  if (scheme) {
    if (!/^https?$/i.test(scheme[1])) return 'Only http:// and https:// addresses are supported.';
    rest = rest.slice(scheme[0].length);
  }

  if (rest.startsWith('/')) {
    return /^[\w\-./]+$/.test(rest) ? null : 'Use a plain path, for example /api/router.';
  }

  // Drop any path / query / fragment — only the authority is validated.
  const cut = rest.search(/[/?#]/);
  if (cut >= 0) rest = rest.slice(0, cut);

  let host = rest;
  let port: string | null = null;

  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    if (end < 0) return 'Close the IPv6 address with ].';
    const after = host.slice(end + 1);
    host = host.slice(0, end + 1);
    if (after) {
      if (!after.startsWith(':')) return 'Unexpected characters after the IPv6 address.';
      port = after.slice(1);
    }
  } else {
    const colon = host.lastIndexOf(':');
    if (colon >= 0) {
      port = host.slice(colon + 1);
      host = host.slice(0, colon);
    }
  }

  if (port !== null) {
    const n = Number(port);
    if (!/^\d+$/.test(port) || n < 1 || n > 65535) return 'The port must be a number between 1 and 65535.';
  }

  if (!host) return 'Enter an IP address or hostname.';
  if (host.startsWith('[')) return IPV6.test(host) ? null : 'That IPv6 address looks malformed.';

  const ipv4 = IPV4.exec(host);
  if (ipv4) {
    return ipv4.slice(1).every((octet) => Number(octet) <= 255) ? null : 'Each part of an IPv4 address must be between 0 and 255.';
  }
  if (NUMERIC_HOST.test(host)) return 'That is not a valid IP address.';
  if (HOSTNAME.test(host)) {
    return host.split('.').every((label) => label.length <= 63) ? null : 'Hostname parts must be 63 characters or fewer.';
  }
  return 'Enter an IP address such as 192.168.1.1, or a hostname.';
}
