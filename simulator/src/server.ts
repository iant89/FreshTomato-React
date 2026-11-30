/**
 * FreshTomato simulator — HTTP server + CLI.
 *
 * Speaks the router's real wire protocol so the FreshTomato-React UI can
 * connect to it exactly like a physical router (Basic auth, `_http_id`
 * anti-CSRF token, /shell.cgi, /tomato.cgi, /status-data.jsx).
 *
 * A second control API (`/__sim__/api/…`) serves the React configuration UI.
 *
 * Usage:
 *   npx tsx simulator/src/server.ts --port 8123 --user root --password admin
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SimState } from './state';
import { runShell } from './shell';
import { statusDataJs } from './format';
import { CaptureRecorder, recorderBrief, recordingQuality, recordingToSimConfig } from './capture';
import { defaultConfig, PRESETS } from '../shared/defaults';
import type { CaptureRecording, SimConfig } from '../shared/types';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(HERE, '../public');

export interface SimServerOptions {
  port?: number;
  host?: string;
  username?: string;
  password?: string;
  config?: SimConfig;
  configPath?: string;
  quiet?: boolean;
}

export interface SimServerHandle {
  server: Server;
  state: SimState;
  port: number;
  close: () => Promise<void>;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function cors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function send(res: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, { 'Content-Type': type });
  res.end(body);
}

function sendJson(res: ServerResponse, status: number, obj: unknown): void {
  send(res, status, JSON.stringify(obj, null, 2), 'application/json; charset=utf-8');
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf-8');
}

/** Escape shell.cgi output the way FreshTomato's httpd wraps it. */
function wrapCmdresult(output: string): string {
  const escaped = output
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\x0a')
    .replace(/\r/g, '\\x0d');
  return `cmdresult = '${escaped}';`;
}

export async function startSimServer(opts: SimServerOptions = {}): Promise<SimServerHandle> {
  const username = opts.username ?? 'root';
  const password = opts.password ?? 'admin';
  const state = new SimState(opts.config ?? defaultConfig());
  const recorder = new CaptureRecorder();
  const quiet = opts.quiet ?? false;
  const log = (...args: unknown[]) => {
    if (!quiet) console.log(...args);
  };

  if (opts.configPath && existsSync(opts.configPath)) {
    try {
      const loaded = JSON.parse(await readFile(opts.configPath, 'utf-8')) as SimConfig;
      state.applyConfig(loaded);
      log(`Loaded config from ${opts.configPath}`);
    } catch (err) {
      log(`! Could not load ${opts.configPath}: ${(err as Error).message}`);
    }
  }

  const expectedAuth = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;

  const server = createServer(async (req, res) => {
    cors(res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const url = new URL(req.url ?? '/', 'http://sim');
    const p = url.pathname;
    try {
      // ---------------------------------------------------------- control API
      if (p.startsWith('/__sim__/api/')) {
        await handleSimApi(state, recorder, p, req, res, opts, log);
        return;
      }

      // ------------------------------------------------------ router surface
      const isRouterEndpoint =
        p === '/admin-access.asp' || p === '/shell.cgi' || p === '/tomato.cgi' || p === '/status-data.jsx';
      if (isRouterEndpoint) {
        if (req.headers.authorization !== expectedAuth) {
          res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="FreshTomato"', 'Content-Type': 'text/html' });
          res.end('<html><body><h1>401 Unauthorized</h1></body></html>');
          return;
        }
        if (state.isDown) {
          send(res, 503, 'Router is rebooting');
          return;
        }
        const latency = state.config.quirks.latencyMs;
        if (latency > 0) await new Promise((r) => setTimeout(r, latency));

        if (p === '/admin-access.asp') {
          send(
            res,
            200,
            `<!DOCTYPE html><html><head><title>Advanced | Access</title></head><body>
<form action="/admin-access.asp?_http_id=${state.httpId}" method="post">
<input type="hidden" name="_http_id" value="${state.httpId}">
</form></body></html>`,
            'text/html; charset=utf-8'
          );
          return;
        }

        const needId = state.config.quirks.requireHttpId;
        const body = req.method === 'POST' ? await readBody(req) : '';
        const params = new URLSearchParams(body);
        const id = p === '/status-data.jsx' ? url.searchParams.get('_http_id') : params.get('_http_id');
        if (needId && id !== state.httpId) {
          send(res, 403, 'Invalid _http_id');
          return;
        }

        if (p === '/status-data.jsx') {
          send(res, 200, statusDataJs(state), 'text/plain; charset=utf-8');
          return;
        }
        if (p === '/shell.cgi') {
          const command = params.get('command') ?? '';
          const result = await runShell(state, command);
          log(`[shell] ${command.slice(0, 100)}${command.length > 100 ? '…' : ''}`);
          send(res, 200, wrapCmdresult(result.output), 'text/plain; charset=utf-8');
          return;
        }
        if (p === '/tomato.cgi') {
          const service = params.get('_service') ?? '';
          const commit = params.get('_commit') === '1';
          const written: string[] = [];
          for (const [k, v] of params.entries()) {
            if (k.startsWith('_')) continue;
            state.nvramSet(k, v);
            written.push(k);
          }
          log(`[tomato] set ${written.join(', ') || '(none)'}${service ? ` service=${service}` : ''}${commit ? ' commit' : ''}`);
          send(
            res,
            200,
            `<!DOCTYPE html><html><body>Settings saved${commit ? ' and committed' : ''}.<script>window.location='tomato.asp';</script></body></html>`,
            'text/html; charset=utf-8'
          );
          return;
        }
      }

      // -------------------------------------------------------- static UI
      await serveStatic(p, res);
    } catch (err) {
      log('! request error:', (err as Error).stack ?? err);
      if (!res.headersSent) send(res, 500, 'Internal simulator error');
      else res.end();
    }
  });

  const port = opts.port ?? 8123;
  const host = opts.host ?? '0.0.0.0';
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  const actualPort = (server.address() as { port: number }).port;

  return {
    server,
    state,
    port: actualPort,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

async function serveStatic(p: string, res: ServerResponse): Promise<void> {
  let file = p === '/' ? '/index.html' : p;
  // Prevent path traversal
  file = path.normalize(file).replace(/^(\.\.[/\\])+/, '');
  const full = path.join(PUBLIC_DIR, file);
  if (full.startsWith(PUBLIC_DIR) && existsSync(full)) {
    const data = await readFile(full);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] ?? 'application/octet-stream' });
    res.end(data);
    return;
  }
  // SPA fallback
  const index = path.join(PUBLIC_DIR, 'index.html');
  if (existsSync(index)) {
    const data = await readFile(index);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(data);
    return;
  }
  send(
    res,
    404,
    '<html><body><h3>Simulator config UI not built</h3><p>Run <code>npm run sim:build</code> first.</p></body></html>',
    'text/html; charset=utf-8'
  );
}

