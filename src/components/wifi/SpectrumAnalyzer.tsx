import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Activity, ArrowLeft, Info, Play, Square, TriangleAlert } from 'lucide-react';
import { ROUTES } from '../../app/router';
import type { RadioInfo, WirelessMode, WirelessSecurityMode } from '../../lib/freshtomato-client';
import {
  channelFreq,
  channelSpan,
  isDfs,
  centerChannel,
  mergeScan,
  networkSpan,
  updateSeen,
  scoreChannels,
  type Band,
  type ChannelScore,
  type TrackedNetwork,
} from '../../lib/wifi-spectrum';
import { useRouterStatus } from '../../hooks/useRouterStatus';
import { useWifi } from '../../hooks/useWifi';
import { routerService } from '../../services/routerService';
import { Badge } from '../common/Badge';
import { Button } from '../common/Button';
import { Callout, Card, CardHead, PageHeader } from '../common/Card';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { SelectField, Segmented } from '../common/Field';
import { SignalBars } from '../common/Meter';
import { Link } from '../common/Link';
import { EmptyState, LoadingState } from '../common/States';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const INTERVALS = [10, 20, 30, 60];
const FALLBACK_CHANNELS: Record<Band, number[]> = {
  '2.4': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  '5': [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 149, 153, 157, 161, 165],
};
/** Frequency segments drawn on the x axis (5 GHz skips the gaps between U-NII bands) */
const SEGMENTS: Record<Band, Array<[number, number]>> = {
  '2.4': [[2397, 2487]],
  '5': [
    [5165, 5335],
    [5485, 5735],
    [5735, 5850],
  ],
};
const DBM_MIN = -100;
const DBM_MAX = -20;

type Mode = '2.4' | '5' | 'both';

interface BandState {
  tracked: Map<string, TrackedNetwork>;
  /** Every network heard in the last 10 minutes, for the table */
  seen: Map<string, TrackedNetwork>;
  scores: ChannelScore[];
  scans: number;
  lastScan: number | null;
  failed: boolean;
}

const emptyBand = (): BandState => ({ tracked: new Map(), seen: new Map(), scores: [], scans: 0, lastScan: null, failed: false });

function bandOfRadio(r: RadioInfo): Band | null {
  return r.band === '2.4 GHz' ? '2.4' : r.band === '5 GHz' ? '5' : null;
}

