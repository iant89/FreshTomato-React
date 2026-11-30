/**
 * Capture utility core — connects to a REAL FreshTomato router and records
 * everything needed to simulate it:
 *
 *  • one-time static material: hardware info, every NVRAM variable, radio
 *    inventory, LED/GPIO ("lights") keys, SSH motd, cpuinfo, raw /status-data.jsx,
 *    and the verbatim HTML of every admin page (all embedded data preserved);
 *  • a constant sample stream: CPU, memory, temps, WAN link/counters, live radio
 *    stats, clients with RSSI, port states, and periodic Wi-Fi scans of every radio.
 *
 * The recording exports to JSON and converts into a SimConfig that replays the
 * captured data (sequence mode) or fits fluctuation ranges around it (walk mode).
 */
import { FreshTomatoClient, type AccessRule, type RadioInfo, type RouterInfo, type SystemSnapshot } from '../../src/lib/freshtomato-client';
import { metricAt } from '../shared/fluctuation';
import { defaultConfig } from '../shared/defaults';
import type {
  CaptureRecording,
  CaptureSample,
  CaptureStatic,
  FluctSpec,
  SimConfig,
  SimRadio,
} from '../shared/types';

// --------------------------------------------------------------------- pages

/** Admin pages of the classic FreshTomato UI. 404s are skipped; links found in
 *  fetched pages are followed too, so whatever the build serves gets recorded. */
export const CAPTURE_PAGES = [
  'admin-access.asp',
  'tomato.asp',
  'status-overview.asp',
  'status-devlist.asp',
  'status-logs.asp',
  'status-speed.asp',
  'basic-network.asp',
  'basic-static.asp',
  'basic-ddns.asp',
  'basic-ident.asp',
  'advanced-wireless.asp',
  'advanced-vlan.asp',
  'advanced-routing.asp',
  'advanced-access.asp',
  'advanced-qos.asp',
  'advanced-firewall.asp',
  'advanced-nat.asp',
  'advanced-portfwd.asp',
  'advanced-sched.asp',
  'advanced-ctf.asp',
  'admin-admin.asp',
  'admin-iptraffic.asp',
  'admin-jffs2.asp',
  'admin-cifs.asp',
  'admin-config.asp',
  'admin-scripts.asp',
  'admin-buttons.asp',
];

const MAX_PAGES = 60;

/** Shell-captured files ("copy all embedded data"): motd, cpuinfo, LED listings … */
const CAPTURE_FILES: Record<string, string> = {
  '/etc/motd': 'cat /etc/motd',
  '/etc/issue': 'cat /etc/issue',
  '/etc/issue.net': 'cat /etc/issue.net',
  '/etc/banner': 'cat /etc/banner',
  '/etc/hosts': 'cat /etc/hosts',
  '/proc/cpuinfo': 'cat /proc/cpuinfo',
  '/sys/class/leds': 'ls /sys/class/leds',
  '/proc/gpio': 'cat /proc/gpio',
};

const LED_KEY_RE = /led|gpio|bright/i;

type CaptureNeighbor = NonNullable<CaptureSample['neighbors']>[number];

// ------------------------------------------------------------------- helpers

export function parseDurationText(text: string | null | undefined): number | null {
  if (!text || text === '-') return null;
  let sec = 0;
  const days = text.match(/(\d+)\s*days?/i);
  if (days) sec += Number(days[1]) * 86400;
  const hms = text.match(/(\d+):(\d+)(?::(\d+))?/);
  if (hms) sec += Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3] ?? 0);
  return sec || null;
}

function downsample(values: number[], cap = 1440): number[] {
  if (values.length <= cap) return values;
  const out: number[] = [];
  const step = values.length / cap;
  for (let i = 0; i < cap; i++) out.push(values[Math.floor(i * step)]);
  return out;
}

function stats(values: number[]): { min: number; max: number; median: number } | null {
  const v = values.filter((x) => Number.isFinite(x));
  if (!v.length) return null;
  const sorted = [...v].sort((a, b) => a - b);
  return {
    min: sorted[0],
    max: sorted[sorted.length - 1],
    median: sorted[Math.floor(sorted.length / 2)],
  };
}

