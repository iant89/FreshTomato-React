/**
 * Wi-Fi spectrum analysis from Broadcom `wl scanresults`.
 *
 * Broadcom radios don't expose raw RF energy, so this models occupancy the way Wi-Fi analyzer
 * apps do: every network occupies a frequency span (its channel width) with a strength (RSSI).
 * Candidate channels are scored by how much of their span is covered by other networks,
 * weighted by signal strength.
 */

export type Band = '2.4' | '5';

export interface ScanNetwork {
  ssid: string;
  bssid: string;
  /** Primary (control) channel */
  channel: number;
  widthMhz: number;
  /** 40 MHz sideband when known (2.4 GHz "6u"/"6l" style chanspecs) */
  sideband?: 'upper' | 'lower';
  rssi: number;
  noise?: number;
  /** Signal-to-noise ratio in dB (from the scan, or RSSI − noise) */
  snr?: number;
  /** e.g. "WPA2-PSK", "WPA2/WPA3", "Open", "WEP" */
  security?: string;
  /** 802.11 protocols advertised, e.g. ["b", "g", "n"] */
  protocols?: string[];
  band: Band;
}

// ---------------------------------------------------------------------------
// Frequencies and spans
// ---------------------------------------------------------------------------

export function channelFreq(channel: number): number {
  if (channel === 14) return 2484;
  if (channel >= 1 && channel <= 13) return 2407 + 5 * channel;
  return 5000 + 5 * channel;
}

export function bandOf(channel: number): Band {
  return channel <= 14 ? '2.4' : '5';
}

/** 5 GHz channels that require radar detection (DFS) in most regions */
export function isDfs(channel: number): boolean {
  return channel >= 52 && channel <= 144;
}

/** Frequency span [lo, hi] in MHz occupied by a channel at a width. */
export function channelSpan(channel: number, widthMhz: number, sideband?: 'upper' | 'lower'): [number, number] {
  const f = channelFreq(channel);
  if (widthMhz <= 20) return [f - 10, f + 10];
  if (bandOf(channel) === '2.4') {
    // 40 MHz on 2.4 GHz: secondary channel 4 channels (20 MHz) above or below
    const sb = sideband ?? (channel <= 4 ? 'lower' : channel >= 10 ? 'upper' : channel <= 7 ? 'lower' : 'upper');
    return sb === 'upper' ? [f - 30, f + 10] : [f - 10, f + 30];
  }
  // 5 GHz: channels bond in fixed, aligned blocks
  const base = channel >= 149 ? 149 : 36;
  const step = widthMhz / 5; // channels per block: 40 MHz → 8, 80 → 16, 160 → 32
  const blockStart = base + Math.floor((channel - base) / step) * step;
  const lo = channelFreq(blockStart) - 10;
  return [lo, lo + widthMhz];
}

export function networkSpan(n: ScanNetwork): [number, number] {
  return channelSpan(n.channel, n.widthMhz, n.sideband);
}

/** Center channel of a network's whole span (equals the control channel at 20 MHz). */
export function centerChannel(n: ScanNetwork): number {
  const [lo, hi] = networkSpan(n);
  const mid = (lo + hi) / 2;
  return n.band === '2.4' ? Math.round((mid - 2407) / 5) : Math.round((mid - 5000) / 5);
}

// ---------------------------------------------------------------------------
// Parsing `wl scanresults`
// ---------------------------------------------------------------------------

/**
 * Parses Broadcom `wl scanresults`. Each network starts with an `SSID: "…"` line; relevant
 * fields: `RSSI: -45 dBm`, `noise: -92 dBm`, `Channel: 6` / `Primary channel: 6`,
 * `BSSID: aa:bb:…`, and `Chanspec: 5GHz channel 42 80MHz (0xe02a)` (or `36/80`, `6u`).
 * Hidden networks are kept as "(hidden)" — they still use airtime.
 */