async function handleSimApi(
  state: SimState,
  recorder: CaptureRecorder,
  p: string,
  req: IncomingMessage,
  res: ServerResponse,
  opts: SimServerOptions,
  log: (...args: unknown[]) => void
): Promise<void> {
  const route = p.slice('/__sim__/api/'.length);
  if (route === 'config' && req.method === 'GET') {
    sendJson(res, 200, state.config);
    return;
  }
  if (route === 'config' && req.method === 'PUT') {
    try {
      const next = JSON.parse(await readBody(req)) as SimConfig;
      if (next.version !== 1 || !next.system || !next.radios) throw new Error('not a SimConfig');
      state.applyConfig(next);
      if (opts.configPath) {
        await writeFile(opts.configPath, JSON.stringify(next, null, 2));
        log(`Config saved to ${opts.configPath}`);
      }
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: (err as Error).message });
    }
    return;
  }
  if (route === 'state' && req.method === 'GET') {
    sendJson(res, 200, state.liveValues());
    return;
  }
  if (route === 'presets' && req.method === 'GET') {
    sendJson(res, 200, PRESETS.map((p2) => ({ id: p2.id, label: p2.label })));
    return;
  }
  if (route === 'preset' && req.method === 'POST') {
    const body = JSON.parse(await readBody(req)) as { id: string };
    const preset = PRESETS.find((p2) => p2.id === body.id);
    if (!preset) {
      sendJson(res, 404, { ok: false, error: 'unknown preset' });
      return;
    }
    state.applyConfig(preset.make());
    sendJson(res, 200, { ok: true });
    return;
  }
  if (route === 'reboot' && req.method === 'POST') {
    state.reboot();
    log('[sim] reboot requested');
    sendJson(res, 200, { ok: true });
    return;
  }
  if (route === 'reset' && req.method === 'POST') {
    state.applyConfig(defaultConfig());
    state.blockedMacs.clear();
    sendJson(res, 200, { ok: true });
    return;
  }
  if (route === 'info' && req.method === 'GET') {
    sendJson(res, 200, {
      username: opts.username ?? 'root',
      password: opts.password ?? 'admin',
      httpId: state.httpId,
      downUntil: state.downUntil,
    });
    return;
  }

  // -------------------------------------------------------- capture control
  if (route === 'capture/start' && req.method === 'POST') {
    try {
      const args = JSON.parse(await readBody(req)) as {
        baseUrl: string;
        username: string;
        password: string;
        intervalSec: number;
        scanEverySec: number;
      };
      if (!args.baseUrl || !args.password) throw new Error('baseUrl and password are required');
      await recorder.start({
        baseUrl: args.baseUrl,
        username: args.username || 'root',
        password: args.password,
        intervalSec: Number(args.intervalSec) || 5,
        scanEverySec: Number(args.scanEverySec) || 60,
      });
      log(`[capture] started → ${args.baseUrl}`);
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: (err as Error).message });
    }
    return;
  }
  if (route === 'capture/stop' && req.method === 'POST') {
    recorder.stop();
    log('[capture] stopped');
    sendJson(res, 200, { ok: true });
    return;
  }
  if (route === 'capture/status' && req.method === 'GET') {
    sendJson(res, 200, recorderBrief(recorder));
    return;
  }
  if (route === 'capture/export' && req.method === 'GET') {
    const recording = recorder.recording;
    if (!recording) {
      sendJson(res, 404, { ok: false, error: 'no capture recorded' });
      return;
    }
    res.writeHead(200, {
      'content-type': 'application/json',
      'content-disposition': `attachment; filename="freshtomato-capture-${new Date(recording.startedAt).toISOString().slice(0, 19).replace(/[:.]/g, '')}.json"`,
    });
    res.end(JSON.stringify({ ...recording, endedAt: recording.endedAt ?? Date.now() }));
    return;
  }
  if (route === 'capture/import' && req.method === 'POST') {
    try {
      const parsed = JSON.parse(await readBody(req)) as { recording: CaptureRecording; mode?: 'sequence' | 'fit' };
      const recording = parsed.recording ?? (parsed as unknown as CaptureRecording);
      if (recording.version !== 1 || !recording.static || !Array.isArray(recording.samples)) {
        throw new Error('not a capture recording (version 1 expected)');
      }
      const problems = recordingQuality(recording);
      const mode = parsed.mode === 'fit' ? 'fit' : 'sequence';
      state.applyConfig(recordingToSimConfig(recording, mode));
      log(`[capture] imported ${recording.samples.length} samples (mode ${mode})`);
      sendJson(res, 200, { ok: true, problems, samples: recording.samples.length });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: (err as Error).message });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: 'unknown control endpoint' });
}

