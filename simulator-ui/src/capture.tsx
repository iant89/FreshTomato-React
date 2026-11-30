import { useEffect, useRef, useState } from 'react';
import type { CaptureRecording } from '../../simulator/shared/types';
import { captureStatus, importCapture, startCapture, stopCapture, type CaptureStatus } from './api';
import { Card, NumberField, TextField } from './fields';

export function CaptureSection({ onImported }: { onImported: () => void }) {
  const [baseUrl, setBaseUrl] = useState('http://192.168.1.1');
  const [username, setUsername] = useState('root');
  const [password, setPassword] = useState('');
  const [intervalSec, setIntervalSec] = useState(5);
  const [scanEverySec, setScanEverySec] = useState(60);
  const [status, setStatus] = useState<CaptureStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [importMode, setImportMode] = useState<'sequence' | 'fit'>('sequence');
  const [pending, setPending] = useState<CaptureRecording | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = setInterval(() => {
      captureStatus().then(setStatus).catch(() => undefined);
    }, 2000);
    captureStatus().then(setStatus).catch(() => undefined);
    return () => clearInterval(t);
  }, []);

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
      setMessage(okMsg);
      captureStatus().then(setStatus).catch(() => undefined);
    } catch (err) {
      setMessage(`Error: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const loadFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as CaptureRecording;
        if (parsed.version !== 1 || !parsed.static || !Array.isArray(parsed.samples)) {
          throw new Error('not a capture recording');
        }
        setPending(parsed);
        setMessage(
          `Loaded recording: ${parsed.samples.length} samples, ${Object.keys(parsed.static.nvram).length} NVRAM keys, ` +
            `${Object.keys(parsed.static.pages).length} pages, ${Object.keys(parsed.static.files).length} files. ` +
            `Import to make it the simulator’s data — everything stays editable afterwards.`
        );
      } catch (err) {
        setMessage(`Error: ${(err as Error).message}`);
      }
    };
    reader.readAsText(file);
  };

  return (
    <div>
      <Card
        title="Capture a real router"
        desc={
          'Connect to a live FreshTomato router and record everything needed to simulate it: hardware info, all NVRAM ' +
          'variables, radios and bands, visible Wi-Fi networks on every radio, LED/light keys, SSH motd, every admin ' +
          'page verbatim, plus a constant stream of CPU, memory, temperature, WAN, radio and client activity — the ' +
          'simulator’s fluctuation data.'
        }
      >
        <div className="spec-grid">
          <TextField label="Router URL" value={baseUrl} onChange={setBaseUrl} />
          <TextField label="Username" value={username} onChange={setUsername} />
          <TextField label="Password" value={password} onChange={setPassword} type="password" />
          <NumberField label="Sample every (s)" value={intervalSec} onChange={setIntervalSec} />
          <NumberField label="Scan every (s)" value={scanEverySec} onChange={setScanEverySec} />
        </div>
        <div className="inline-actions" style={{ marginTop: 12 }}>
          <button
            className="primary"
            disabled={busy || status?.running}
            onClick={() =>
              run(
                () => startCapture({ baseUrl, username, password, intervalSec, scanEverySec }),
                'Capture started — samples are streaming.'
              )
            }
          >
            Start capture
          </button>
          <button disabled={busy || !status?.running} onClick={() => run(() => stopCapture(), 'Capture stopped.')}>
            Stop
          </button>
          <a className={`button${status?.samples ? '' : ' disabled'}`} href="/__sim__/api/capture/export">
            Export recording (JSON)
          </a>
        </div>
        {status && (
          <div className="spec" style={{ marginTop: 12 }}>
            <div className="spec-top">
              <strong>
                {status.running ? 'Recording' : 'Stopped'}
                {status.model ? ` — ${status.model}` : ''}
              </strong>
              {status.error && <em className="error">{status.error}</em>}
            </div>
            <div className="kv">
              <span>Source</span>
              <em>{status.source ? `${status.source.baseUrl} (${status.source.username})` : '—'}</em>
              <span>Samples</span>
              <em>
                {status.samples} ({status.elapsedSec}s elapsed)
              </em>
              <span>Admin pages</span>
              <em>{status.pages} captured verbatim</em>
              <span>NVRAM</span>
              <em>
                {status.nvramKeys} keys, {status.ledKeys} LED/light keys
              </em>
              <span>Radios</span>
              <em>{status.radios}</em>
              <span>SSH motd</span>
              <em>{status.hasMotd ? 'captured' : 'not found'}</em>
            </div>
          </div>
        )}
      </Card>

      <Card
        title="Import a recording"
        desc={
          'Load a captured JSON recording (exported above, or produced by npx tsx simulator/src/capture-cli.ts). ' +
          'Sequence mode replays the captured stream as-is; fit mode fits random-walk ranges around the recorded ' +
          'behaviour. Afterwards, modify anything under the other sections.'
        }
      >
        <div className="inline-actions">
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) loadFile(f);
            }}
          />
          <button onClick={() => fileRef.current?.click()}>Choose recording…</button>
          <label className="field inline">
            <span>Mode</span>
            <select value={importMode} onChange={(e) => setImportMode(e.target.value as 'sequence' | 'fit')}>
              <option value="sequence">Sequence (replay captured values)</option>
              <option value="fit">Fit (random walks around the capture)</option>
            </select>
          </label>
          <button
            className="primary"
            disabled={!pending || busy}
            onClick={() =>
              pending &&
              run(async () => {
                const result = await importCapture(pending, importMode);
                if (result.problems.length) throw new Error(result.problems.join('; '));
                setPending(null);
                onImported();
              }, `Imported ${pending?.samples.length ?? 0} samples — the simulator now replays the captured router.`)
            }
          >
            Import into simulator
          </button>
        </div>
        <div
          className="spec"
          style={{ marginTop: 12, borderStyle: 'dashed', textAlign: 'center', cursor: 'pointer', padding: 18 }}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) loadFile(f);
          }}
        >
          <span className="hint">Drop a capture .json here</span>
        </div>
        {message && <p className={message.startsWith('Error') ? 'error' : 'hint'}>{message}</p>}
      </Card>
    </div>
  );
}
