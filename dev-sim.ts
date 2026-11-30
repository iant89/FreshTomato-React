/**
 * Development launcher: start the FreshTomato simulator, then the UI, wired together.
 *
 *   npm run dev:sim                  # simulator on 127.0.0.1:8123 + UI on localhost:5173
 *   npm run dev:sim -- --sim-port 9000
 *
 * The simulator is started as a child process (so the config console stays
 * available on the same port) and the UI is started once the simulator answers.
 * The UI is given the simulator's address through `VITE_ROUTER_*`, which
 * App.tsx uses to pre-fill Router Connection and connect automatically on first
 * visit — no typing, no manual connect.
 *
 * Ctrl+C stops both processes. Passing UI flags through is supported; anything
 * this launcher does not know is forwarded to Vite.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createConnection } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
/** The simulator hosts on localhost by default; `--sim-host` opens it to the LAN. */
const DEFAULT_SIM_HOST = '127.0.0.1';
const DEFAULT_SIM_PORT = 8123;
const DEFAULT_UI_PORT = 5173;
const SIM_POLL_MS = 250;
const SIM_TIMEOUT_MS = 30_000;

interface Options {
  simHost: string;
  simPort: number;
  uiPort: number;
  user: string;
  password: string;
  quiet: boolean;
  passthrough: string[];
}

function parseArgs(argv: string[]): Options {
  const o: Options = {
    simHost: DEFAULT_SIM_HOST,
    simPort: DEFAULT_SIM_PORT,
    uiPort: DEFAULT_UI_PORT,
    user: 'root',
    password: 'admin',
    quiet: false,
    passthrough: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    switch (a) {
      case '--sim-host':
        o.simHost = next() ?? o.simHost;
        break;
      case '--sim-port': {
        const n = Number(next());
        if (!Number.isInteger(n) || n < 1 || n > 65535) fail(`Invalid simulator port: ${a} needs a number between 1 and 65535`);
        o.simPort = n;
        break;
      }
      case '--port':
      case '-p': {
        const n = Number(next());
        if (!Number.isInteger(n) || n < 1 || n > 65535) fail(`Invalid UI port: ${a} needs a number between 1 and 65535`);
        o.uiPort = n;
        break;
      }
      case '--user':
      case '-u':
        o.user = next() ?? o.user;
        break;
      case '--password':
      case '-w':
        o.password = next() ?? o.password;
        break;
      case '--quiet':
      case '-q':
        o.quiet = true;
        break;
      case '--help':
      case '-h':
        console.log(HELP);
        process.exit(0);
        break;
      default:
        o.passthrough.push(a);
    }
  }
  return o;
}

const HELP = `
Development launcher: simulator + UI, already connected.

Usage
  npm run dev:sim [options] [-- <vite options>]

Options
      --sim-host <addr> Simulator bind address (default ${DEFAULT_SIM_HOST}; 0.0.0.0 for the LAN)
      --sim-port <n>    Simulator port (default ${DEFAULT_SIM_PORT})
  -p, --port <n>        UI port (default ${DEFAULT_UI_PORT})
  -u, --user <name>     Router admin username (default root)
  -w, --password <pw>   Router admin password (default admin)
  -q, --quiet           Do not echo simulator requests in this terminal
  -h, --help            Show this help

Anything else is passed to Vite, e.g.:
  npm run dev:sim -- --host

The UI pre-fills this address in Router Connection and connects automatically.
The simulator's configuration console is served at the same port, e.g.
http://${DEFAULT_SIM_HOST}:${DEFAULT_SIM_PORT}/ — override with VITE_ROUTER_URL,
VITE_ROUTER_USER and VITE_ROUTER_PASSWORD in the environment.
`;

function fail(message: string): never {
  console.error(`\n  ✖ ${message}\n`);
  process.exit(1);
}

/** Resolves with the running child's exit, or rejects if the port never opens. */
function canConnect(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const done = (ok: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(1000, () => done(false));
  });
}