function colorFor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 75% 60%)`;
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function SpectrumAnalyzer() {
  const { physical, state, applyRadioSettings } = useWifi();
  const { live } = useRouterStatus();
  const apRadios = useMemo(() => physical.filter((r) => r.enabled && r.mode === 'ap' && bandOfRadio(r)), [physical]);
  const radioFor = useCallback((b: Band) => apRadios.find((r) => bandOfRadio(r) === b) ?? null, [apRadios]);
  const availableBands = useMemo(() => (['2.4', '5'] as Band[]).filter((b) => radioFor(b)), [radioFor]);

  const [modeChoice, setMode] = useState<Mode>('both');
  const modes: Mode[] = availableBands.length === 2 ? ['2.4', '5', 'both'] : availableBands;
  const mode: Mode = modes.includes(modeChoice) ? modeChoice : modes[modes.length - 1] ?? 'both';
  const activeBands: Band[] = mode === 'both' ? availableBands : availableBands.filter((b) => b === mode);

  const [running, setRunning] = useState(false);
  const [intervalSec, setIntervalSec] = useState(20);
  const [scanning, setScanning] = useState<Band | null>(null);
  const [nextAt, setNextAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [bands, setBands] = useState<Record<Band, BandState>>({ '2.4': emptyBand(), '5': emptyBand() });
  const [candidates, setCandidates] = useState<Record<Band, number[] | null>>({ '2.4': null, '5': null });
  const [switchTo, setSwitchTo] = useState<{ band: Band; channel: number } | null>(null);
  const [hover, setHover] = useState<{ band: Band; channel: number } | null>(null);

  // Current operating channel per band: live (Auto resolves to the real one) else configured.
  const currentChannel = useCallback(
    (b: Band): number | null => {
      const r = radioFor(b);
      if (!r) return null;
      const idx = Number(r.nvramPrefix.replace(/^wl/, ''));
      const lc = live?.radios.find((x) => x.index === idx)?.channel;
      if (lc && lc > 0) return lc;
      const c = Number(r.channel);
      return c > 0 ? c : null;
    },
    [radioFor, live]
  );

  // Legal channels for each radio at its width, from the driver
  useEffect(() => {
    let cancelled = false;
    for (const b of availableBands) {
      const r = radioFor(b)!;
      void routerService.getChannelOptions(r).then((list) => {
        if (cancelled) return;
        const nums = list?.map(Number).filter((n) => n > 0) ?? null;
        setCandidates((c) => ({ ...c, [b]: nums && nums.length ? nums : FALLBACK_CHANNELS[b] }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [availableBands, radioFor]);

  // Refs so the scan loop always sees the latest settings without restarting
  const cfg = useRef({ activeBands, intervalSec, candidates, radioFor });
  cfg.current = { activeBands, intervalSec, candidates, radioFor };

  // Scan loop: one band at a time, then wait the interval. Runs until stopped or unmounted.
  useEffect(() => {
    if (!running) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cycle = async () => {
      for (const b of cfg.current.activeBands) {
        if (cancelled) return;
        const radio = cfg.current.radioFor(b);
        if (!radio) continue;
        setScanning(b);
        const res = await routerService.scanSpectrum(radio, 3);
        if (cancelled) return;
        const t = Date.now();
        setBands((prev) => {
          const cur = prev[b];
          if (!res) return { ...prev, [b]: { ...cur, failed: true } };
          const tracked = mergeScan(cur.tracked, res, b, 3, t);
          const seen = updateSeen(cur.seen, res, b, t);
          const cands = cfg.current.candidates[b] ?? FALLBACK_CHANNELS[b];
          const scores = scoreChannels([...tracked.values()], cands, { widthMhz: radio.bandwidth ?? 20, sideband: radio.sideband, band: b });
          return { ...prev, [b]: { tracked, seen, scores, scans: cur.scans + 1, lastScan: t, failed: false } };
        });
      }
      setScanning(null);
      if (cancelled) return;
      const wait = cfg.current.intervalSec * 1000;
      setNextAt(Date.now() + wait);
      timer = setTimeout(() => void cycle(), wait);
    };
    void cycle();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      setScanning(null);
      setNextAt(null);
    };
  }, [running]);

  // Clock for the countdown and the "ago" column
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Re-score when candidates arrive after the first scan
  useEffect(() => {
    setBands((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const b of ['2.4', '5'] as Band[]) {
        const radio = radioFor(b);
        const cands = candidates[b];
        if (!radio || !cands || prev[b].scans === 0) continue;
        next[b] = { ...prev[b], scores: scoreChannels([...prev[b].tracked.values()], cands, { widthMhz: radio.bandwidth ?? 20, sideband: radio.sideband, band: b }) };
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [candidates, radioFor]);

  if (state === 'loading' || state === 'idle') return <LoadingState label="Loading Wi-Fi radios…" />;

  const statusText = scanning
    ? `Scanning ${scanning} GHz…`
    : running && nextAt
      ? `Next scan in ${Math.max(0, Math.ceil((nextAt - now) / 1000))} s`
      : running
        ? 'Starting…'
        : 'Stopped';
  const totalScans = activeBands.reduce((n, b) => n + bands[b].scans, 0);
  const axes: Record<Band, number[]> = {
    '2.4': axisFor('2.4', candidates['2.4'] ?? FALLBACK_CHANNELS['2.4']),
    '5': axisFor('5', candidates['5'] ?? FALLBACK_CHANNELS['5']),
  };
  const tableRows = activeBands.flatMap((b) => [...bands[b].seen.values()]);

  const confirmSwitch = async () => {
    if (!switchTo) return;
    const radio = radioFor(switchTo.band);
    if (!radio) return;
    setRunning(false);
    await applyRadioSettings(radio, {
      mode: radio.mode as WirelessMode,
      ssid: radio.ssid,
      channel: String(switchTo.channel),
      securityMode: (radio.securityMode ?? 'wpa2_personal') as WirelessSecurityMode,
      enabled: radio.enabled,
    });
    setSwitchTo(null);
  };

  return (
    <div className="page analyzer">
      <PageHeader
        title="Spectrum Analyzer"
        breadcrumb={
          <Link to={ROUTES.wifi} className="flex items-center gap-8">
            <ArrowLeft size={14} aria-hidden /> Wi-Fi
          </Link>
        }
        desc="See which channels nearby networks use and which are clearest for your router."
        actions={
          <Button
            variant={running ? 'danger' : 'primary'}
            icon={running ? <Square size={15} /> : <Play size={15} />}
            onClick={() => setRunning((r) => !r)}
            disabled={!activeBands.length}
          >
            {running ? 'Stop' : 'Start'}
          </Button>
        }
      />

      {!availableBands.length ? (
        <Card>
          <EmptyState icon={<Activity size={22} />} title="No access-point radio is on">
            The analyzer scans with your router’s own radios. Turn on a 2.4 GHz or 5 GHz access point radio first.
          </EmptyState>
        </Card>
      ) : (
        <>
          <Callout tone="warning" icon={<TriangleAlert size={18} />}>
            Each scan pauses Wi-Fi on that band for about 2–3 seconds, so connected devices may stutter briefly. Use a longer interval
            if people are on calls or streaming.
          </Callout>

          <Card>
            <div className="analyzer-controls">
              <div className="analyzer-bands">
                <span className="analyzer-label">Mode</span>
                <Segmented
                  label="Analyzer mode"
                  value={mode}
                  onChange={(v) => setMode(v)}
                  options={modes.map((m) => ({ value: m, label: m === 'both' ? '2.4 + 5 GHz' : `${m} GHz only` }))}
                />
              </div>
              <SelectField
                label="Scan every"
                value={String(intervalSec)}
                onChange={(e) => setIntervalSec(Number(e.target.value))}
                options={INTERVALS.map((sec) => ({ value: String(sec), label: `${sec} seconds` }))}
                fieldClassName="analyzer-interval"
              />
              <div className="analyzer-status" aria-live="polite">
                <span className={`analyzer-led${running ? ' is-on' : ''}${scanning ? ' is-scanning' : ''}`} aria-hidden />
                <span>{statusText}</span>
                {totalScans > 0 && <span className="faint">· {totalScans} scans</span>}
              </div>
            </div>
          </Card>

          <Card>
            <CardHead
              label="Spectrum"
              icon={<Activity size={15} />}
              title={mode === 'both' ? '2.4 GHz and 5 GHz' : `${mode} GHz`}
              desc="Dashed outline is your router · taller bars are clearer channels, lit bars are the best picks"
            />
            <div className="spectrum-stage">
              {activeBands.map((b) => {
                const r = radioFor(b);
                const ch = currentChannel(b);
                const axis = axes[b];
                return (
                  <section key={b} className="band-block" aria-label={`${b} GHz`}>
                    <div className="band-block-head">
                      <strong>{b} GHz</strong>
                      <span className="faint">
                        {bands[b].tracked.size} network{bands[b].tracked.size === 1 ? '' : 's'} heard
                      </span>
                    </div>
                    <div className="spectrum-scroll">
                      <div className="spectrum-inner">
                        <SpectrumChart
                          band={b}
                          networks={[...bands[b].tracked.values()]}
                          own={r && ch ? { channel: ch, widthMhz: r.bandwidth ?? 20, sideband: r.sideband, ssid: r.ssid } : null}
                          empty={!bands[b].scans}
                          running={running}
                          scores={bands[b].scores}
                          current={ch}
                          hover={hover?.band === b ? hover.channel : null}
                          radioWidth={r?.bandwidth ?? 20}
                          radioSideband={r?.sideband}
                          axis={axis}
                        />
                        <ChannelStrip
                          axis={axis}
                          band={b}
                          state={bands[b]}
                          candidates={candidates[b] ?? FALLBACK_CHANNELS[b]}
                          current={ch}
                          unavailableReason={
                            r ? `${r.bandwidth ?? 20} MHz${b === '2.4' && r.bandwidth === 40 ? ` ${r.sideband ?? 'lower'}` : ''} with this radio's country setting` : 'this width'
                          }
                          onHover={(channel) => setHover(channel === null ? null : { band: b, channel })}
                        />
                      </div>
                    </div>
                  </section>
                );
              })}
              <div className="channel-recs">
                {activeBands.map((b) => (
                  <ChannelRecommendation
                    key={b}
                    band={b}
                    radio={radioFor(b)!}
                    state={bands[b]}
                    current={currentChannel(b)}
                    onSwitch={(channel) => setSwitchTo({ band: b, channel })}
                  />
                ))}
              </div>
              <p className="faint analyzer-foot">
                <Info size={13} aria-hidden /> Based on the networks your router can hear, scored at each radio’s channel width. 2.4 GHz
                favours 1, 6 and 11; 5 GHz DFS channels get a small penalty because radar can force a channel change.
              </p>
            </div>
          </Card>

          <NetworkTable rows={tableRows} now={now} bandsLabel={mode === 'both' ? '2.4 GHz and 5 GHz' : `${mode} GHz`} />
        </>
      )}

      <ConfirmDialog
        open={Boolean(switchTo)}
        title={switchTo ? `Switch ${switchTo.band} GHz to channel ${switchTo.channel}?` : ''}
        confirmLabel="Switch channel"
        busyLabel="Switching…"
        onConfirm={confirmSwitch}
        onClose={() => setSwitchTo(null)}
      >
        <p>
          Wi-Fi on this band restarts and devices reconnect within a few seconds. The analyzer stops while this happens. The change is saved
          as a pending change until you commit it on the System page.
        </p>
      </ConfirmDialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Network table
