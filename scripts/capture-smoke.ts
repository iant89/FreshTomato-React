/**
 * Capture round-trip smoke test.
 *
 * Spins the simulator up as the "real router", captures it with the capture
 * engine (static pages/NVRAM/LEDs/motd + a sample stream), converts the
 * recording to a SimConfig, imports it into a SECOND simulator instance and
 * verifies the imported router behaves like the recorded one. Also checks the
 * new fluctuation modes (uniform, sequence).
 *
 *   npx tsx scripts/capture-smoke.ts
 */
import { FreshTomatoClient } from '../src/lib/freshtomato-client';
import { startSimServer } from '../simulator/src/server';
import { defaultConfig } from '../simulator/shared/defaults';
import {
  CaptureRecorder,
  parseDurationText,
  recordingQuality,
  recordingToSimConfig,
} from '../simulator/src/capture';
import { valueAt } from '../simulator/shared/fluctuation';
import type { SimConfig, FluctSpec } from '../simulator/shared/types';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: string): void {
  if (cond) {
    passed++;
    console.log(`ok   ${name}`);
  } else {
    failed++;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function waitFor(fn: () => boolean, timeoutMs: number): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return fn();
}

async function main(): Promise<void> {
  // ---- 1. a simulator posing as the "real router" -------------------------
  const srcConfig = defaultConfig();
  srcConfig.system.model = 'R6400-CAPTURE-SRC';
  srcConfig.system.routerName = 'capture-source';
  const src = await startSimServer({
    port: 8481,
    host: '127.0.0.1',
    username: 'root',
    password: 'admin',
    quiet: true,
    config: srcConfig,
  });

  // ---- 2. capture it ------------------------------------------------------
  const rec = new CaptureRecorder();
  await rec.start({
    baseUrl: 'http://127.0.0.1:8481',
    username: 'root',
    password: 'admin',
    intervalSec: 1,
    scanEverySec: 2,
  });
  const got = await waitFor(() => (rec.recording?.samples.length ?? 0) >= 8, 40_000);
  check('capture collected 8+ samples', got, `got ${rec.recording?.samples.length ?? 0}`);
  rec.stop();
  const recording = rec.recording!;
  check('no recorder errors', rec.error === null, rec.error ?? undefined);

  // ---- 3. recording contents ---------------------------------------------
  const problems = recordingQuality(recording);
  check('recording quality OK', problems.length === 0, problems.join('; '));
  check('hardware model recorded', recording.static.hardware.model === 'R6400-CAPTURE-SRC');
  check('nvram dump recorded (60+ keys)', Object.keys(recording.static.nvram).length >= 60);
  check('radios recorded', recording.static.radios.length >= 2);
  check('admin pages captured verbatim (20+)', Object.keys(recording.static.pages).length >= 20);
  check(
    'pages keep embedded form fields',
    Object.values(recording.static.pages).some((h) => h.includes('_http_id') || h.includes('tomato.css') || h.includes('NVRAM'))
  );
  check('ssh motd captured', Boolean(recording.static.files['/etc/motd']?.includes('FreshTomato')));
  check('cpuinfo captured', Boolean(recording.static.files['/proc/cpuinfo']?.includes('ARMv7')));
  check('LED keys captured (lights)', Object.keys(recording.static.ledNvram).length >= 3);
  check('LED names listed', Boolean(recording.static.files['/sys/class/leds']));
  check('status-data raw captured', recording.static.statusDataRaw.includes('sysinfo') && recording.static.statusDataRaw.includes('nvstat'));
  check('band steering recorded', recording.static.bandSteering !== undefined);
  check('access rules recorded', recording.static.rules.length >= 1);
  check('cpu series sampled', recording.samples.some((s) => s.cpuPercent !== null));
  check('memory series sampled', recording.samples.every((s) => s.memUsedPercent >= 0));
  check('wan counters sampled', (recording.samples.at(-1)?.wan.rxBytes ?? 0) > 0);
  check('live radio stats sampled', recording.samples.some((s) => s.radios.length >= 1));
  check('clients sampled', (recording.samples.at(-1)?.clients.length ?? 0) >= 1);
  check('ports sampled', (recording.samples.at(-1)?.ports.length ?? 0) >= 4);
  check('wifi neighbours scanned', recording.samples.some((s) => (s.neighbors?.length ?? 0) >= 1));
  check('wifi neighbours across all radios', recording.samples.some((s) => (s.neighbors ?? []).some((n) => n.band === '5')));

  // ---- 4. JSON export/import round-trip ----------------------------------
  const json = JSON.parse(JSON.stringify(recording)) as typeof recording;
  check('JSON round-trips', Array.isArray(json.samples) && json.samples.length === recording.samples.length);
  check('duration text parsing', parseDurationText('3 days, 04:05:06') === 3 * 86400 + 4 * 3600 + 5 * 60 + 6);

  const imported = recordingToSimConfig(json, 'sequence');
  check('imported model', imported.system.model === 'R6400-CAPTURE-SRC');
  check('imported router name', imported.system.routerName === 'capture-source');
  check('imported radios match', imported.radios.length === recording.static.radios.length);
  check('imported band steering', imported.bandSteering === recording.static.bandSteering);
  check('extraNvram carries filler/LED keys', Object.keys(imported.extraNvram).length > 20);
  check('extraNvram keeps script_fire', Boolean(imported.extraNvram.script_fire));
  check('owned keys excluded from extraNvram', !('wl0_ssid' in imported.extraNvram) && !('wan_proto' in imported.extraNvram));
  check('files imported', Boolean(imported.files['/etc/motd']));
  check('sequence specs installed', imported.system.cpuPercent.mode === 'sequence' && (imported.system.cpuPercent.values?.length ?? 0) >= 5);
  check('neighbour rssi from scan stream', imported.neighbors.length >= 1);
  check('client list from stream', imported.clients.length >= 1);
  check(
    'uptime anchored to capture',
    imported.system.initialUptimeSec === Math.floor(recording.samples.at(-1)!.uptimeSec)
  );

  const fitted = recordingToSimConfig(json, 'fit');
  check('fit mode installs walks', fitted.system.memUsedPercent.mode === 'walk' && fitted.system.memUsedPercent.max > fitted.system.memUsedPercent.min);

  // ---- 5. imported config serves like the captured router -----------------
  const importedServer = await startSimServer({
    port: 8482,
    host: '127.0.0.1',
    username: 'root',
    password: 'admin',
    quiet: true,
    config: imported,
  });
  const client = new FreshTomatoClient({ baseUrl: 'http://127.0.0.1:8482', username: 'root', password: 'admin' });
  const info = await client.getRouterInfo();
  check('imported sim reports captured model', info.model === 'R6400-CAPTURE-SRC');
  const motd = await client.runShell('cat /etc/motd');
  check('imported sim serves captured motd', motd.output.includes('FreshTomato'));
  const nvramDump = await client.exportNvram();
  check('imported sim carries recorded nvram', Boolean(nvramDump.entries.script_fire));
  check('imported sim carries LED keys', Boolean(nvramDump.entries.leddc));
  const radios = await client.listRadios();
  check('imported sim radio inventory matches', radios.length === recording.static.radios.length);
  const status = await client.getStatusData();
  check('imported sim status reachable', status.uptimeText !== null || status.ports.length > 0);

  // ---- 6. new fluctuation modes -----------------------------------------
  const c = defaultConfig();
  const seq: FluctSpec = { base: 0, min: 0, max: 10, mode: 'sequence', amplitude: 0, periodSec: 10, jitter: 0, seed: 1, values: [1, 5, 3] };
  check('sequence starts at values[0]', valueAt(c, seq, 0) === 1);
  check('sequence interpolates halfway', Math.abs(valueAt(c, seq, 5) - 3) < 0.01, `got ${valueAt(c, seq, 5)}`);
  check('sequence reaches values[1]', Math.abs(valueAt(c, seq, 10) - 5) < 0.01);
  check('sequence wraps around', Math.abs(valueAt(c, seq, 30) - 1) < 0.01, `got ${valueAt(c, seq, 30)}`);
  check('sequence single value is constant', valueAt(c, { ...seq, values: [7] }, 123) === 7);

  const uni: FluctSpec = { base: 5, min: 2, max: 8, mode: 'uniform', amplitude: 0, periodSec: 10, jitter: 0, seed: 2 };
  const draws = [0, 10, 20, 30, 40].map((t) => valueAt(c, uni, t));
  check('uniform stays in [min,max]', draws.every((v) => v >= 2 && v <= 8), draws.join(','));
  check('uniform holds within a period', valueAt(c, uni, 0) === valueAt(c, uni, 9.9));
  check('uniform redraws across periods', new Set(draws).size > 1);

  // deterministic pure functions
  check('fluctuation is deterministic', valueAt(c, seq, 13.7) === valueAt(c, seq, 13.7));

  src.server.close();
  importedServer.server.close();
  console.log(`\n${passed} checks passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
