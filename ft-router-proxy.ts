import type { IncomingMessage, ServerResponse } from 'node:http';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { Connect, Plugin } from 'vite';
import { parseProxiedRouterUrl, ROUTER_PROXY_PREFIX } from './src/lib/router-url';

/**
 * Development proxy for the address typed into Router Connection.
 *
 * A FreshTomato router sends no CORS headers, so a page served from the Vite dev
 * server cannot call it directly. The UI therefore requests
 * `/ft-router/http://192.168.1.1/shell.cgi` and this middleware forwards the
 * request to that router over plain HTTP(S).
 *
 * A dynamic target cannot be expressed in Vite's `server.proxy` config (the
 * connect-http-proxy build Vite ships resolves `target` before any hook runs),
 * hence the small explicit middleware.
 */
export function ftRouterProxy(): Plugin {
  return {
    name: 'freshtomato-router-proxy',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(handleRouterProxy);
    },
  };
}

const TIMEOUT_MS = 20_000;

function handleRouterProxy(req: IncomingMessage, res: ServerResponse, next: Connect.NextFunction): void {
  const rawUrl = req.url ?? '/';
  const queryIndex = rawUrl.indexOf('?');
  const pathname = queryIndex >= 0 ? rawUrl.slice(0, queryIndex) : rawUrl;
  const query = queryIndex >= 0 ? rawUrl.slice(queryIndex) : '';
  const target = parseProxiedRouterUrl(pathname);
  if (!target) {
    next();
    return;
  }

  let url: URL;
  try {
    url = new URL(`${target.protocol}//${target.host}`);
  } catch {
    fail(res, 400, `Not a valid router address: ${target.host}`);
    return;
  }

  const upstream = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
    {
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port || undefined,
      method: req.method,
      path: `${target.basePath || '/'}${query}`,
      headers: { ...req.headers, host: url.host },
      // Routers commonly use self-signed certificates; the browser still guards the UI itself.
      rejectUnauthorized: false,
      timeout: TIMEOUT_MS,
    },
    (upstreamRes) => {
      const headers = { ...upstreamRes.headers };
      // Keep redirects pointing back through the proxy so the browser stays same-origin.
      const location = headers.location;
      if (location) headers.location = rewriteLocation(location, url);
      res.writeHead(upstreamRes.statusCode ?? 502, headers);
      upstreamRes.pipe(res);
    }
  );

  upstream.on('timeout', () => upstream.destroy(new Error(`No response within ${TIMEOUT_MS / 1000}s`)));
  upstream.on('error', (err: NodeJS.ErrnoException) => {
    if (res.headersSent) {
      res.end();
      return;
    }
    const where = url.host;
    const reason =
      err.code === 'ECONNREFUSED'
        ? `Nothing is listening on ${url.protocol}//${where} — check the port (the FreshTomato web interface is usually on port 80).`
        : err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN'
          ? `The host name ${where} could not be resolved.`
          : err.code === 'EHOSTUNREACH' || err.code === 'ENETUNREACH'
            ? `${where} is not reachable from this computer.`
            : `Could not reach ${url.protocol}//${where}: ${err.message}`;
    fail(res, 502, reason);
  });

  req.pipe(upstream);
}

function rewriteLocation(location: string, base: URL): string {
  const absolute = new URL(location, base);
  if (absolute.origin !== base.origin) return location;
  return `${ROUTER_PROXY_PREFIX}/${base.protocol}//${base.host}${absolute.pathname}${absolute.search}`;
}

function fail(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(message);
}