// ---------------------------------------------------------------------------

type SortKey = 'lastSeen' | 'ssid' | 'bssid' | 'rssi' | 'snr' | 'quality' | 'channel' | 'security' | 'protocols';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatSeen(t: number, now: number): [string, string] {
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, '0');
  const mins = Math.max(0, Math.floor((now - t) / 60_000));
  return [`${DAYS[d.getDay()]} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`, `(${mins}m ago)`];
}

/** 0–100 %: −100 dBm → 0, −50 dBm or better → 100 */
function qualityPct(rssi: number): number {
  return Math.max(0, Math.min(100, 2 * (rssi + 100)));
}

function NetworkTable({ rows, now, bandsLabel }: { rows: TrackedNetwork[]; now: number; bandsLabel: string }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'rssi', dir: -1 });
  const value = (n: TrackedNetwork, k: SortKey): string | number => {
    switch (k) {
      case 'lastSeen':
        return n.lastSeen;
      case 'ssid':
        return n.ssid.toLowerCase();
      case 'bssid':
        return n.bssid;
      case 'rssi':
      case 'quality':
        return n.rssi;
      case 'snr':
        return n.snr ?? -999;
      case 'channel':
        return n.channel;
      case 'security':
        return n.security ?? '';
      case 'protocols':
        return (n.protocols ?? []).join('/');
    }
  };
  const sorted = [...rows].sort((a, b) => {
    const va = value(a, sort.key);
    const vb = value(b, sort.key);
    return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir || b.rssi - a.rssi;
  });
  const head = (key: SortKey, label: string, cls?: string) => (
    <th scope="col" className={cls} aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="th-sort" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === 'ssid' || key === 'bssid' || key === 'security' ? 1 : -1 }))}>
        {label}
        <span className="th-sort-arrow" aria-hidden>
          {sort.key === key ? (sort.dir === 1 ? '▲' : '▼') : ''}
        </span>
      </button>
    </th>
  );

  return (
    <Card flush>
      <div className="net-table-head">
        <CardHead label="Networks" icon={<Activity size={15} />} title={`Visible networks · ${bandsLabel}`} desc={`${rows.length} heard in the last 10 minutes`} />
      </div>
      {rows.length === 0 ? (
        <p className="faint net-table-empty">No networks yet. Start the analyzer to scan.</p>
      ) : (
        <div className="net-table-wrap">
          <table className="net-table">
            <thead>
              <tr>
                {head('lastSeen', 'Last Seen')}
                <th scope="col" className="col-rgb">
                  RGB
                </th>
                {head('ssid', 'SSID')}
                {head('bssid', 'BSSID')}
                {head('rssi', 'RSSI (dBm)', 'num')}
                {head('snr', 'SNR (dB)', 'num')}
                {head('quality', 'Quality')}
                {head('channel', 'Ctrl/Centr Channel')}
                {head('security', 'Security')}
                {head('protocols', 'Protocol(s)')}
              </tr>
            </thead>
            <tbody>
              {sorted.map((n) => {
                const stale = now - n.lastSeen > 90_000;
                return (
                  <tr key={n.bssid} className={stale ? 'is-stale' : undefined}>
                    <td className="nowrap">
                      <span className="mono">{formatSeen(n.lastSeen, now)[0]}</span>
                      <span className="net-sub faint">{formatSeen(n.lastSeen, now)[1]}</span>
                    </td>
                    <td className="col-rgb">
                      <span className="net-swatch" style={{ background: colorFor(n.bssid) }} aria-label="Chart colour" role="img" />
                    </td>
                    <td className={n.ssid === '(hidden)' ? 'faint' : undefined}>
                      <em className={n.ssid === '(hidden)' ? '' : 'not-em'}>{n.ssid}</em>
                    </td>
                    <td className="mono nowrap">{n.bssid}</td>
                    <td className="num mono">{n.rssi}</td>
                    <td className="num mono">{n.snr ?? '—'}</td>
                    <td className="nowrap">
                      <span className="net-quality">
                        <SignalBars rssi={n.rssi} />
                        <span className="faint mono">{qualityPct(n.rssi)}%</span>
                      </span>
                    </td>
                    <td className="nowrap">
                      <span className="mono">
                        {n.channel}/{centerChannel(n)}
                      </span>
                      <span className="net-sub faint">
                        {n.band} GHz · {n.widthMhz} MHz
                      </span>
                    </td>
                    <td className="nowrap">{n.security ?? '—'}</td>
                    <td className="nowrap">{n.protocols?.length ? `802.11${n.protocols.join('/')}` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Spectrum chart
// ---------------------------------------------------------------------------

const W = 860;
const H = 250;
const PAD = { l: 38, r: 10, t: 12, b: 26 };
const GAP = 14;

/**
 * Channels on a band's axis: the standard 20 MHz channels plus anything else the radio
 * driver reports (e.g. 2.4 GHz ch 14, 5 GHz 169–177), so every channel gets a bar slot.
 */
function axisFor(band: Band, candidates: number[]): number[] {
  return Array.from(new Set([...AXIS_CHANNELS[band], ...candidates.filter((c) => (band === '2.4' ? c <= 14 : c >= 32))])).sort((p, q) => p - q);
}

/** Frequency segments for the x axis, stretched to include every axis channel. */
function segmentsFor(band: Band, axis: number[]): Array<[number, number]> {
  const segs = SEGMENTS[band].map(([lo, hi]) => [lo, hi] as [number, number]);
  const fs = axis.map(channelFreq);
  const lo = Math.min(...fs) - 15;
  const hi = Math.max(...fs) + 15;
  if (lo < segs[0][0]) segs[0][0] = lo;
  if (hi > segs[segs.length - 1][1]) segs[segs.length - 1][1] = hi;
  // A channel that falls in a gap between 5 GHz segments widens the nearest segment
  for (const f of fs) {
    if (segs.some(([a, b]) => f >= a && f <= b)) continue;
    const i = segs.findIndex(([a]) => a > f);
    if (i > 0 && f - segs[i - 1][1] < segs[i][0] - f) segs[i - 1][1] = f + 15;
    else if (i >= 0) segs[i][0] = f - 15;
  }
  return segs;
}

function makeScale(segs: Array<[number, number]>) {
  const total = segs.reduce((n, [a, b]) => n + (b - a), 0);
  const usable = W - PAD.l - PAD.r - GAP * (segs.length - 1);
  const k = usable / total;
  return (f: number) => {
    let x = PAD.l;
    for (let i = 0; i < segs.length; i++) {
      const [a, b] = segs[i];
      if (f <= b || i === segs.length - 1) return x + (Math.max(a, Math.min(b, f)) - a) * k;
      x += (b - a) * k + GAP;
    }
    return x;
  };
}

const yOf = (dbm: number) => PAD.t + ((DBM_MAX - Math.max(DBM_MIN, Math.min(DBM_MAX, dbm))) / (DBM_MAX - DBM_MIN)) * (H - PAD.t - PAD.b);

/** Every 20 MHz channel shown on a band's axis (bars sit directly under these labels). */
const AXIS_CHANNELS: Record<Band, number[]> = {
  '2.4': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
  '5': [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165],
};

function SpectrumChart({
  band,
  networks,
  own,
  empty,
  running,
  scores,
  current,
  hover,
  radioWidth,
  radioSideband,
  axis,
}: {
  band: Band;
  networks: TrackedNetwork[];
  own: { channel: number; widthMhz: number; sideband?: 'upper' | 'lower'; ssid: string } | null;
  empty: boolean;
  running: boolean;
  scores: ChannelScore[];
  current: number | null;
  hover: number | null;
  radioWidth: number;
  radioSideband?: 'upper' | 'lower';
  axis: number[];
}) {
  const segs = useMemo(() => segmentsFor(band, axis), [band, axis]);
  const x = useMemo(() => makeScale(segs), [segs]);
  const axisChannels = axis;
  const scoreOf = new Map(scores.map((sc) => [sc.channel, sc]));
  const ideal = idealChannel(scores, current);
  const sorted = [...networks].sort((a, b) => a.rssi - b.rssi); // weakest first, strongest on top
  const labelled = new Set([...networks].sort((a, b) => b.rssi - a.rssi).slice(0, 10).map((n) => n.bssid));
  const floor = yOf(DBM_MIN);
  // Label positions, nudged upward so names of networks on the same channel don't overlap
  const labelY = new Map<string, number>();
  const placed: Array<{ cx: number; y: number; w: number }> = [];
  for (const n of [...networks].sort((a, b) => b.rssi - a.rssi)) {
    if (!labelled.has(n.bssid)) continue;
    const [lo, hi] = networkSpan(n);
    const cx = (x(lo) + x(hi)) / 2;
    const w = Math.min(n.ssid.length, 18) * 6.2;
    let y = yOf(n.rssi) - 5;
    while (placed.some((p) => Math.abs(p.cx - cx) < (p.w + w) / 2 && Math.abs(p.y - y) < 12)) y -= 12;
    placed.push({ cx, y, w });
    labelY.set(n.bssid, y);
  }

  return (
    <div className="spectrum-chart">
      <svg className="spectrum" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${band} GHz spectrum with ${networks.length} networks`}>
        {[-30, -40, -50, -60, -70, -80, -90].map((d) => (
          <g key={d}>
            <line x1={PAD.l} x2={W - PAD.r} y1={yOf(d)} y2={yOf(d)} className="spectrum-grid" />
            <text x={PAD.l - 6} y={yOf(d) + 4} className="spectrum-axis" textAnchor="end">
              {d}
            </text>
          </g>
        ))}
        {segs.length > 1 &&
          segs.slice(1).map(([a], i) => <line key={i} x1={x(a) - GAP / 2} x2={x(a) - GAP / 2} y1={PAD.t} y2={floor} className="spectrum-break" />)}
        {band === '5' && <rect x={x(5250)} y={PAD.t} width={x(5730) - x(5250)} height={floor - PAD.t} className="spectrum-dfs" />}
        {hover !== null &&
          (() => {
            const [lo, hi] = channelSpan(hover, radioWidth, radioSideband);
            return <rect x={x(lo)} y={PAD.t} width={x(hi) - x(lo)} height={floor - PAD.t} className="spectrum-hover" />;
          })()}
        {axisChannels.map((c) => {
          const sc = scoreOf.get(c);
          const cls = ['spectrum-axis', 'spectrum-ch', sc ? `is-${barTone(sc)}` : 'is-idle', c === current && 'is-current', c === ideal && 'is-ideal', c === hover && 'is-hover']
            .filter(Boolean)
            .join(' ');
          return (
            <text key={c} x={x(channelFreq(c))} y={H - 8.5} textAnchor="middle" className={cls}>
              {c}
            </text>
          );
        })}

        {sorted.map((n) => {
          const [lo, hi] = networkSpan(n);
          const x0 = x(lo);
          const x1 = x(hi);
          const top = yOf(n.rssi);
          const slope = Math.min(10, (x1 - x0) / 5);
          const fade = 1 - n.age / 3;
          const color = colorFor(n.bssid);
          const d = `M${x0},${floor} L${x0 + slope},${top} L${x1 - slope},${top} L${x1},${floor} Z`;
          return (
            <g key={n.bssid} className="spectrum-net" style={{ opacity: fade }}>
              <path d={d} fill={color} fillOpacity={0.16} stroke={color} strokeWidth={1.6} />
              <title>{`${n.ssid} · ch ${n.channel} · ${n.widthMhz} MHz · ${n.rssi} dBm`}</title>
              {labelled.has(n.bssid) && (
                <text x={(x0 + x1) / 2} y={labelY.get(n.bssid) ?? top - 5} className="spectrum-label" textAnchor="middle" fill={color}>
                  {n.ssid.length > 18 ? `${n.ssid.slice(0, 17)}…` : n.ssid}
                </text>
              )}
            </g>
          );
        })}

        {own &&
          (() => {
            const [lo, hi] = channelSpan(own.channel, own.widthMhz, own.sideband);
            return (
              <g>
                <rect x={x(lo)} y={PAD.t} width={x(hi) - x(lo)} height={floor - PAD.t} className="spectrum-own" />
                <text x={(x(lo) + x(hi)) / 2} y={PAD.t + 13} className="spectrum-own-label" textAnchor="middle">
                  You · ch {own.channel}
                </text>
              </g>
            );
          })()}
        <line x1={PAD.l} x2={W - PAD.r} y1={floor} y2={floor} className="spectrum-baseline" />
      </svg>
      {empty && <div className="spectrum-empty">{running ? 'Waiting for the first scan…' : 'Press Start to scan.'}</div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Channel bars
// ---------------------------------------------------------------------------

/** The single recommended channel: the current one if it's already among the best, else the top scorer. */
function idealChannel(scores: ChannelScore[], current: number | null): number | null {
  if (!scores.length) return null;
  if (current !== null && scores.find((sc) => sc.channel === current)?.best) return current;
  return [...scores].sort((p, q) => p.adjusted - q.adjusted)[0].channel;
}

function barTone(s: ChannelScore | undefined) {
  return !s ? 'idle' : s.best ? 'best' : s.good ? 'good' : s.level > 0.6 ? 'busy' : 'fair';
}

/**
 * One row of channel bars on the same frequency scale as the chart above, so each bar sits
 * directly under its channel label on the chart's axis.
 */
function ChannelStrip({
  band,
  state,
  candidates,
  current,
  unavailableReason,
  onHover,
  axis,
}: {
  axis: number[];
  band: Band;
  state: BandState;
  candidates: number[];
  current: number | null;
  /** e.g. "40 MHz upper with country code SG" — shown on channels the driver doesn't offer */
  unavailableReason: string;
  onHover: (channel: number | null) => void;
}) {
  const x = useMemo(() => makeScale(segmentsFor(band, axis)), [band, axis]);
  const allowed = new Set(candidates);
  const ideal = idealChannel(state.scores, current);
  const byChannel = new Map(state.scores.map((sc) => [sc.channel, sc]));
  // Bar width from the axis label spacing (20 MHz = 4 channel numbers)
  const step = Math.min(...axis.slice(1).map((c, i) => x(channelFreq(c)) - x(channelFreq(axis[i]))).filter((d) => d > 1), 60);
  const barW = Math.min(step * 0.7, 46);
  return (
    <div className="channel-strip" role="list" aria-label={`${band} GHz channel quality`} onMouseLeave={() => onHover(null)}>
      <span className="channel-strip-band" style={{ width: `${((PAD.l - 6) / W) * 100}%` }}>
        {band}
        <small>GHz</small>
      </span>
      {axis.map((ch) => {
        const left = `${((x(channelFreq(ch)) - barW / 2) / W) * 100}%`;
        const width = `${(barW / W) * 100}%`;
        if (!allowed.has(ch)) {
          const why = `Channel ${ch}: not available — the radio driver doesn't allow it at ${unavailableReason}`;
          return (
            <div key={ch} className="channel-bar channel-bar--na" style={{ left, width }} role="listitem" aria-label={why} title={why}>
              <div className="channel-bar-track">
                <div className="channel-bar-fill" style={{ height: '100%' }} />
              </div>
              <span className="channel-bar-tag">n/a</span>
            </div>
          );
        }
        return (
          <ChannelBar
            key={ch}
            channel={ch}
            band={band}
            score={byChannel.get(ch)}
            current={ch === current}
            ideal={ch === ideal}
            left={left}
            width={width}
            onHover={onHover}
          />
        );
      })}
    </div>
  );
}

/** Height change (in % of the track) above which a move counts as drastic. */
const DRASTIC_DELTA = 25;

/**
 * A single animated bar. Big jumps launch fast and settle quickly (strong ease-out); small
 * changes ease in to half speed and ease back out (ease-in-out), so the row feels alive
 * without twitching.
 */
function ChannelBar({
  channel,
  band,
  score,
  current,
  ideal,
  left,
  width,
  onHover,
}: {
  channel: number;
  band: Band;
  score: ChannelScore | undefined;
  current: boolean;
  ideal: boolean;
  left: string;
  width: string;
  onHover: (channel: number | null) => void;
}) {
  const height = score ? 12 + (1 - score.level) * 88 : 10;
  // Pick the motion once per value change and keep it until the next change (safe with
  // re-renders from the countdown and with React StrictMode's double render).
  const anim = useRef<{ to: number; motion: Record<string, string> }>({ to: height, motion: {} });
  if (anim.current.to !== height) {
    const delta = Math.abs(height - anim.current.to);
    anim.current = {
      to: height,
      motion:
        delta >= DRASTIC_DELTA
          ? { '--bar-dur': '650ms', '--bar-ease': 'cubic-bezier(0.12, 0.9, 0.25, 1)' }
          : { '--bar-dur': `${Math.round(320 + delta * 8)}ms`, '--bar-ease': 'cubic-bezier(0.45, 0, 0.55, 1)' },
    };
  }
  const motion = anim.current.motion;

  const tone = barTone(score);
  const label = score
    ? `Channel ${channel}: ${ideal ? 'ideal, ' : ''}${tone}, ${score.networks} overlapping network${score.networks === 1 ? '' : 's'}${score.strongest !== null ? `, strongest ${score.strongest} dBm` : ''}${score.dfs ? ', DFS' : ''}`
    : `Channel ${channel}: not scanned yet`;
  return (
    <div
      className={`channel-bar channel-bar--${tone}${current ? ' is-current' : ''}${ideal ? ' is-ideal' : ''}`}
      style={{ left, width }}
      role="listitem"
      tabIndex={0}
      aria-label={label}
      title={label}
      onMouseEnter={() => onHover(channel)}
      onFocus={() => onHover(channel)}
      onBlur={() => onHover(null)}
    >
      <div className="channel-bar-track">
        <div className="channel-bar-fill" style={{ height: `${height}%`, ...motion } as CSSProperties} />
      </div>
      <span className="channel-bar-tag">{current ? 'now' : ideal ? 'ideal' : isDfs(channel) && band === '5' ? 'DFS' : ''}</span>
    </div>
  );
}

function ChannelRecommendation({
  band,
  radio,
  state,
  current,
  onSwitch,
}: {
  band: Band;
  radio: RadioInfo;
  state: BandState;
  current: number | null;
  onSwitch: (channel: number) => void;
}) {
  const scored = state.scores.length > 0;
  const idealCh = idealChannel(state.scores, current);
  const best = idealCh !== null ? state.scores.find((sc) => sc.channel === idealCh) ?? null : null;
  const onBest = Boolean(current !== null && idealCh === current);
  const autoMode = radio.channel === '0' || !radio.channel;

  return (
    <div className="channel-rec">
      <div className="channel-rec-text">
        <strong>{band} GHz</strong>
        <span className="faint">
          {' '}
          · {radio.bandwidth ?? 20} MHz{band === '2.4' && radio.bandwidth === 40 ? ` ${radio.sideband ?? ''}` : ''} · {autoMode ? 'Auto' : 'Fixed'}
          {current ? `, on ${current}` : ''}
        </span>
        {state.failed && (
          <>
            {' '}
            <Badge tone="warning">Last scan failed</Badge>
          </>
        )}
        <div className="channel-rec-line">
          {!scored ? (
            <span className="faint">No data yet.</span>
          ) : onBest ? (
            <span className="status--success">Channel {current} is already one of the clearest.</span>
          ) : best ? (
            <span>
              Best now: <strong>channel {best.channel}</strong>
              <span className="faint">
                {' '}
                ({best.networks} overlapping{best.dfs ? ', DFS' : ''})
              </span>
            </span>
          ) : null}
        </div>
      </div>
      {scored && !onBest && best && (
        <Button size="sm" onClick={() => onSwitch(best.channel)}>
          Switch to {best.channel}
        </Button>
      )}
    </div>
  );
}