export function parseScanResults(output: string): ScanNetwork[] {
  const out: ScanNetwork[] = [];
  type Draft = Partial<ScanNetwork> & {
    maxWidth?: number;
    privacy?: boolean;
    wpa?: boolean;
    rsn?: boolean;
    akm: string[];
    rates: number[];
    ht?: boolean;
    vht?: boolean;
    he?: boolean;
    section?: 'wpa' | 'rsn' | null;
  };
  const fresh = (): Draft => ({ akm: [], rates: [] });
  let cur: Draft = fresh();

  const securityOf = (d: Draft): string => {
    const akm = d.akm.join(' ').toUpperCase();
    const sae = /SAE|WPA3/.test(akm);
    const psk = /PSK/.test(akm);
    const ent = /802\.?1X|UNSPECIFIED|EAP/.test(akm) && !psk;
    if (d.rsn || d.wpa) {
      let base: string;
      if (sae && psk) base = 'WPA2/WPA3';
      else if (sae) base = 'WPA3';
      else if (d.rsn && d.wpa) base = 'WPA/WPA2';
      else if (d.rsn) base = 'WPA2';
      else base = 'WPA';
      return `${base}-${ent ? 'Enterprise' : sae && !psk ? 'SAE' : 'PSK'}`;
    }
    return d.privacy ? 'WEP' : 'Open';
  };
  const protocolsOf = (d: Draft, band: Band): string[] => {
    const p: string[] = [];
    if (band === '2.4') {
      if (d.rates.some((r) => [1, 2, 5.5, 11].includes(r))) p.push('b');
      if (d.rates.some((r) => r >= 6 && ![11].includes(r)) || d.rates.length === 0) p.push('g');
    } else {
      p.push('a');
    }
    if (d.ht) p.push('n');
    if (d.vht) p.push('ac');
    if (d.he) p.push('ax');
    return p;
  };
  const flush = () => {
    if (cur.bssid && cur.channel) {
      const band = bandOf(cur.channel);
      out.push({
        ssid: cur.ssid || '(hidden)',
        bssid: cur.bssid,
        channel: cur.channel,
        widthMhz: cur.maxWidth ?? 20,
        sideband: cur.sideband,
        rssi: cur.rssi ?? -90,
        noise: cur.noise,
        snr: cur.snr ?? (cur.rssi !== undefined && cur.noise !== undefined ? cur.rssi - cur.noise : undefined),
        security: securityOf(cur),
        protocols: protocolsOf(cur, band),
        band,
      });
    }
    cur = fresh();
  };
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    const ssid = line.match(/^SSID:\s*"(.*)"\s*$/);
    if (ssid) {
      flush();
      cur.ssid = ssid[1];
      continue;
    }
    const bssid = line.match(/BSSID:\s*([0-9A-Fa-f:]{17})/);
    if (bssid) cur.bssid = bssid[1].toUpperCase();
    if (/Capability:.*\bPrivacy\b/i.test(line)) cur.privacy = true;
    const rssi = line.match(/RSSI:\s*(-?\d+)/);
    if (rssi) cur.rssi = Number(rssi[1]);
    const noise = line.match(/noise:\s*(-?\d+)/i);
    if (noise) cur.noise = Number(noise[1]);
    const snr = line.match(/SNR:\s*(-?\d+)/);
    if (snr) cur.snr = Number(snr[1]);
    const ch = line.match(/^(?:Primary channel|.*\bChannel):\s*(\d+)/i);
    if (ch && !/Chanspec/i.test(line)) cur.channel = cur.channel ?? Number(ch[1]);
    const spec = line.match(/Chanspec:\s*[\d.]+\s*GHz\s+channel\s+(\d+)([ul])?(?:\/(\d+))?\s+(\d+)\s*MHz/i);
    if (spec) {
      const width = Number(spec[4]) || (spec[3] ? Number(spec[3]) : 20);
      if (!cur.maxWidth || width > cur.maxWidth) cur.maxWidth = width;
      if (spec[2]) cur.sideband = spec[2] === 'u' ? 'upper' : 'lower';
      if (!cur.channel && (spec[2] || spec[3] || width === 20)) cur.channel = Number(spec[1]);
    }
    const rates = line.match(/Supported Rates:\s*\[([^\]]*)\]/i);
    if (rates) cur.rates.push(...rates[1].split(/\s+/).map((r) => parseFloat(r)).filter((r) => !Number.isNaN(r)));
    if (/^HT Capable/i.test(line)) cur.ht = true;
    if (/^VHT Capable/i.test(line)) cur.vht = true;
    if (/^HE Capable/i.test(line)) cur.he = true;
    if (/^RSN\b/i.test(line)) {
      cur.rsn = true;
      cur.section = 'rsn';
    } else if (/^WPA\b/i.test(line)) {
      cur.wpa = true;
      cur.section = 'wpa';
    }
    const akm = line.match(/AKM Suites\(\d+\):\s*(.*)$/i);
    if (akm) cur.akm.push(akm[1]);
  }
  flush();
  return out;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