let seedCounter = 1;
function makeSpec(values: number[], intervalSec: number, mode: 'sequence' | 'fit', fallback: number): FluctSpec {
  const s = stats(values);
  const seed = seedCounter++ * 7919;
  if (!s) {
    return { base: fallback, min: fallback, max: fallback, mode: 'constant', amplitude: 0, periodSec: 60, jitter: 0, seed };
  }
  if (mode === 'sequence') {
    return {
      base: s.median,
      min: s.min,
      max: s.max,
      mode: 'sequence',
      amplitude: 0,
      periodSec: Math.max(1, intervalSec),
      jitter: 0,
      seed,
      values: downsample(values),
    };
  }
  const spread = Math.max(0.001, (s.max - s.min) / 2);
  return {
    base: s.median,
    min: s.min,
    max: s.max,
    mode: 'walk',
    amplitude: spread,
    periodSec: 120,
    jitter: spread / 10,
    seed,
  };
}

// -------------------------------------------------------------- static capture

async function capturePages(client: FreshTomatoClient): Promise<Record<string, string>> {
  const pages: Record<string, string> = {};
  const queue = [...CAPTURE_PAGES];
  const seen = new Set<string>();
  while (queue.length && seen.size < MAX_PAGES) {
    const path = queue.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    try {
      const html = await client.fetchPage(path.startsWith('/') ? path : `/${path}`);
      if (html && /<html|<!DOCTYPE/i.test(html)) {
        pages[path] = html;
        // Follow admin-page links so build-specific pages get captured too
        for (const m of html.matchAll(/href=["']([^"'?#]+\.asp)/gi)) {
          const next = m[1].split('/').pop()!;
          if (!seen.has(next)) queue.push(next);
        }
      }
    } catch {
      // page not present on this build — skip
    }
  }
  return pages;
}

export async function captureStatic(client: FreshTomatoClient): Promise<CaptureStatic> {
  const hardware: RouterInfo = await client.getRouterInfo();
  const [radios, rules, lan, bandSteering] = await Promise.all([
    client.listRadios(),
    client.listAccessRules(),
    client.getLanConfig(),
    client.getBandSteering().catch(() => null),
  ]);

  const statusDataRaw = await client.fetchPage('/status-data.jsx', { withHttpId: true }).catch(() => '');
  const status = await client.getStatusData().catch(() => null);
  const { entries } = await client.exportNvram();

  // Files + LED/GPIO + extras via shell (best-effort — builds differ)
  const files: Record<string, string> = {};
  for (const [path, cmd] of Object.entries(CAPTURE_FILES)) {
    try {
      const out = (await client.runShell(cmd)).output;
      if (out && !/not found/i.test(out)) files[path] = out;
    } catch {
      /* not available on this build */
    }
  }
  try {
    const uname = (await client.runShell('uname -a')).output;
    if (uname) files['/proc/version'] = uname;
    const banner = (await client.runShell('cat /etc/banner')).output;
    if (banner) files['/etc/banner'] = banner;
    const motd = files['/etc/motd'] ?? '';
    if (!motd) {
      const sshd = (await client.runShell('cat /etc/sshd_motd')).output;
      if (sshd) files['/etc/motd'] = sshd;
    }
  } catch {
    /* optional */
  }

  const ledNvram: Record<string, string> = {};
  for (const [k, v] of Object.entries(entries)) {
    if (LED_KEY_RE.test(k)) ledNvram[k] = v;
  }

  return {
    hardware: {
      model: hardware.model,
      routerName: hardware.routerName,
      firmware: hardware.firmware,
      firmwareDate: hardware.firmwareDate,
      lanMac: hardware.lanMac,
      nvramUsedBytes: hardware.nvramUsedBytes,
      nvramFreeBytes: hardware.nvramFreeBytes,
    },
    cpu: {
      model: status?.cpu.model ?? null,
      clock: status?.cpu.clock ?? null,
      cfeVersion: status?.cfeVersion ?? null,
    },
    nvram: entries,
    radios: radios.map((r: RadioInfo) => ({
      nvramPrefix: r.nvramPrefix,
      ifname: r.ifname,
      band: r.band,
      ssid: r.ssid,
      mode: r.mode,
      channel: r.channel,
      securityMode: r.securityMode,
      wpaKey: r.wpaKey,
      bandwidth: r.bandwidth,
      isVirtual: r.isVirtual,
      enabled: r.enabled,
    })),
    bandSteering,
    lan: {
      ipaddr: lan.ipaddr,
      netmask: lan.netmask,
      dhcpEnabled: lan.dhcpEnabled,
      dhcpStart: lan.dhcpStart,
      dhcpEnd: lan.dhcpEnd,
      leaseMinutes: lan.leaseMinutes,
    },
    rules: rules.map((r: AccessRule) => ({
      slot: r.slot,
      enabled: r.enabled,
      startMinutes: r.startMinutes,
      endMinutes: r.endMinutes,
      daysMask: r.daysMask,
      targets: r.target.split('>').filter(Boolean),
      description: r.description,
      raw: r.raw,
    })),
    statusDataRaw,
    pages: await capturePages(client),
    files,
    ledNvram,
  };
}

// ------------------------------------------------------------- sample stream

export interface CaptureOptions {
  baseUrl: string;
  username: string;
  password: string;
  /** Seconds between samples */
  intervalSec: number;
  /** Seconds between Wi-Fi scans of every radio (0 = never after the first) */
  scanEverySec: number;
}

interface Ticks {
  total: number;
  idle: number;
  at: number;
}

export class CaptureRecorder {
  recording: CaptureRecording | null = null;
  running = false;
  error: string | null = null;
  private client: FreshTomatoClient | null = null;
  private opts: CaptureOptions | null = null;
  private ticks: Ticks | null = null;
  private lastScanAt = 0;
  private failures = 0;
  private stopped = false;

  async start(opts: CaptureOptions): Promise<void> {
    if (this.running) throw new Error('capture already running');
    this.opts = opts;
    this.error = null;
    this.stopped = false;
    this.failures = 0;
    this.ticks = null;
    this.client = new FreshTomatoClient({
      baseUrl: opts.baseUrl,
      username: opts.username,
      password: opts.password,
      timeoutMs: 20_000,
    });
    this.running = true;
    this.recording = {
      version: 1,
      startedAt: Date.now(),
      endedAt: null,
      intervalSec: opts.intervalSec,
      source: { baseUrl: opts.baseUrl, username: opts.username },
      static: await captureStatic(this.client),
      samples: [],
    };
    void this.loop();
  }

  stop(): void {
    this.stopped = true;
    this.running = false;
    if (this.recording) this.recording.endedAt = Date.now();
  }

  private async loop(): Promise<void> {
    while (!this.stopped) {
      try {
        await this.tick();
        this.failures = 0;
      } catch (err) {
        this.failures++;
        this.error = (err as Error).message;
        if (this.failures >= 5) {
          this.stop();
          this.error = `capture stopped after 5 failed samples: ${this.error}`;
          return;
        }
      }
      await new Promise((r) => setTimeout(r, Math.max(1, (this.opts?.intervalSec ?? 5)) * 1000));
    }
  }

  private async tick(): Promise<void> {
    const client = this.client!;
    const rec = this.recording!;
    const snap: SystemSnapshot = await client.getSystemSnapshot();

    // CPU % from tick deltas
    let cpuPercent: number | null = null;
    const now = Date.now();
    if (snap.cpuTicks && this.ticks) {
      const dTotal = snap.cpuTicks.total - this.ticks.total;
      const dIdle = snap.cpuTicks.idle - this.ticks.idle;
      if (dTotal > 0) cpuPercent = Math.max(0, Math.min(100, 100 * (1 - dIdle / dTotal)));
    }
    if (snap.cpuTicks) this.ticks = { total: snap.cpuTicks.total, idle: snap.cpuTicks.idle, at: now };

    const devices = await client.listDevices();
    const assocs = await client.listWirelessClients();
    const assocByMac = new Map(assocs.map((a) => [a.mac.toUpperCase(), a]));

    // Wi-Fi scans on their own cadence (each scan pauses the radio briefly)
    let neighbors: CaptureSample['neighbors'];
    const scanDue = this.opts!.scanEverySec > 0 && now - this.lastScanAt >= this.opts!.scanEverySec * 1000;
    if (this.lastScanAt === 0 || scanDue) {
      this.lastScanAt = now;
      neighbors = [];
      for (const radio of rec.static.radios.filter((r) => !r.isVirtual)) {
        try {
          const nets = await client.scanSpectrum(radio.ifname, 2);
          for (const n of nets) {
            neighbors.push({
              ssid: n.ssid,
              bssid: n.bssid,
              channel: n.channel,
              widthMhz: n.widthMhz,
              rssi: n.rssi,
              security: n.security,
              protocols: n.protocols,
              band: n.band,
            });
          }
        } catch {
          /* radio unavailable */
        }
      }
    }

    const memTotal = snap.memory.totalKb || 1;
    const usedKb = snap.memory.totalKb - snap.memory.freeKb - snap.memory.buffersKb - snap.memory.cachedKb;

    rec.samples.push({
      t: now,
      uptimeSec: snap.uptimeSeconds,
      cpuPercent,
      memUsedPercent: Math.max(0, Math.min(100, (usedKb / memTotal) * 100)),
      loadAvg: snap.loadAverage,
      temperatureC: snap.temperatureC,
      radioTemps: snap.radioTemps ?? [],
      wan: {
        up: snap.internetReachable ?? snap.status?.wan.up ?? null,
        ipaddr: snap.wan.ipaddr,
        uptimeSec: snap.status?.wan.uptime ? parseDurationText(snap.status.wan.uptime) : null,
        leaseRemainingSec: snap.status?.wan.lease ? parseDurationText(snap.status.wan.lease) : null,
        dns: snap.wan.dns,
        rxBytes: snap.wanRxBytes,
        txBytes: snap.wanTxBytes,
      },
      radios: (snap.status?.radios ?? []).map((r) => ({
        nvramPrefix: rec.static.radios.filter((x) => !x.isVirtual)[r.index]?.nvramPrefix ?? `wl${r.index}`,
        enabled: r.enabled,
        channel: r.channel,
        rateMbps: r.rateMbps,
        widthMhz: r.widthMhz,
        noiseDbm: r.noiseDbm,
        interference: r.interference,
      })),
      clients: devices.map((d) => {
        const a = assocByMac.get(d.mac.toUpperCase());
        return {
          mac: d.mac,
          ip: d.ip,
          hostname: d.hostname,
          iface: a?.ifname ?? d.iface,
          online: d.online ?? false,
          isBlocked: d.isBlocked,
          rssi: a?.rssi,
        };
      }),
      ports: (snap.status?.ports ?? []).map((p) => ({ port: p.port, state: p.state })),
      ...(neighbors ? { neighbors } : {}),
    });
  }
}

// ------------------------------------------------------- recording → SimConfig

const OWNED_KEY_RE =
  /^(t_model_name|t_model_id|model|router_name|os_name|os_version|os_date|lan_hwaddr|et0macaddr|lan_ipaddr|lan_netmask|lan_proto|dhcpd_startip|dhcpd_endip|dhcpd_static|dhcp_start|dhcp_num|dhcp_lease|wan_proto|wan_ipaddr|wan_netmask|wan_gateway|wan_gateway_get|wan_dns|wan_dns_auto|wan_get_dns|wan_iface|wan_ifname|wan_ppp_username|wan_ppp_passwd|wan_sta|mwan_num|vlan\d+ports|lan_ifnames|wan_ifnames|wl_ifnames|wl_bsteering|wl\d+(\.\d+)?_(ifname|ssid|nband|mode|channel|security_mode|wpa_psk|nbw_cap|nctrlsb|radio|crypto|bw)|rrule\d+)$/;

/** Convert a recording into a SimConfig that reproduces the source router. */
export function recordingToSimConfig(recording: CaptureRecording, mode: 'sequence' | 'fit'): SimConfig {
  seedCounter = 1;
  const cfg = defaultConfig();
  const st = recording.static;
  const samples = recording.samples;
  const intervalSec = recording.intervalSec || 5;

  // ---- system / hardware -------------------------------------------------
  cfg.system.model = st.hardware.model;
  cfg.system.routerName = st.hardware.routerName;
  cfg.system.firmware = st.hardware.firmware || cfg.system.firmware;
  cfg.system.firmwareDate = st.hardware.firmwareDate || cfg.system.firmwareDate;
  cfg.system.lanMac = st.hardware.lanMac || cfg.system.lanMac;
  cfg.system.nvramSizeBytes = st.hardware.nvramFreeBytes
    ? (st.hardware.nvramUsedBytes ?? 0) + st.hardware.nvramFreeBytes
    : cfg.system.nvramSizeBytes;
  const last = samples[samples.length - 1];
  if (last) cfg.system.initialUptimeSec = Math.max(1, Math.floor(last.uptimeSec));

  const cpuSeries = samples.map((s) => s.cpuPercent).filter((x): x is number => x !== null);
  cfg.system.cpuPercent = makeSpec(cpuSeries, intervalSec, mode, cfg.system.cpuPercent.base);
  cfg.system.memUsedPercent = makeSpec(samples.map((s) => s.memUsedPercent), intervalSec, mode, cfg.system.memUsedPercent.base);
  const tempSeries = samples
    .map((s) => s.temperatureC ?? (s.radioTemps.reduce((a, r) => a + r.celsius, 0) / (s.radioTemps.length || 1) || null))
    .filter((x): x is number => x !== null);
  cfg.system.tempC = makeSpec(tempSeries, intervalSec, mode, cfg.system.tempC.base);
  const loads = samples.map((s) => s.loadAvg[0]).filter((x) => Number.isFinite(x));
  if (loads.length) cfg.system.loadBase = Number((loads.reduce((a, b) => a + b, 0) / loads.length).toFixed(2));

  // ---- WAN ---------------------------------------------------------------
  const wan = st.nvram;
  cfg.wan.proto = wan.wan_proto || cfg.wan.proto;
  cfg.wan.ipaddr = wan.wan_ipaddr || cfg.wan.ipaddr;
  cfg.wan.netmask = wan.wan_netmask || cfg.wan.netmask;
  cfg.wan.gateway = wan.wan_gateway_get || wan.wan_gateway || cfg.wan.gateway;
  cfg.wan.dns = (wan.wan_get_dns || wan.wan_dns || '').split(/[\s,]+/).filter(Boolean);
  cfg.wan.dnsAuto = wan.wan_dns_auto !== '0';
  cfg.wan.pppUsername = wan.wan_ppp_username ?? '';
  cfg.wan.pppPassword = wan.wan_ppp_passwd ?? '';
  cfg.wan.ifname = wan.wan_iface || wan.wan_ifname || cfg.wan.ifname;
  cfg.wan.staIfname = wan.wan_sta || '';

  const ups = samples.map((s) => s.wan.up);
  const known = ups.filter((u): u is boolean => u !== null);
  const availability = known.length ? known.filter(Boolean).length / known.length : 1;
  cfg.wan.up = { availability, slotSec: Math.max(30, intervalSec * 3), seed: 41 };

  // WAN rates from counter deltas
  const rx: number[] = [];
  const tx: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const dt = (samples[i].t - samples[i - 1].t) / 1000;
    if (dt <= 0) continue;
    rx.push(Math.max(0, ((samples[i].wan.rxBytes - samples[i - 1].wan.rxBytes) * 8) / 1000 / dt));
    tx.push(Math.max(0, ((samples[i].wan.txBytes - samples[i - 1].wan.txBytes) * 8) / 1000 / dt));
  }
  cfg.wan.rxKbps = makeSpec(rx, intervalSec, mode, cfg.wan.rxKbps.base);
  cfg.wan.txKbps = makeSpec(tx, intervalSec, mode, cfg.wan.txKbps.base);
  const lease = last?.wan.leaseRemainingSec;
  if (lease) cfg.wan.leaseSec = Math.max(600, lease + intervalSec);

  // ---- LAN / ports / rules / band steering --------------------------------
  cfg.lan = {
    ipaddr: st.lan.ipaddr || cfg.lan.ipaddr,
    netmask: st.lan.netmask || cfg.lan.netmask,
    dhcpEnabled: st.lan.dhcpEnabled,
    dhcpStart: st.lan.dhcpStart || cfg.lan.dhcpStart,
    dhcpEnd: st.lan.dhcpEnd || cfg.lan.dhcpEnd,
    leaseMinutes: st.lan.leaseMinutes || cfg.lan.leaseMinutes,
  };
  if (last?.ports.length) {
    cfg.ports = last.ports.map((p) => ({ port: p.port, state: p.state, role: p.port === 0 ? 'WAN' : `LAN ${p.port}` }));
  }
  cfg.rules = st.rules.map((r) => ({
    slot: r.slot,
    enabled: r.enabled,
    startMinutes: r.startMinutes,
    endMinutes: r.endMinutes,
    daysMask: r.daysMask,
    targets: r.targets,
    description: r.description,
    http: '',
    proto: '',
    exts: '0',
  }));
  cfg.bandSteering = st.bandSteering;

  // ---- radios -------------------------------------------------------------
  const physPrefixes = st.radios.filter((r) => !r.isVirtual).map((r) => r.nvramPrefix);
  cfg.radios = st.radios.map((r, idx) => {
    const base: SimRadio = {
      nvramPrefix: r.nvramPrefix,
      ifname: r.ifname,
      band: r.band === '5 GHz' ? '5' : '2.4',
      ssid: r.ssid,
      mode: r.mode,
      channel: r.channel ?? '0',
      securityMode: r.securityMode ?? 'wpa2_personal',
      wpaPsk: r.wpaKey ?? '',
      nbwCap: r.bandwidth === 80 ? '3' : r.bandwidth === 40 ? '1' : '0',
      nctrlsb: 'lower',
      enabled: r.enabled,
      isVirtual: r.isVirtual,
      rateMbps: { ...cfg.radios[0].rateMbps, seed: 300 + idx * 11 },
      noiseDbm: { ...cfg.radios[0].noiseDbm, seed: 400 + idx * 11 },
      utilization: { ...cfg.radios[0].utilization, seed: 500 + idx * 11 },
      tempC: { ...cfg.radios[0].tempC, seed: 600 + idx * 11 },
    };
    const pos = physPrefixes.indexOf(r.nvramPrefix);
    if (pos >= 0) {
      const rateSeries: number[] = [];
      const noiseSeries: number[] = [];
      const tempSeriesR: number[] = [];
      for (const s of samples) {
        const live = s.radios[pos];
        if (live?.rateMbps != null) rateSeries.push(live.rateMbps);
        if (live?.noiseDbm != null) noiseSeries.push(live.noiseDbm);
        const rt = s.radioTemps.find((x) => x.ifname === r.ifname);
        if (rt) tempSeriesR.push(rt.celsius);
      }
      if (rateSeries.length) base.rateMbps = makeSpec(rateSeries, intervalSec, mode, base.rateMbps.base);
      if (noiseSeries.length) base.noiseDbm = makeSpec(noiseSeries, intervalSec, mode, base.noiseDbm.base);
      if (tempSeriesR.length) base.tempC = makeSpec(tempSeriesR, intervalSec, mode, base.tempC.base);
    }
    return base;
  });

  // ---- clients -------------------------------------------------------------
  const byMac = new Map<string, { online: number; seen: number; rssis: number[]; last: CaptureSample['clients'][number] }>();
  for (const s of samples) {
    for (const c of s.clients) {
      const e = byMac.get(c.mac) ?? { online: 0, seen: 0, rssis: [], last: c };
      e.seen++;
      if (c.online) e.online++;
      if (typeof c.rssi === 'number') e.rssis.push(c.rssi);
      e.last = c;
      byMac.set(c.mac, e);
    }
  }
  cfg.clients = [...byMac.entries()].map(([mac, e], i) => {
    const wireless = e.rssis.length > 0 || /eth[12]/.test(e.last.iface);
    const client: SimConfig['clients'][number] = {
      id: `c${i + 1}`,
      name: e.last.hostname,
      mac,
      ip: e.last.ip,
      type: guessType(e.last.hostname),
      iface: wireless ? e.last.iface : 'br0',
      wireless,
      radioPrefix: st.radios.find((r) => r.ifname === e.last.iface)?.nvramPrefix,
      reserved: st.nvram.dhcpd_static?.toUpperCase().includes(mac) ?? false,
      blocked: e.last.isBlocked,
      online: {
        availability: e.seen ? e.online / e.seen : 1,
        slotSec: Math.max(60, intervalSec * 12),
        seed: 700 + i * 13,
      },
      rssi: wireless ? makeSpec(e.rssis, intervalSec, mode, -55) : { base: -60, min: -60, max: -60, mode: 'constant', amplitude: 0, periodSec: 60, jitter: 0, seed: 1 },
      rxKbps: { ...cfg.clients[0].rxKbps, seed: 800 + i * 13 },
      txKbps: { ...cfg.clients[0].txKbps, seed: 900 + i * 13 },
    };
    return client;
  });

  // ---- neighbourhood (visible Wi-Fi networks) -------------------------------
  const byBssid = new Map<string, CaptureNeighbor[]>();
  for (const s of samples) {
    for (const n of s.neighbors ?? []) {
      const arr = byBssid.get(n.bssid) ?? [];
      arr.push(n);
      byBssid.set(n.bssid, arr);
    }
  }
  cfg.neighbors = [...byBssid.entries()].map(([bssid, list], i) => {
    const first = list[0];
    return {
      ssid: first.ssid === '(hidden)' ? '' : first.ssid,
      bssid,
      channel: first.channel,
      widthMhz: first.widthMhz,
      security: first.security ?? 'WPA2-PSK',
      protocols: first.protocols ?? ['g', 'n'],
      rssi: makeSpec(list.map((n) => n.rssi), intervalSec, mode, first.rssi - 60 + i),
    };
  });

  // ---- captured files + NVRAM extras ----------------------------------------
  cfg.files = { ...st.files };
  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...st.nvram, ...st.ledNvram })) {
    if (!OWNED_KEY_RE.test(k)) extra[k] = v;
  }
  cfg.extraNvram = extra;

  return cfg;
}