// --------------------------------------------------------------------- CLI

function parseArgs(argv: string[]): SimServerOptions & { help?: boolean; saveConfig?: string } {
  const o: SimServerOptions & { help?: boolean; saveConfig?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    switch (a) {
      case '--port':
      case '-p':
        o.port = Number(next());
        break;
      case '--host':
        o.host = next();
        break;
      case '--user':
      case '-u':
        o.username = next();
        break;
      case '--password':
      case '-w':
        o.password = next();
        break;
      case '--config':
      case '-c':
        o.configPath = next();
        break;
      case '--save-config':
        o.saveConfig = next();
        break;
      case '--quiet':
      case '-q':
        o.quiet = true;
        break;
      case '--help':
      case '-h':
        o.help = true;
        break;
    }
  }
  return o;
}

const HELP = `FreshTomato Simulator — run a virtual router for the FreshTomato-React UI.

Usage: npx tsx simulator/src/server.ts [options]

Options:
  -p, --port <n>        Listen port (default 8123)
      --host <addr>     Listen address (default 0.0.0.0)
  -u, --user <name>     Router admin username (default root)
  -w, --password <pw>   Router admin password (default admin)
  -c, --config <file>   Load a saved SimConfig JSON at startup (also auto-saved on UI changes)
      --save-config <f> Write the current config to a file at startup
  -q, --quiet           Suppress request logging
  -h, --help            Show this help

Connect the UI:
  1) Direct (recommended): in Router Connection enter the router IP address
     localhost:8123  (or <this-host>:8123), user root, your password
  2) Via the Vite proxy: ROUTER_URL=http://localhost:8123 npm run dev
     and leave the Router IP Address field empty (= /api/router)

Config UI is served at http://localhost:8123/ (build it with npm run sim:build).
`;

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP);
    return;
  }
  const handle = await startSimServer(args);
  if (args.saveConfig) {
    await writeFile(args.saveConfig, JSON.stringify(handle.state.config, null, 2));
  }
  const base = `http://localhost:${handle.port}`;
  console.log(`\n  FreshTomato Simulator running`);
  console.log(`  ──────────────────────────────────────────────`);
  console.log(`  Router endpoint : ${base}          (user: ${args.username ?? 'root'}, pass: ${args.password ?? 'admin'})`);
  console.log(`  Config UI       : ${base}/`);
  console.log(`  Control API     : ${base}/__sim__/api/config`);
  console.log(`\n  In the FreshTomato-React UI, enter this Router IP Address:`);
  console.log(`    localhost:${handle.port}`);
  console.log(`  (or point the dev proxy here: ROUTER_URL=${base} npm run dev,\n   then leave the address empty)\n`);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]).endsWith(path.join('simulator', 'src', 'server.ts'));
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
