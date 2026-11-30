/**
 * Capture CLI — record a real FreshTomato router from the command line.
 *
 *   npx tsx simulator/src/capture-cli.ts --url http://192.168.1.1 \
 *     --user root --password admin --interval 5 --duration 300 --out capture.json
 *
 * With --duration 0 it streams until Ctrl+C, saving on exit. The JSON recording
 * can be imported into the simulator console (Capture → Import) where its data
 * becomes the simulator's fluctuation model.
 */
import { writeFile } from 'node:fs/promises';
import { CaptureRecorder, recorderBrief, recordingQuality } from './capture';

function parseArgs(argv: string[]) {
  const o = {
    url: 'http://192.168.1.1',
    user: 'root',
    password: '',
    interval: 5,
    duration: 60,
    scanEvery: 60,
    out: 'capture.json',
  };
  for (let i = 0; i < argv.length; i++) {
    const next = () => argv[++i];
    switch (argv[i]) {
      case '--url':
      case '-u':
        o.url = next();
        break;
      case '--user':
        o.user = next();
        break;
      case '--password':
      case '-p':
        o.password = next();
        break;
      case '--interval':
      case '-i':
        o.interval = Number(next());
        break;
      case '--duration':
      case '-d':
        o.duration = Number(next());
        break;
      case '--scan-every':
        o.scanEvery = Number(next());
        break;
      case '--out':
      case '-o':
        o.out = next();
        break;
      case '--help':
      case '-h':
        console.log(`Usage: npx tsx simulator/src/capture-cli.ts [options]

  --url <u>          Router base URL (default http://192.168.1.1)
  --user <name>      Admin username (default root)
  --password <pw>    Admin password (required)
  --interval <sec>   Seconds between samples (default 5)
  --duration <sec>   Recording length; 0 = until Ctrl+C (default 60)
  --scan-every <sec> Seconds between Wi-Fi scans of all radios; 0 = once (default 60)
  --out <file>       Output JSON (default capture.json)`);
        process.exit(0);
      default:
        console.error(`Unknown option ${argv[i]}`);
        process.exit(1);
    }
  }
  return o;
}

async function main(): Promise<void> {
  const o = parseArgs(process.argv.slice(2));
  if (!o.password) {
    console.error('--password is required');
    process.exit(1);
  }

  const rec = new CaptureRecorder();
  console.log(`Capturing ${o.url} every ${o.interval}s (scans every ${o.scanEvery}s)…`);
  await rec.start({
    baseUrl: o.url,
    username: o.user,
    password: o.password,
    intervalSec: o.interval,
    scanEverySec: o.scanEvery,
  });

  const started = Date.now();
  let saving: Promise<void> | null = null;
  const save = async () => {
    rec.stop();
    const recording = rec.recording;
    if (!recording) return;
    recording.endedAt = recording.endedAt ?? Date.now();
    await writeFile(o.out, JSON.stringify(recording));
    const problems = recordingQuality(recording);
    console.log(`\nSaved ${o.out}: ${recording.samples.length} samples, ${Object.keys(recording.static.nvram).length} NVRAM keys, ${Object.keys(recording.static.pages).length} pages.`);
    if (problems.length) console.warn('Problems:', problems.join('; '));
    else console.log('Recording quality: OK');
  };

  process.on('SIGINT', () => {
    console.log('\nStopping…');
    saving = saving ?? save();
    void saving.then(() => process.exit(0));
  });

  const statusTimer = setInterval(() => {
    const brief = recorderBrief(rec);
    console.log(
      `  ${brief.samples} samples · ${brief.elapsedSec}s · ` +
        (brief.lastSample
          ? `cpu ${(brief.lastSample as { cpuPercent: number | null }).cpuPercent?.toFixed?.(0) ?? '?'}% · wan ${
              (brief.lastSample as { wan: { up: boolean | null } }).wan.up ? 'up' : 'down'
            } · ${brief.radios} radios · ${brief.pages} pages`
          : 'collecting static data…')
    );
    if (o.duration > 0 && Date.now() - started > o.duration * 1000 && !saving) {
      clearInterval(statusTimer);
      saving = save();
      void saving.then(() => process.exit(0));
    }
    if (rec.error && !rec.running) {
      clearInterval(statusTimer);
      console.error('Capture failed:', rec.error);
      process.exit(1);
    }
  }, 2000);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