function guessType(hostname: string): SimConfig['clients'][number]['type'] {
  const h = hostname.toLowerCase();
  if (/iphone|pixel|galaxy|phone|android/.test(h)) return 'phone';
  if (/ipad|tablet|tab/.test(h)) return 'tablet';
  if (/tv|roku|chromecast|appletv/.test(h)) return 'tv';
  if (/printer|hp-|epson/.test(h)) return 'printer';
  if (/speaker|echo|homepod|iot|sensor|cam/.test(h)) return 'iot';
  if (/xbox|playstation|switch|console/.test(h)) return 'console';
  if (/laptop|macbook|thinkpad/.test(h)) return 'laptop';
  return 'desktop';
}

/** Brief status for the capture console. */
export function recorderBrief(rec: CaptureRecorder): Record<string, unknown> {
  const r = rec.recording;
  return {
    running: rec.running,
    error: rec.error,
    samples: r?.samples.length ?? 0,
    elapsedSec: r ? Math.round((Date.now() - r.startedAt) / 1000) : 0,
    source: r?.source ?? null,
    model: r?.static.hardware.model ?? null,
    radios: r?.static.radios.length ?? 0,
    pages: r ? Object.keys(r.static.pages).length : 0,
    nvramKeys: r ? Object.keys(r.static.nvram).length : 0,
    ledKeys: r ? Object.keys(r.static.ledNvram).length : 0,
    hasMotd: Boolean(r?.static.files['/etc/motd']),
    lastSample: r?.samples[r.samples.length - 1] ?? null,
  };
}

/** Sanity helper used by tests: does this recording hold enough to simulate? */
export function recordingQuality(rec: CaptureRecording): string[] {
  const problems: string[] = [];
  if (!rec.static.hardware.model) problems.push('no hardware model');
  if (Object.keys(rec.static.nvram).length < 10) problems.push('nvram dump too small');
  if (!rec.static.radios.length) problems.push('no radios found');
  if (!rec.samples.length) problems.push('no samples recorded');
  if (rec.samples.length && !rec.samples.some((s) => s.radios.length)) problems.push('no live radio stats sampled');
  return problems;
}

/** Keep the imported config's fluctuation engine honest: used by tests. */
export function sampleValueAt(config: SimConfig, spec: FluctSpec, wallMs: number): number {
  return metricAt(config, spec, wallMs);
}