async function waitForPort(host: string, port: number, sim: ChildProcess): Promise<void> {
  const deadline = Date.now() + SIM_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (sim.exitCode !== null) fail(`The simulator exited with code ${sim.exitCode} before opening port ${port}.`);
    if (await canConnect(host, port)) return;
    await new Promise((r) => setTimeout(r, SIM_POLL_MS));
  }
  fail(`The simulator did not answer on ${host}:${port} within ${SIM_TIMEOUT_MS / 1000}s.`);
}

const children: ChildProcess[] = [];
let shuttingDown = false;

function shutdown(code = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM');
  }
  process.exit(code);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const routerUrl = `http://${options.simHost === '0.0.0.0' ? DEFAULT_SIM_HOST : options.simHost}:${options.simPort}`;
  const uiUrl = `http://localhost:${options.uiPort}`;

  if (options.uiPort === options.simPort) {
    fail(`The UI and the simulator cannot share port ${options.uiPort}. Use --port <ui> and --sim-port <sim>.`);
  }

  console.log(`\n  FreshTomato-React · simulator + UI\n  ${'─'.repeat(46)}`);
  console.log(`  Simulator  ${routerUrl}  (user ${options.user}, pass ${options.password})`);
  console.log(`  Console    ${routerUrl}/`);

  // ---------------------------------------------------------------- simulator
  if (await canConnect(options.simHost === '0.0.0.0' ? DEFAULT_SIM_HOST : options.simHost, options.simPort)) {
    fail(`Port ${options.simPort} is already in use. Is another simulator running? Use --sim-port <n>.`);
  }

  const sim = spawn(
    process.execPath,
    [
      path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
      path.join(ROOT, 'simulator', 'src', 'server.ts'),
      '--port',
      String(options.simPort),
      '--host',
      options.simHost,
      '--user',
      options.user,
      '--password',
      options.password,
      ...(options.quiet ? ['--quiet'] : []),
    ],
    { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env } }
  );
  children.push(sim);
  sim.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(`\n  Simulator stopped (${signal ?? `exit ${code}`}). Shutting down the UI.\n`);
    shutdown(code ?? 1);
  });

  await waitForPort(options.simHost === '0.0.0.0' ? DEFAULT_SIM_HOST : options.simHost, options.simPort, sim);
  console.log(`  Simulator ready.\n`);

  // ----------------------------------------------------------------------- UI
  // Pre-fill Router Connection with the simulator and connect on first visit.
  // The address is a plain host:port; the UI's dev proxy (/ft-router) reaches it
  // from the browser, because the simulator — like a real router — sends no CORS headers.
  const env = {
    ...process.env,
    VITE_ROUTER_URL: process.env.VITE_ROUTER_URL ?? `${options.simHost === '0.0.0.0' ? DEFAULT_SIM_HOST : options.simHost}:${options.simPort}`,
    VITE_ROUTER_USER: process.env.VITE_ROUTER_USER ?? options.user,
    VITE_ROUTER_PASSWORD: process.env.VITE_ROUTER_PASSWORD ?? options.password,
  };

  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  // The UI port always comes from this launcher so the banner stays truthful.
  const viteArgs = ['--port', String(options.uiPort), ...options.passthrough];
  const vite = spawn(process.execPath, [viteBin, ...viteArgs], {
    cwd: ROOT,
    stdio: 'inherit',
    env,
  });
  children.push(vite);
  vite.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.log(`\n  UI stopped (${signal ?? `exit ${code}`}). Shutting down the simulator.\n`);
    shutdown(code ?? 0);
  });

  console.log(`  UI         ${uiUrl}  (auto-connects to ${options.simHost === '0.0.0.0' ? DEFAULT_SIM_HOST : options.simHost}:${options.simPort})\n`);
  console.log(`  Open the UI URL above. Ctrl+C stops both.\n`);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => shutdown(0));
}

// Check the tools this launcher shells out to before spawning anything.
for (const rel of [path.join('node_modules', 'tsx', 'dist', 'cli.mjs'), path.join('node_modules', 'vite', 'bin', 'vite.js')]) {
  const probe = spawnSync(process.execPath, ['-e', `require('fs').accessSync(${JSON.stringify(path.join(ROOT, rel))})`]);
  if (probe.status !== 0) fail(`Missing ${rel}. Run npm install first.`);
}

await main();