export interface ChannelScore {
  channel: number;
  /** Raw interference score (≈ number of strong networks overlapping) */
  score: number;
  /** score with preferences applied (1/6/11, DFS); used for ranking */
  adjusted: number;
  /** 0–1, for bar height */
  level: number;
  networks: number;
  strongest: number | null;
  dfs: boolean;
  best: boolean;
  good: boolean;
}

/** Signal strength weight: −95 dBm → 0, −45 dBm or stronger → 1 */
function strength(rssi: number): number {
  const s = Math.min(1, Math.max(0, (rssi + 95) / 50));
  return Math.pow(s, 1.5);
}

export function scoreChannels(
  networks: ScanNetwork[],
  candidates: number[],
  opts: { widthMhz: number; sideband?: 'upper' | 'lower'; band: Band }
): ChannelScore[] {
  const scores = candidates.map((channel) => {
    const [lo, hi] = channelSpan(channel, opts.widthMhz, opts.sideband);
    let score = 0;
    let count = 0;
    let strongest: number | null = null;
    for (const n of networks) {
      if (n.band !== opts.band) continue;
      const [a, b] = networkSpan(n);
      const overlap = Math.min(hi, b) - Math.max(lo, a);
      if (overlap <= 0) continue;
      const frac = Math.min(1, overlap / (hi - lo));
      // On 2.4 GHz, partial overlap is worse than sharing a channel: radios can't coordinate airtime
      const partialPenalty = opts.band === '2.4' && frac < 0.99 ? 1.3 : 1;
      score += frac * strength(n.rssi) * partialPenalty;
      count++;
      strongest = strongest === null ? n.rssi : Math.max(strongest, n.rssi);
    }
    const dfs = opts.band === '5' && isDfs(channel);
    const preferred = opts.band === '2.4' ? [1, 6, 11].includes(channel) : !dfs;
    const adjusted = score + (preferred ? 0 : opts.band === '2.4' ? 0.15 : 0.1);
    return { channel, score, adjusted, networks: count, strongest, dfs, level: 0, best: false, good: false };
  });

  const max = Math.max(1, ...scores.map((s) => s.score));
  const min = Math.min(...scores.map((s) => s.adjusted));
  for (const s of scores) {
    s.level = s.score / max;
    s.best = s.adjusted <= min + 0.02;
    s.good = !s.best && s.adjusted <= min + 0.2;
  }
  return scores;
}

// ---------------------------------------------------------------------------
// Smoothing across scans
// ---------------------------------------------------------------------------

export interface TrackedNetwork extends ScanNetwork {
  /** Scans since this BSSID was last heard */
  age: number;
  /** Time (ms since epoch) this BSSID was last heard */
  lastSeen: number;
}

/**
 * Merges a new scan into the tracked set: RSSI is averaged (EMA) so bars don't jump, and
 * networks are kept for a few scans after they disappear, fading out.
 */
export function mergeScan(prev: Map<string, TrackedNetwork>, scan: ScanNetwork[], band: Band, maxAge = 3, now = Date.now()): Map<string, TrackedNetwork> {
  const next = new Map<string, TrackedNetwork>();
  const seen = new Set<string>();
  for (const n of scan) {
    if (n.band !== band) continue;
    seen.add(n.bssid);
    const old = prev.get(n.bssid);
    next.set(n.bssid, { ...n, rssi: old ? Math.round(old.rssi * 0.5 + n.rssi * 0.5) : n.rssi, age: 0, lastSeen: now });
  }
  for (const [k, old] of prev) {
    if (seen.has(k) || old.band !== band) continue;
    if (old.age + 1 < maxAge) next.set(k, { ...old, age: old.age + 1, rssi: old.rssi - 3 });
  }
  return next;
}

/**
 * Long-lived list of every network seen (for the network table). Keeps the latest reading
 * per BSSID and drops entries not heard for `keepMs` (default 10 minutes).
 */
export function updateSeen(prev: Map<string, TrackedNetwork>, scan: ScanNetwork[], band: Band, now = Date.now(), keepMs = 10 * 60_000): Map<string, TrackedNetwork> {
  const next = new Map<string, TrackedNetwork>();
  for (const [k, v] of prev) if (now - v.lastSeen <= keepMs) next.set(k, v);
  for (const n of scan) if (n.band === band) next.set(n.bssid, { ...n, age: 0, lastSeen: now });
  return next;
}
