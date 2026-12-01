/**
 * FreshTomato Router TypeScript Client
 * Targeted at FreshTomato 2024.3 (K26ARM USB AIO-128K)
 *
 * Uses FreshTomato's built-in httpd CGI endpoints:
 *  - POST /shell.cgi   (runs shell commands such as iptables, conntrack, arp, wl, radio)
 *  - POST /tomato.cgi  (updates NVRAM variables such as rruleN, wlX_mode and restarts services)
 *  - GET  /admin-access.asp (auto-discovers _http_id anti-CSRF token)
 *
 * Note: Because routers sit on a private LAN (e.g. http://192.168.1.1) and may
 * not send CORS headers for a separate dev origin, either:
 *  1) Proxy `/api/router/*` -> `http://192.168.1.1/*` in your Vite/Next.js dev server, or
 *  2) Host the built frontend directly on the router (e.g. /wwwext or USB/Nginx).
 */

import { parseNvramShow } from './nvram-inspect';
import { parseStaticRoutes, serializeStaticRoutes, type StaticRoute } from './static-routes';
import { parseScanResults, type ScanNetwork } from './wifi-spectrum';
import {
  displayNvramValue,
  findNvramSpec,
  highRiskReason,
  protectedReason,
  validateNvramWrite,
  type NvramIssue,
} from './nvram-schema';

export type BlockMethod = 'iptables' | 'rrule';

export type WirelessMode =
  | 'ap'    // Access Point (standard WiFi host)
  | 'sta'   // Wireless Client (connects to upstream AP as WAN)
  | 'wet'   // Wireless Ethernet Bridge (same-subnet bridge)
  | 'psta'  // Media Bridge (ARM SDK6/7/714)
  | 'wds';  // WDS

export type WirelessSecurityMode =
  | 'disabled'
  | 'wpa2_personal'
  | 'wpa_personal'
  | 'wpaX_personal';

export type WirelessCrypto = 'aes' | 'tkip' | 'tkip+aes';

export interface FreshTomatoClientConfig {
  /** Base URL of the router or local dev proxy, e.g. "http://192.168.1.1" or "/api/router" */
  baseUrl: string;
  /** Router admin username (default in FreshTomato is usually "root") */
  username: string;
  /** Router admin password */
  password: string;
  /** Optional _http_id token (e.g. "TID6a85c3525e5cd7"). Auto-discovered if omitted. */
  httpId?: string;
  /** Request timeout in milliseconds (default: 10000) */
  timeoutMs?: number;
  /** Optional custom fetch implementation (useful in Node.js or test environments) */
  fetchImpl?: typeof fetch;
  /** Called after every successful NVRAM write with the keys written (values never passed). */
  onNvramWrite?: (keys: string[], committed: boolean) => void;
}

export interface RouterDevice {
  mac: string;
  ip: string;
  hostname: string;
  iface: string;
  isBlocked: boolean;
  /** Where the entry came from (DHCP lease, static reservation, or ARP only). */
  source?: 'arp' | 'dhcp' | 'static';
  /** True when the ARP entry is complete (flags 0x2), i.e. the device answered recently. */
  online?: boolean;
}

export interface AccessRule {
  slot: number;
  enabled: boolean;
  startMinutes: number;
  endMinutes: number;
  daysMask: number;
  target: string;
  description: string;
  raw: string;
}

export interface RadioInfo {
  /** NVRAM prefix, e.g. "wl0", "wl1", or virtual interface "wl0.1" */
  nvramPrefix: string;
  /** Underlying interface name used by `wl -i`, e.g. "eth1", "eth2", "wl0.1" */
  ifname: string;
  /** Broadcast or upstream SSID name */
  ssid: string;
  /** Configured wireless mode in NVRAM (ap, sta, wet, psta, wds) */
  mode: WirelessMode | string;
  /** Frequency band ("2.4 GHz", "5 GHz", or "Unknown") */
  band: '2.4 GHz' | '5 GHz' | 'Unknown';
  /** Live radio state (`wl -i <ifname> radio` returns 0 when ON, 1 when OFF) */
  enabled: boolean;
  /** Whether this is a Virtual Wireless (guest/secondary) SSID */
  isVirtual: boolean;
  /** Configured channel ("0" = Auto) */
  channel?: string;
  /** Configured security mode */
  securityMode?: WirelessSecurityMode | string;
  /** Configured passphrase (only ever shown on explicit request in the UI) */
  wpaKey?: string;
  /** WPA cipher: aes, tkip, or tkip+aes */
  crypto?: 'aes' | 'tkip' | 'tkip+aes';
  /** Transmit power from wlX_txpwr, as stored in NVRAM (units not confirmed) */
  txPower?: string;
  /** Channel width from wlX_nbw_cap (0=20, 1=40, 3=80 MHz) */
  bandwidth?: 20 | 40 | 80;
  /** 40 MHz control sideband (wlX_nctrlsb) */
  sideband?: 'upper' | 'lower';
}

export interface ChannelOptions {
  /** Control channels legal for this radio's country, width and sideband */
  channels: string[];
  /** false when the driver list could not be read (caller should fall back carefully) */
  fromDriver: boolean;
}

function bandwidthToCap(bandwidth: 20 | 40 | 80): string {
  return bandwidth === 20 ? '0' : bandwidth === 40 ? '1' : '3';
}

function bandwidthFromCap(cap?: string): 20 | 40 | 80 | undefined {
  if (cap === '0') return 20;
  if (cap === '1' || cap === '2') return 40;
  if (cap === '3') return 80;
  return undefined;
}

/**
 * Parses `wl chanspecs` output ("1 (0x1001)", "9u (0xd90b)", "36/80 (0xe02a)") into the control
 * channels usable at the given width / 40 MHz sideband. In 40 MHz, "Nu" means channel N is the
 * upper control sideband (the pair extends below it) — matching wlX_nctrlsb=upper.
 */
export function parseChanspecs(output: string, width: 20 | 40 | 80 = 20, sideband: 'upper' | 'lower' = 'lower'): string[] {
  const out = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const m = line.trim().match(/^(\d+)(l|u|\/(\d+))?\b/);
    if (!m) continue;
    const ch = m[1];
    if (width === 20 && !m[2]) out.add(ch);
    if (width === 40 && m[2] === (sideband === 'upper' ? 'u' : 'l')) out.add(ch);
    if (width === 80 && m[3] === '80') out.add(ch);
  }
  return Array.from(out).sort((a, b) => Number(a) - Number(b));
}

export interface RadioConfigUpdate {
  ssid?: string;
  channel?: string;
  securityMode?: WirelessSecurityMode;
  wpaKey?: string;
  crypto?: 'aes' | 'tkip' | 'tkip+aes';
  bandwidth?: 20 | 40 | 80;
}

export interface PortForwardRule {
  enabled: boolean;
  /** Protocol code as stored: 1 = TCP, 2 = UDP, 3 = both (inferred from the sample NVRAM, not yet confirmed) */
  protocol: '1' | '2' | '3' | string;
  sourceRange: string;
  externalPort: string;
  internalPort: string;
  internalIp: string;
  description: string;
}

/** Parses NVRAM `portforward`: rules are "enabled<proto<src<ext<int<ip<desc" joined by ">". */
export function parsePortForwardRules(raw: string): PortForwardRule[] {
  return raw
    .split('>')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [enabled, protocol, sourceRange, externalPort, internalPort, internalIp, description = ''] = entry.split('<');
      return {
        enabled: enabled === '1',
        protocol,
        sourceRange,
        externalPort,
        internalPort,
        internalIp,
        description,
      };
    });
}

export interface FirewallSettings {
  dmzEnabled: boolean;
  dmzHost: string;
  /** Whether the router blocks WAN access (block_wan) */
  blockWan: boolean;
  /** Per-radio MAC filter mode: disabled, allow or deny */
  macModes: string[];
}

export interface StaticLease {
  mac: string;
  ip: string;
  name: string;
  enabled: boolean;
}

/** Parses NVRAM `dhcpd_static`: reservations are "MAC<IP<name<enabled" joined by ">". */
export function parseStaticLeases(raw: string): StaticLease[] {
  return raw
    .split('>')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [mac, ip, name = '', enabled = '1'] = entry.split('<');
      return { mac, ip, name, enabled: enabled === '1' };
    });
}

export interface WifiScanResult {
  ssid: string;
  bssid: string;
  channel: string;
  rssi: number;
}

export interface WirelessAssociation {
  mac: string;
  ifname: string;
  rssi?: number;
}

/** Raw counters returned by a single status poll. Rates are derived by the caller. */
export interface SystemSnapshot {
  uptimeSeconds: number;
  loadAverage: [number, number, number];
  cpuTicks: { total: number; idle: number } | null;
  memory: { totalKb: number; freeKb: number; buffersKb: number; cachedKb: number };
  /** CPU / SoC temperature, when the firmware exposes one */
  temperatureC: number | null;
  /** Per-radio sensor readings (`wl phy_tempsense`), available even when the CPU sensor isn't */
  radioTemps?: { ifname: string; celsius: number }[];
  /** Extra live data from FreshTomato's status page (ports, WAN uptime/lease, live radio stats) */
  status?: StatusData | null;
  wanIfname: string;
  wanRxBytes: number;
  wanTxBytes: number;
  /** null when the reachability check itself couldn't run */
  internetReachable: boolean | null;
  wan: WanStatus;
  timestamp: number;
}

export type WanProto = 'dhcp' | 'static' | 'pppoe' | 'pptp' | 'l2tp' | 'lte' | 'disabled' | string;

export interface WanStatus {
  proto: WanProto;
  ipaddr: string;
  netmask: string;
  gateway: string;
  dns: string[];
  /** Interface used for WAN when a radio is in Wireless Client mode */
  staIfname: string;
}

export interface WanConfigUpdate {
  proto: 'dhcp' | 'static' | 'pppoe' | 'pptp' | 'l2tp' | 'lte';
  ipaddr?: string;
  netmask?: string;
  gateway?: string;
  dns?: string[];
  pppUsername?: string;
  pppPassword?: string;
  /** PPTP / L2TP tunnel server (host name or IPv4). */
  tunnelServer?: string;
  /** PPTP / L2TP: take the tunnel address by DHCP instead of the static fields. */
  tunnelDhcp?: boolean;
  /** LTE: modem device node, APN and SIM PIN (PIN only sent when given). */
  modemDev?: string;
  modemApn?: string;
  modemPin?: string;
}

export interface RouterInfo {
  model: string;
  routerName: string;
  firmware: string;
  firmwareDate: string;
  lanMac: string;
  nvramUsedBytes: number | null;
  nvramFreeBytes: number | null;
}

export interface LanConfig {
  ipaddr: string;
  netmask: string;
  dhcpEnabled: boolean;
  dhcpStart: string;
  dhcpEnd: string;
  leaseMinutes: number;
  /** DNS servers in effect from wan_dns; empty when wan_dns_auto=1 (ISP-provided DNS) */
  dnsServers: string[];
  /** Raw wan_dns, which may hold stale servers while wan_dns_auto=1 */
  storedDnsServers?: string[];
}

export interface LanConfigUpdate {
  dhcpEnabled?: boolean;
  dhcpStart?: string;
  dhcpEnd?: string;
  leaseMinutes?: number;
  dnsServers?: string[];
}

export interface AccessRuleInput {
  /** Slot to write. Use an unused slot for a new rule. */
  slot: number;
  enabled: boolean;
  /** Minutes since midnight, or -1 for "all day" */
  startMinutes: number;
  endMinutes: number;
  /** Bitmask Sun=1 ... Sat=64; 127 = every day */
  daysMask: number;
  /** One or more MAC/IP targets, joined with ">" as FreshTomato expects */
  targets: string[];
  description: string;
}

export interface RadioModeOptions {
  /** Wireless mode to assign to this radio */
  mode: WirelessMode;
  /** SSID to connect to (sta/wet/psta) or broadcast (ap) */
  ssid?: string;
  /** Security mode (default: "wpa2_personal" when wpaKey is provided) */
  securityMode?: WirelessSecurityMode;
  /** Cipher suite (default: "aes") */
  crypto?: WirelessCrypto;
  /** Maximum channel width in MHz */
  bandwidth?: 20 | 40 | 80;
  /** WiFi passphrase (PSK) */
  wpaKey?: string;
  /** Fixed channel (e.g. "0" for Auto, or "6", "36", "149") */
  channel?: string | number;
  /** Enable or disable the radio interface in NVRAM (default: true) */
  enabled?: boolean;
  /** Service to restart after applying ("wireless-restart" or "net-restart") */
  restartService?: 'wireless-restart' | 'net-restart';
  /** Commit NVRAM to flash immediately (default: false) */
  commit?: boolean;
}

export interface RepeaterRadioEndpoint {
  /** NVRAM radio prefix, e.g. "wl0" or "wl1" */
  nvramPrefix: string;
  /** SSID to join (for clientRadio) or broadcast (for apRadio) */
  ssid: string;
  /** Passphrase (leave empty for open network) */
  wpaKey?: string;
  /** Security mode (default: "wpa2_personal" if wpaKey is set, else "disabled") */
  securityMode?: WirelessSecurityMode;
  /** Cipher suite (default: "aes") */
  crypto?: WirelessCrypto;
  /** Channel ("0" for Auto) */
  channel?: string | number;
}

export interface RepeaterConfig {
  /** Radio that connects to the upstream WiFi network as a Wireless Client ('sta') */
  clientRadio: RepeaterRadioEndpoint & {
    /** Physical interface name for WAN binding if needed, e.g. "eth1" or "eth2" */
    ifname?: string;
    /** Set WAN0 protocol to DHCP when using Wireless Client mode (default: true) */
    configureWanDhcp?: boolean;
  };
  /** Second radio that rebroadcasts a local WiFi network as an Access Point ('ap') */
  apRadio: RepeaterRadioEndpoint;
  /** Commit NVRAM changes to flash (default: true) */
  commit?: boolean;
}

export interface BlockOptions {
  /** 'iptables' for instant MAC drop, or 'rrule' for persistent NVRAM Access Restriction */
  method?: BlockMethod;
  /** Optional IPv4 address to flush active conntrack entries on K26ARM */
  ip?: string;
  /** NVRAM rrule slot (0-49) when using method: 'rrule' */
  rruleSlot?: number;
  /** Rule description when using method: 'rrule' */
  label?: string;
  /** Flush existing conntrack states for `ip` after blocking (default: true when `ip` is provided) */
  flushConntrack?: boolean;
}

export interface CommandResult {
  ok: boolean;
  status: number;
  command: string;
  output: string;
}

export class FreshTomatoError extends Error {
  readonly status: number;
  readonly endpoint: string;

  constructor(message: string, status: number, endpoint: string) {
    super(message);
    this.name = 'FreshTomatoError';
    this.status = status;
    this.endpoint = endpoint;
  }
}

/** Thrown before anything is sent when a write fails the NVRAM registry checks. */
export class NvramValidationError extends Error {
  readonly issues: NvramIssue[];
  constructor(issues: NvramIssue[]) {
    super(`Invalid NVRAM change: ${issues.map((i) => `${i.key} ${i.message}`).join('; ')}`);
    this.name = 'NvramValidationError';
    this.issues = issues;
  }
}

/** Thrown when keys read back after a write do not hold the value that was written. */
export class NvramVerifyError extends Error {
  readonly keys: string[];
  constructor(mismatches: { key: string; expected: string; actual: string }[]) {
    super(
      `Router did not store: ${mismatches
        .map((m) => `${m.key} (expected ${displayNvramValue(m.key, m.expected)}, found ${displayNvramValue(m.key, m.actual)})`)
        .join('; ')}`
    );
    this.name = 'NvramVerifyError';
    this.keys = mismatches.map((m) => m.key);
  }
}

/**
 * Unwraps a `/shell.cgi` reply. FreshTomato's System Commands endpoint answers with a
 * JavaScript assignment — `cmdresult = '<escaped output>';` — where newlines and quotes are
 * escaped (`\x0a`, `\'`, `\\`, `\uXXXX`). Plain-text replies are returned unchanged.
 */
export function decodeShellResponse(text: string): string {
  const m = text.match(/^\s*(?:var\s+)?cmdresult\s*=\s*(['"])([\s\S]*)\1\s*;?\s*$/);
  if (!m) return text;
  const body = m[2];
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\' || i === body.length - 1) {
      out += c;
      continue;
    }
    const n = body[++i];
    if (n === 'x' && /^[0-9a-fA-F]{2}$/.test(body.slice(i + 1, i + 3))) {
      out += String.fromCharCode(parseInt(body.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (n === 'u' && /^[0-9a-fA-F]{4}$/.test(body.slice(i + 1, i + 5))) {
      out += String.fromCharCode(parseInt(body.slice(i + 1, i + 5), 16));
      i += 4;
    } else {
      out += ({ n: '\n', r: '\r', t: '\t', '0': '\0', b: '\b', f: '\f', v: '\v' } as Record<string, string>)[n] ?? n;
    }
  }
  // Multi-byte UTF-8 sent as individual \xHH escapes → decode back to text
  if (/[\u0080-ÿ]/.test(out) && !/[Ā-￿]/.test(out)) {
    try {
      const bytes = Uint8Array.from(out, (ch) => ch.charCodeAt(0));
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      /* not UTF-8; keep as-is */
    }
  }
  return out;
}

export interface StatusDataTemps {
  /** sysinfo.cputemp — CPU temperature as FreshTomato's status page shows it */
  cpuTempC: number | null;
  /** sysinfo.wlsense — per-radio temperatures, already converted by the firmware */
  radioTemps: { ifname: string; celsius: number }[];
}

export interface EthernetPortState {
  /** Switch port number (0-based), as FreshTomato's etherstates reports it */
  port: number;
  /** Raw state, e.g. "1000FD", "100HD", "DOWN" */
  state: string;
  up: boolean;
  speedMbps: number | null;
  duplex: 'full' | 'half' | null;
}

export interface LiveRadioStats {
  /** Position in FreshTomato's wireless interface list (0 = wl0, 1 = wl1, …) */
  index: number;
  enabled: boolean;
  client: boolean;
  /** Channel actually in use (negative while scanning) */
  channel: number;
  mhz: number | null;
  /** PHY rate in Mbps */
  rateMbps: number | null;
  widthMhz: number | null;
  sideband: string | null;
  noiseDbm: number | null;
  rssiDbm: number | null;
  interference: 'acceptable' | 'severe' | null;
}

/** Everything this UI uses from FreshTomato's `/status-data.jsx` (Status › Overview data). */
export interface StatusData extends StatusDataTemps {
  ports: EthernetPortState[];
  /** Primary WAN (index 0) — up state, uptime text, lease remaining, DNS servers in use */
  wan: { up: boolean | null; uptime: string | null; lease: string | null; dns: string[] };
  radios: LiveRadioStats[];
  cpu: { model: string | null; clock: string | null };
  cfeVersion: string | null;
  nvram: { sizeBytes: number; freeBytes: number } | null;
  uptimeText: string | null;
}

/** Quoted strings inside a JS array literal: ['a','b'] → ["a","b"] */
function jsStrings(src: string): string[] {
  return Array.from(src.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g), (m) => (m[1] ?? m[2] ?? '').replace(/\\(.)/g, '$1'));
}

function jsField(block: string, name: string): string | null {
  const m = block.match(new RegExp(`\\b${name}\\s*:\\s*(?:'((?:[^'\\\\]|\\\\.)*)'|"((?:[^"\\\\]|\\\\.)*)"|(-?[\\d.]+))`));
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

/**
 * Parses FreshTomato's `/status-data.jsx`. The file is JavaScript, not JSON, so only the
 * specific blocks used here are read with targeted patterns; anything missing is null.
 */
export function parseStatusData(text: string): StatusData {
  const sysinfo = text.match(/\bsysinfo\s*=\s*\{([\s\S]*?)\n\s*\};?/)?.[1] ?? '';
  const num = (v: string | null) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

  // --- temperatures
  const cpuTemp = num(jsField(sysinfo || text, 'cputemp'));
  const sense = jsField(sysinfo || text, 'wlsense');
  const radioTemps: StatusDataTemps['radioTemps'] = [];
  if (sense) {
    const decoded = sense
      .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
      .replace(/&nbsp;/g, ' ')
      .replace(/&deg;/g, '°')
      .replace(/&amp;/g, '&');
    for (const m of decoded.matchAll(/([A-Za-z0-9._-]+):\s*[\d.]+\s*G\s*-\s*(-?\d+(?:\.\d+)?)\s*°?\s*C/g)) {
      radioTemps.push({ ifname: m[1], celsius: Number(m[2]) });
    }
  }

  // --- ethernet ports: etherstates = { port0: '1000FD', port1: 'DOWN', … }
  const ports: EthernetPortState[] = [];
  const eth = text.match(/\betherstates\s*=\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  for (const m of eth.matchAll(/port(\d+)\s*:\s*'([^']*)'/g)) {
    const state = m[2].trim().toUpperCase();
    const sm = state.match(/^(\d+)(FD|HD)$/);
    ports.push({
      port: Number(m[1]),
      state,
      up: Boolean(sm),
      speedMbps: sm ? Number(sm[1]) : null,
      duplex: sm ? (sm[2] === 'FD' ? 'full' : 'half') : null,
    });
  }
  ports.sort((a, b) => a.port - b.port);

  // --- WAN: stats.wanup / wanuptime / wanlease / dns (index 0 = primary WAN)
  const arr = (name: string) => text.match(new RegExp(`stats\\.${name}\\s*=\\s*\\[([\\s\\S]*?)\\];`))?.[1] ?? null;
  const wanup = arr('wanup');
  const wanUpFirst = wanup ? wanup.split(',')[0]?.trim() : null;
  const uptimes = arr('wanuptime');
  const leases = arr('wanlease');
  const dnsBlock = text.match(/stats\.dns\s*=\s*\[\s*\[([^\]]*)\]/)?.[1] ?? '';
  const firstStr = (src: string | null) => {
    const v = src ? jsStrings(src)[0] : undefined;
    return v && v !== '-' ? v : null;
  };

  // --- live radio stats: wlstats = [ { radio: 1, client: 0, channel: 9, mhz: 2452, … }, … ]
  const radios: LiveRadioStats[] = [];
  const wl = text.match(/\bwlstats\s*=\s*\[([\s\S]*?)\];/)?.[1] ?? '';
  let idx = 0;
  for (const m of wl.matchAll(/\{([^}]*)\}/g)) {
    const b = m[1];
    const rate = num(jsField(b, 'rate'));
    const nbw = num(jsField(b, 'nbw'));
    const intf = num(jsField(b, 'intf'));
    const rssi = num(jsField(b, 'rssi'));
    radios.push({
      index: idx++,
      enabled: jsField(b, 'radio') === '1',
      client: jsField(b, 'client') === '1',
      channel: num(jsField(b, 'channel')) ?? 0,
      mhz: num(jsField(b, 'mhz')) || null,
      rateMbps: rate && rate > 0 ? rate / 2 : null, // reported in 500 kbps units
      widthMhz: nbw && nbw > 0 ? nbw : null,
      sideband: jsField(b, 'ctrlsb'),
      noiseDbm: num(jsField(b, 'noise')),
      rssiDbm: rssi && rssi !== -999 ? rssi : null,
      interference: intf === null || intf < 0 ? null : intf > 0 ? 'severe' : 'acceptable',
    });
  }

  // --- system info
  let clock = jsField(sysinfo, 'cpuclk');
  if (clock && /\(\w+$/.test(clock)) clock += '-core)'; // GUI appends "-core)" to e.g. "800 MHz (dual"
  const nvstat = text.match(/\bnvstat\s*=\s*\{\s*size:\s*(\d+)\s*,\s*free:\s*(\d+)\s*\}/);

  return {
    cpuTempC: cpuTemp,
    radioTemps,
    ports,
    wan: {
      up: wanUpFirst === '1' ? true : wanUpFirst === '0' ? false : null,
      uptime: firstStr(uptimes),
      lease: firstStr(leases),
      dns: jsStrings(dnsBlock).map((d) => d.replace(/:53$/, '')),
    },
    radios,
    cpu: { model: jsField(sysinfo, 'systemtype'), clock },
    cfeVersion: jsField(sysinfo, 'cfeversion'),
    nvram: nvstat ? { sizeBytes: Number(nvstat[1]), freeBytes: Number(nvstat[2]) } : null,
    uptimeText: jsField(sysinfo, 'uptime_s'),
  };
}

export interface PortRole {
  /** e.g. "WAN", "LAN", "WAN 2" */
  role: string;
  /** false when the role belongs to a WAN that isn't enabled (e.g. wan2 with mwan_num=1) */
  active: boolean;
}

/**
 * Works out which switch ports belong to which network from NVRAM:
 * lan_ifnames / wanN_ifnames name VLANs (e.g. "vlan2"), and vlanNports lists their ports
 * ("0 5" — entries with "*" or "t", and ports beyond the physical count, are the CPU/tagged).
 */
export function derivePortRoles(kv: Record<string, string>, portCount: number): Map<number, PortRole> {
  const roles = new Map<number, PortRole>();
  const mwan = Number(kv.mwan_num) || 1;
  const owners: [string, string, boolean][] = [];
  for (const [k, v] of Object.entries(kv)) {
    const lan = k.match(/^lan(\d?)_ifnames$/);
    const wan = k.match(/^wan(\d?)_ifnames$/);
    if (lan) owners.push([v, lan[1] ? `LAN ${Number(lan[1]) + 1}` : 'LAN', true]);
    if (wan) {
      const n = wan[1] ? Number(wan[1]) : 1;
      const proto = kv[`wan${wan[1]}_proto`];
      owners.push([v, n === 1 ? 'WAN' : `WAN ${n}`, n <= mwan && proto !== 'disabled']);
    }
  }
  // WAN first so a port is never shown as LAN when it's the uplink
  owners.sort((a, b) => Number(b[1].startsWith('WAN')) - Number(a[1].startsWith('WAN')));
  for (const [ifnames, role, active] of owners) {
    for (const ifn of ifnames.split(/\s+/)) {
      const vm = ifn.match(/^vlan(\d+)$/);
      if (!vm) continue;
      for (const tok of (kv[`vlan${vm[1]}ports`] ?? '').split(/\s+/)) {
        if (!/^\d+$/.test(tok)) continue; // "5*" (CPU) / "3t" (tagged)
        const port = Number(tok);
        if (port >= portCount || roles.has(port)) continue;
        roles.set(port, { role, active });
      }
    }
  }
  return roles;
}

/** Single-quote a value for the router's POSIX shell. */
export function shellQuote(v: string): string {
  return `'${v.replace(/'/g, `'\\''`)}'`;
}

export const NVRAM_BACKUP_HEADER = '# FreshTomato NVRAM export v2';

export interface ParsedNvramBackup {
  /** 'v2' = this UI's lossless format; 'legacy' = raw `nvram show` text */
  format: 'v2' | 'legacy';
  entries: Record<string, string>;
  /** Firmware the backup came from, when recorded */
  osVersion: string | null;
}

/**
 * Parses a backup. v2 lines are `key=value` (single-line, raw) or `key@=value` (multi-line,
 * with "\\" and "\n" escaped). Anything else is treated as legacy `nvram show` output, where
 * multi-line values cannot be told apart from new keys — the restore planner accounts for that.
 */
export function parseNvramBackup(text: string): ParsedNvramBackup {
  const lines = text.split(/\r?\n/);
  const v2 = lines[0]?.startsWith(NVRAM_BACKUP_HEADER) ?? false;
  const entries: Record<string, string> = {};
  for (const line of lines) {
    if (!line || line.startsWith('#')) continue;
    const ml = v2 ? line.match(/^([A-Za-z0-9_.:/-]+)@=(.*)$/) : null;
    if (ml) {
      entries[ml[1]] = ml[2].replace(/\\(\\|n)/g, (_, c: string) => (c === 'n' ? '\n' : '\\'));
      continue;
    }
    const m = line.match(/^([A-Za-z0-9_.:/-]+)=(.*)$/);
    if (m) entries[m[1]] = m[2];
  }
  return { format: v2 ? 'v2' : 'legacy', entries, osVersion: entries.os_version ?? null };
}

export function serializeNvramBackup(entries: Record<string, string>, meta: { model?: string } = {}): string {
  const out = [
    `${NVRAM_BACKUP_HEADER} — multi-line values use key@= with \\n escapes`,
    `# model=${meta.model ?? ''}`,
    `# created=${new Date().toISOString()}`,
  ];
  for (const k of Object.keys(entries).sort()) {
    const v = entries[k];
    out.push(/[\r\n]/.test(v) ? `${k}@=${v.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n')}` : `${k}=${v}`);
  }
  return out.join('\n') + '\n';
}

export interface RestorePlan {
  /** Keys that will be written */
  apply: Record<string, string>;
  /** Device-specific keys that need explicit opt-in */
  highRisk: { key: string; value: string; reason: string }[];
  /** Hardware / boot keys that are always skipped */
  skippedProtected: { key: string; reason: string }[];
  /** Keys whose value failed the registry validator */
  invalid: NvramIssue[];
  /** Keys this router does not have (other firmware, typos, or lines from a multi-line value) */
  skippedUnknown: string[];
  /** Multi-line values a legacy backup cannot hold correctly */
  skippedMultiline: string[];
}

export interface RestoreContext {
  /** Every key that exists on the router now */
  existingKeys: Set<string>;
  /** Keys whose current value spans several lines */
  multilineKeys: Set<string>;
  format: 'v2' | 'legacy';
}

/** Splits restore entries into safe, high-risk, protected, unknown and invalid. */
export function planNvramRestore(entries: Record<string, string>, ctx?: RestoreContext): RestorePlan {
  const plan: RestorePlan = { apply: {}, highRisk: [], skippedProtected: [], invalid: [], skippedUnknown: [], skippedMultiline: [] };
  for (const [key, value] of Object.entries(entries)) {
    if (!/^[A-Za-z0-9_.:/-]+$/.test(key)) {
      plan.invalid.push({ key, message: 'has an invalid name' });
      continue;
    }
    const prot = protectedReason(key);
    if (prot) {
      plan.skippedProtected.push({ key, reason: prot });
      continue;
    }
    if (ctx && !ctx.existingKeys.has(key)) {
      plan.skippedUnknown.push(key);
      continue;
    }
    const multiline = /[\r\n]/.test(value);
    if (ctx?.format === 'legacy' && ctx.multilineKeys.has(key)) {
      plan.skippedMultiline.push(key);
      continue;
    }
    if (multiline && ctx?.format !== 'v2') {
      plan.invalid.push({ key, message: 'contains a line break' });
      continue;
    }
    const spec = findNvramSpec(key);
    const err = spec?.validate(value);
    if (spec && err) {
      plan.invalid.push({ key, message: `${spec.label} ${err}` });
      continue;
    }
    const risky = highRiskReason(key);
    if (risky) {
      plan.highRisk.push({ key, value, reason: risky });
      continue;
    }
    plan.apply[key] = value;
  }
  return plan;
}

/**
 * FreshTomato's shell.cgi returned an empty reply for an ~800-character script on an R6400,
 * while commands up to ~300 characters work. Every shell command this client builds stays
 * under this length; long NVRAM values are written in pieces.
 */
export const MAX_SHELL_COMMAND = 280;

const MAC_REGEX = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i;
const IFNAME_REGEX = /^[a-zA-Z0-9._-]+$/;
const WL_PREFIX_REGEX = /^wl\d+(?:\.\d+)?$/;

export function normalizeMac(mac: string): string {
  const hex = mac.replace(/[^a-fA-F0-9]/g, '').toUpperCase();
  if (hex.length !== 12) {
    throw new Error(`Invalid MAC address: "${mac}"`);
  }
  return hex.match(/.{2}/g)!.join(':');
}

export function isValidMac(mac: string): boolean {
  return MAC_REGEX.test(mac.trim());
}

function sanitizeIfname(ifname: string): string {
  const clean = ifname.trim();
  if (!clean || !IFNAME_REGEX.test(clean)) {
    throw new Error(`Invalid interface name: "${ifname}"`);
  }
  return clean;
}

function assertWlPrefix(prefix: string): string {
  const clean = prefix.trim();
  if (!WL_PREFIX_REGEX.test(clean)) {
    throw new Error(`Invalid wireless NVRAM prefix: "${prefix}" (expected e.g. "wl0", "wl1")`);
  }
  return clean;
}

function sanitizeHost(host: string): string {
  const clean = host.trim();
  if (!clean || clean.length > 253 || !/^[a-zA-Z0-9.:-]+$/.test(clean) || clean.startsWith('-')) {
    throw new Error(`Invalid host name or address: "${host}"`);
  }
  return clean;
}

function assertIpv4(value: string): string {
  const clean = value.trim();
  const parts = clean.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) {
    throw new Error(`Invalid IPv4 address: "${value}"`);
  }
  return clean;
}

export function isValidIpv4(value: string): boolean {
  try {
    assertIpv4(value);
    return true;
  } catch {
    return false;
  }
}

/** Parses `key=value` lines (value may contain "="). */
export function parseKeyValues(output: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of output.split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1);
  }
  return out;
}

function encodeBasicAuth(username: string, password: string): string {
  const raw = `${username}:${password}`;
  if (typeof btoa === 'function') {
    return btoa(raw);
  }
  // Node.js fallback without requiring @types/node in a browser project
  const NodeBuffer = (globalThis as unknown as { Buffer: { from(s: string, e: string): { toString(e: string): string } } }).Buffer;
  return NodeBuffer.from(raw, 'utf-8').toString('base64');
}

export class FreshTomatoClient {
  private readonly baseUrl: string;
  private readonly authHeader: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private httpId: string | null;
  private readonly onNvramWrite?: (keys: string[], committed: boolean) => void;

  constructor(config: FreshTomatoClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.authHeader = `Basic ${encodeBasicAuth(config.username, config.password)}`;
    this.httpId = config.httpId?.trim() || null;
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.fetchFn = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.onNvramWrite = config.onNvramWrite;
  }

  /** Returns the currently cached _http_id token, if set. */
  getHttpId(): string | null {
    return this.httpId;
  }

  /** Manually update the _http_id token. */
  setHttpId(token: string): void {
    this.httpId = token.trim();
  }

  /**
   * Fetches `/admin-access.asp` and extracts the `_http_id` token from the HTML source.
   */
  async discoverHttpId(): Promise<string> {
    const html = await this.requestText('/admin-access.asp', { method: 'GET' });
    const match =
      html.match(/_http_id=([A-Za-z0-9]+)/) ||
      html.match(/http_id['"]?\s*[:=]\s*['"]([A-Za-z0-9]+)['"]/);

    if (!match?.[1]) {
      throw new FreshTomatoError(
        'Could not locate _http_id in /admin-access.asp response.',
        200,
        '/admin-access.asp'
      );
    }

    this.httpId = match[1];
    return this.httpId;
  }

  private async ensureHttpId(): Promise<string> {
    if (this.httpId) return this.httpId;
    return this.discoverHttpId();
  }

  /**
   * Executes a shell command on the router via `/shell.cgi`.
   */
  async runShell(command: string, options: { timeoutMs?: number } = {}): Promise<CommandResult> {
    const httpId = await this.ensureHttpId();
    const body = new URLSearchParams({
      _http_id: httpId,
      command,
    });

    const output = await this.requestText(
      '/shell.cgi',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      },
      options.timeoutMs
    );

    return {
      ok: true,
      status: 200,
      command,
      output: decodeShellResponse(output).trim(),
    };
  }

  /**
   * Confirms shell output can be read back. Returns null when it can, otherwise a sample of
   * the raw reply so the problem can be diagnosed.
   */
  async probeShell(): Promise<string | null> {
    const token = 'FT_PROBE_7f3a';
    const res = await this.runShell(`echo ${token}; echo line2`);
    if (res.output === `${token}\nline2`) return null;
    return res.output.slice(0, 400) || '(empty response)';
  }

  /**
   * Updates NVRAM variables safely:
   *  1. every key/value is checked against the NVRAM registry (nvram-schema.ts) — unknown,
   *     protected or invalid writes are refused before anything is sent;
   *  2. keys tomato.cgi accepts are POSTed to `/tomato.cgi` with `_commit=0` (nothing is
   *     written to flash until commitNvram()); keys outside tomato.cgi's own allowlist are
   *     written with `nvram set`;
   *  3. the optional `_service` is restarted;
   *  4. every key is read back and compared — a silently dropped or altered value throws
   *     NvramVerifyError instead of looking like success.
   */
  async setNvram(
    variables: Record<string, string>,
    service?: string,
    options: { commit?: boolean; verify?: boolean; extraParams?: Record<string, string> } = {}
  ): Promise<{ ok: boolean; status: number }> {
    const issues = validateNvramWrite(variables);
    if (issues.length) throw new NvramValidationError(issues);
    // "*" asks the router to re-initialise everything (used when the LAN address moves).
    if (service && service !== '*' && !/^[a-z0-9_-]+$/i.test(service)) throw new Error(`Invalid service name: ${service}`);

    // Build-specific keys are only written when this router already has them
    const presenceOnly = Object.keys(variables).filter((k) => findNvramSpec(k)?.onlyIfPresent);
    if (presenceOnly.length) {
      const present = await this.nvramKeysPresent(presenceOnly);
      variables = { ...variables };
      for (const k of presenceOnly) if (!present.has(k)) delete variables[k];
    }

    const cgiVars: Record<string, string> = {};
    const shellVars: Record<string, string> = {};
    for (const [key, value] of Object.entries(variables)) {
      if (findNvramSpec(key)?.path === 'shell') shellVars[key] = value;
      else cgiVars[key] = value;
    }

    if (Object.keys(shellVars).length) await this.shellSetNvram(shellVars);

    const httpId = await this.ensureHttpId();
    const params = new URLSearchParams({ _http_id: httpId });
    // tomato.cgi commits to flash after a save unless _commit=0 is sent.
    params.set('_commit', options.commit ? '1' : '0');
    if (service) params.set('_service', service);
    for (const [key, value] of Object.entries(options.extraParams ?? {})) params.set(key, value);
    for (const [key, value] of Object.entries(cgiVars)) params.set(key, value);

    if (Object.keys(cgiVars).length || service) {
      await this.requestText('/tomato.cgi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });
    }

    const keys = Object.keys(variables);
    if (keys.length && options.verify !== false) {
      const actual = await this.getNvramValues(keys);
      const mismatches = keys
        .filter((k) => (actual[k] ?? '') !== variables[k])
        .map((k) => ({ key: k, expected: variables[k], actual: actual[k] ?? '' }));
      if (mismatches.length) throw new NvramVerifyError(mismatches);
    }

    if (keys.length) this.onNvramWrite?.(keys, Boolean(options.commit));
    return { ok: true, status: 200 };
  }

  /**
   * Commits NVRAM changes to flash so rules and radio modes survive reboots.
   */
  async commitNvram(): Promise<CommandResult> {
    return this.runShell('nvram commit');
  }

  // ---------------------------------------------------------------------------
  // Device Discovery & Internet Blocking
  // ---------------------------------------------------------------------------

  /**
   * Lists active LAN devices by combining `/var/lib/misc/dnsmasq.leases`,
   * `/proc/net/arp`, and current `iptables -S FORWARD` MAC drop rules.
   */
  async listDevices(): Promise<RouterDevice[]> {
    const separator = '---FT_SPLIT---';
    const cmd = [
      'cat /var/lib/misc/dnsmasq.leases 2>/dev/null || true',
      `echo "${separator}"`,
      'cat /proc/net/arp 2>/dev/null || true',
      `echo "${separator}"`,
      '/usr/sbin/iptables -S FORWARD 2>/dev/null || /sbin/iptables -S FORWARD 2>/dev/null || true',
      `echo "${separator}"`,
      'nvram get dhcpd_static 2>/dev/null || true',
    ].join('; ');

    const res = await this.runShell(cmd);
    const [leasesRaw = '', arpRaw = '', iptablesRaw = '', staticRaw = ''] =
      res.output.split(separator);

    const blockedMacs = new Set<string>();
    for (const line of iptablesRaw.split(/\r?\n/)) {
      const m = line.match(/--mac-source\s+([0-9a-fA-F:]{17})\s+-j\s+DROP/i);
      if (m?.[1]) {
        blockedMacs.add(m[1].toUpperCase());
      }
    }

    const hostByMac = new Map<string, { ip: string; hostname: string }>();
    for (const line of leasesRaw.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 4 && isValidMac(parts[1])) {
        const mac = parts[1].toUpperCase();
        hostByMac.set(mac, {
          ip: parts[2],
          hostname: parts[3] && parts[3] !== '*' ? parts[3] : `Device-${mac.slice(-5)}`,
        });
      }
    }

    // Static DHCP reservations: "MAC<IP<NAME<...>MAC<IP<NAME<...>"
    const staticByMac = new Map<string, { ip: string; hostname: string }>();
    for (const entry of staticRaw.trim().split('>')) {
      if (!entry) continue;
      const [macPart = '', ipPart = '', namePart = ''] = entry.split('<');
      const firstMac = macPart.split(',')[0]?.trim() ?? '';
      if (isValidMac(firstMac)) {
        const mac = firstMac.toUpperCase();
        staticByMac.set(mac, {
          ip: ipPart.trim(),
          hostname: namePart.trim() || `Device-${mac.slice(-5)}`,
        });
      }
    }

    const devicesByMac = new Map<string, RouterDevice>();
    for (const line of arpRaw.split(/\r?\n/).slice(1)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 6 && isValidMac(parts[3])) {
        const ip = parts[0];
        const flags = parts[2];
        const mac = parts[3].toUpperCase();
        const iface = parts[5];
        if (mac === '00:00:00:00:00:00') continue;
        const lease = hostByMac.get(mac);
        const reserved = staticByMac.get(mac);
        devicesByMac.set(mac, {
          mac,
          ip: lease?.ip || ip,
          hostname: lease?.hostname || reserved?.hostname || `Device-${mac.slice(-5)}`,
          iface,
          isBlocked: blockedMacs.has(mac),
          source: lease ? 'dhcp' : reserved ? 'static' : 'arp',
          online: flags !== '0x0',
        });
      }
    }

    for (const [mac, lease] of hostByMac.entries()) {
      if (!devicesByMac.has(mac)) {
        devicesByMac.set(mac, {
          mac,
          ip: lease.ip,
          hostname: lease.hostname,
          iface: 'br0',
          isBlocked: blockedMacs.has(mac),
          source: 'dhcp',
          online: false,
        });
      }
    }

    for (const [mac, reserved] of staticByMac.entries()) {
      if (!devicesByMac.has(mac)) {
        devicesByMac.set(mac, {
          mac,
          ip: reserved.ip || '',
          hostname: reserved.hostname,
          iface: 'br0',
          isBlocked: blockedMacs.has(mac),
          source: 'static',
          online: false,
        });
      }
    }

    return Array.from(devicesByMac.values());
  }

  /**
   * Checks whether a MAC address currently has an iptables FORWARD DROP rule.
   */
  async isDeviceBlocked(mac: string): Promise<boolean> {
    const cleanMac = normalizeMac(mac);
    const res = await this.runShell(
      `/sbin/iptables -C FORWARD -m mac --mac-source ${cleanMac} -j DROP >/dev/null 2>&1 && echo "BLOCKED" || echo "ALLOWED"`
    );
    return res.output.includes('BLOCKED');
  }

  /**
   * Blocks WAN (internet) access for a device while keeping local LAN traffic intact.
   */
  async blockDevice(mac: string, options: BlockOptions = {}): Promise<CommandResult> {
    const cleanMac = normalizeMac(mac);
    const method: BlockMethod = options.method ?? 'iptables';

    if (method === 'rrule') {
      const slot = options.rruleSlot ?? 0;
      const safeLabel = (options.label ?? `Block_${cleanMac.slice(-5)}`)
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 28);
      const rruleValue = `1|-1|-1|127|${cleanMac}|||0|${safeLabel}`;
      await this.setNvram({ [`rrule${slot}`]: rruleValue }, 'restrict-restart');
      return {
        ok: true,
        status: 200,
        command: `nvram set rrule${slot}="${rruleValue}" && service restrict-restart`,
        output: `Updated rrule${slot} and restarted restrict service.`,
      };
    }

    const parts = [
      `(/sbin/iptables -C FORWARD -m mac --mac-source ${cleanMac} -j DROP >/dev/null 2>&1 || /sbin/iptables -I FORWARD -m mac --mac-source ${cleanMac} -j DROP)`,
    ];

    if (options.ip && options.flushConntrack !== false) {
      const safeIp = options.ip.replace(/[^0-9.]/g, '');
      if (safeIp) {
        parts.push(`(conntrack -D -s ${safeIp} >/dev/null 2>&1 || true)`);
      }
    }

    return this.runShell(parts.join(' && '));
  }

  /**
   * Restores WAN (internet) access for a previously blocked device.
   */
  async unblockDevice(mac: string, options: BlockOptions = {}): Promise<CommandResult> {
    const cleanMac = normalizeMac(mac);
    const method: BlockMethod = options.method ?? 'iptables';

    if (method === 'rrule') {
      const slot = options.rruleSlot ?? 0;
      const safeLabel = (options.label ?? `Block_${cleanMac.slice(-5)}`)
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 28);
      const rruleValue = `0|-1|-1|127|${cleanMac}|||0|${safeLabel}`;
      await this.setNvram({ [`rrule${slot}`]: rruleValue }, 'restrict-restart');
      return {
        ok: true,
        status: 200,
        command: `nvram set rrule${slot}="${rruleValue}" && service restrict-restart`,
        output: `Disabled rrule${slot} and restarted restrict service.`,
      };
    }

    const cmd = `while /sbin/iptables -C FORWARD -m mac --mac-source ${cleanMac} -j DROP >/dev/null 2>&1; do /sbin/iptables -D FORWARD -m mac --mac-source ${cleanMac} -j DROP; done`;
    return this.runShell(cmd);
  }

  /**
   * Convenience wrapper to enable or disable internet access for a device.
   */
  async setInternetAccess(
    mac: string,
    enabled: boolean,
    options: BlockOptions = {}
  ): Promise<CommandResult> {
    return enabled
      ? this.unblockDevice(mac, options)
      : this.blockDevice(mac, options);
  }

  /**
   * Reads configured Access Restriction rules (rrule0..rruleN) from NVRAM.
   */
  async listAccessRules(): Promise<AccessRule[]> {
    const res = await this.runShell('nvram show 2>/dev/null | grep "^rrule[0-9]\\+=" || true');
    const rules: AccessRule[] = [];

    for (const line of res.output.split(/\r?\n/)) {
      const match = line.match(/^rrule(\d+)=(.*)$/);
      if (!match) continue;
      const slot = Number(match[1]);
      const raw = match[2];
      if (!raw.trim()) continue; // empty slot (e.g. "rrule1=") is unused
      const fields = raw.split('|');
      rules.push({
        slot,
        enabled: fields[0] === '1',
        startMinutes: Number(fields[1] ?? -1),
        endMinutes: Number(fields[2] ?? -1),
        daysMask: Number(fields[3] ?? 127),
        target: fields[4] ?? '',
        description: fields[8] ?? '',
        raw,
      });
    }

    return rules.sort((a, b) => a.slot - b.slot);
  }

  /**
   * Sends a Wake-on-LAN magic packet from the router to a LAN device.
   */
  async wakeOnLan(mac: string, interfaceName = 'br0'): Promise<CommandResult> {
    const cleanMac = normalizeMac(mac);
    const safeIface = sanitizeIfname(interfaceName);
    return this.runShell(`ether-wake -i ${safeIface} ${cleanMac}`);
  }

  // ---------------------------------------------------------------------------
  // Wireless Radio Control & Mode Configuration (2.4 GHz / 5 GHz / Repeater)
  // ---------------------------------------------------------------------------

  /**
   * Discovers all physical and virtual wireless interfaces from NVRAM and
   * queries their live radio state via `wl -i <ifname> radio`.
   */
  async listRadios(): Promise<RadioInfo[]> {
    const nvramRes = await this.runShell(
      'nvram show 2>/dev/null | grep -E "^wl[0-9]+(\\.[0-9]+)?_(ifname|ssid|nband|mode|channel|security_mode|wpa_psk|crypto|nbw_cap|nctrlsb|txpwr)=" || true'
    );

    const byPrefix = new Map<
      string,
      {
        ifname?: string;
        ssid?: string;
        nband?: string;
        mode?: string;
        channel?: string;
        security_mode?: string;
        wpa_psk?: string;
        crypto?: string;
        nbw_cap?: string;
        nctrlsb?: string;
        txpwr?: string;
      }
    >();
    for (const line of nvramRes.output.split(/\r?\n/)) {
      const m = line.match(
        /^(wl\d+(?:\.\d+)?)_(ifname|ssid|nband|mode|channel|security_mode|wpa_psk|crypto|nbw_cap|nctrlsb|txpwr)=(.*)$/
      );
      if (!m) continue;
      const [, prefix, key, value] = m;
      const entry = byPrefix.get(prefix) ?? {};
      if (key === 'ifname') entry.ifname = value.trim();
      if (key === 'ssid') entry.ssid = value.trim();
      if (key === 'nband') entry.nband = value.trim();
      if (key === 'mode') entry.mode = value.trim();
      if (key === 'channel') entry.channel = value.trim();
      if (key === 'security_mode') entry.security_mode = value.trim();
      if (key === 'wpa_psk') entry.wpa_psk = value;
      if (key === 'crypto') entry.crypto = value.trim();
      if (key === 'nbw_cap') entry.nbw_cap = value.trim();
      if (key === 'txpwr') entry.txpwr = value.trim();
      if (key === 'nctrlsb') entry.nctrlsb = value.trim();
      byPrefix.set(prefix, entry);
    }

    const entries = Array.from(byPrefix.entries()).map(([nvramPrefix, meta]) => ({
      nvramPrefix,
      meta,
      ifname: meta.ifname || nvramPrefix,
    })).filter((e) => IFNAME_REGEX.test(e.ifname));

    // One round trip for every interface's radio state (was one request per interface)
    const radioStates = new Map<string, boolean>();
    if (entries.length) {
      const stateRes = await this.runShell(
        entries.map((e) => `echo "${e.ifname} $(wl -i ${e.ifname} radio 2>/dev/null || echo 1)"`).join('; ')
      );
      for (const line of stateRes.output.split(/\r?\n/)) {
        const [ifname, value = ''] = line.trim().split(/\s+/);
        if (ifname) radioStates.set(ifname, value.match(/[01]$/)?.[0] === '0');
      }
    }

    const radios: RadioInfo[] = [];
    for (const { nvramPrefix, meta, ifname } of entries) {
      const isVirtual = nvramPrefix.includes('.');
      const enabled = radioStates.get(ifname) ?? false;

      const parentPrefix = nvramPrefix.split('.')[0];
      const nband = meta.nband ?? byPrefix.get(parentPrefix)?.nband;
      const band: RadioInfo['band'] =
        nband === '2' ? '2.4 GHz' : nband === '1' ? '5 GHz' : 'Unknown';

      radios.push({
        nvramPrefix,
        ifname,
        ssid: meta.ssid ?? '',
        mode: meta.mode ?? 'ap',
        band,
        enabled,
        isVirtual,
        channel: meta.channel ?? byPrefix.get(parentPrefix)?.channel ?? '0',
        securityMode: meta.security_mode ?? 'disabled',
        wpaKey: meta.wpa_psk ?? '',
        crypto: (meta.crypto ?? byPrefix.get(parentPrefix)?.crypto ?? 'aes') as 'aes' | 'tkip' | 'tkip+aes',
        txPower: meta.txpwr ?? byPrefix.get(parentPrefix)?.txpwr,
        bandwidth: bandwidthFromCap(meta.nbw_cap ?? byPrefix.get(parentPrefix)?.nbw_cap),
        sideband: (meta.nctrlsb ?? byPrefix.get(parentPrefix)?.nctrlsb) === 'upper' ? 'upper' : 'lower',
      });
    }

    return radios.sort((a, b) => a.nvramPrefix.localeCompare(b.nvramPrefix));
  }

  /**
   * Turns all wireless radios on or off immediately using `/sbin/radio`.
   */
  async setAllRadios(enabled: boolean): Promise<CommandResult> {
    return this.runShell(enabled ? '/sbin/radio on' : '/sbin/radio off');
  }

  /**
   * Toggles all wireless radios on or off using `/sbin/radio toggle`.
   */
  async toggleAllRadios(): Promise<CommandResult> {
    return this.runShell('/sbin/radio toggle');
  }

  /**
   * Enables or disables a specific wireless radio or virtual SSID interface
   * (e.g. "eth1", "eth2", "wl0.1") via `wl -i <ifname> radio on|off`.
   */
  async setRadio(
    ifname: string,
    enabled: boolean,
    nvramPrefix?: string
  ): Promise<CommandResult> {
    const cleanIf = sanitizeIfname(ifname);
    const cmd = `wl -i ${cleanIf} radio ${enabled ? 'on' : 'off'}`;
    const result = await this.runShell(cmd);

    if (nvramPrefix && WL_PREFIX_REGEX.test(nvramPrefix)) {
      await this.setNvram({ [`${nvramPrefix}_radio`]: enabled ? '1' : '0' });
    }

    return result;
  }

  /**
   * Toggles a specific wireless interface (e.g. "eth1", "eth2", "wl0.1")
   * based on its current `wl -i <ifname> radio` state.
   */
  async toggleRadio(ifname: string): Promise<CommandResult> {
    const cleanIf = sanitizeIfname(ifname);
    const cmd = `[ $(wl -i ${cleanIf} radio | grep -Eo '[0-1]$') -eq 1 ] && wl -i ${cleanIf} radio on || wl -i ${cleanIf} radio off`;
    return this.runShell(cmd);
  }

  /**
   * Enables or disables all interfaces broadcasting a specific SSID.
   */
  async setSsidRadio(ssid: string, enabled: boolean): Promise<CommandResult> {
    const safeSsid = ssid.replace(/["$`\\]/g, '');
    if (!safeSsid) {
      throw new Error('SSID cannot be empty.');
    }
    const action = enabled ? 'on' : 'off';
    const cmd = `nvram show 2>/dev/null | grep "_ssid=${safeSsid}$" | while read line; do wl -i $(echo "$line" | cut -d= -f1 | cut -d_ -f1) radio ${action}; done`;
    return this.runShell(cmd);
  }

  /**
   * Configures the wireless mode (`ap`, `sta`, `wet`, `psta`, `wds`) and optional
   * SSID/security settings on a specific radio (`wl0`, `wl1`, etc.).
   */
  async setRadioMode(
    nvramPrefix: string,
    options: RadioModeOptions
  ): Promise<{ ok: boolean; status: number }> {
    const prefix = assertWlPrefix(nvramPrefix);
    const vars: Record<string, string> = {
      [`${prefix}_mode`]: options.mode,
      [`${prefix}_radio`]: options.enabled === false ? '0' : '1',
    };

    if (options.ssid !== undefined) {
      vars[`${prefix}_ssid`] = options.ssid;
    }
    if (options.channel !== undefined) {
      vars[`${prefix}_channel`] = String(options.channel);
    }

    const secMode =
      options.securityMode ?? (options.wpaKey ? 'wpa2_personal' : undefined);
    if (secMode) {
      vars[`${prefix}_security_mode`] = secMode;
    }
    if (options.crypto) {
      vars[`${prefix}_crypto`] = options.crypto;
    } else if (secMode && secMode !== 'disabled') {
      vars[`${prefix}_crypto`] = 'aes';
    }
    if (options.bandwidth) {
      vars[`${prefix}_nbw_cap`] = bandwidthToCap(options.bandwidth);
    }
    if (options.wpaKey !== undefined) {
      vars[`${prefix}_wpa_psk`] = options.wpaKey;
    }

    // FreshTomato recommends disabling band steering when a radio is in sta/wet/psta mode
    if (options.mode === 'sta' || options.mode === 'wet' || options.mode === 'psta') {
      vars.wl_bsteering = '0';
    }

    const service =
      options.restartService ??
      (options.mode === 'sta' ? 'net-restart' : 'wireless-restart');

    const res = await this.setNvram(vars, service);
    if (options.commit) {
      await this.commitNvram();
    }
    return res;
  }

  /**
   * Configures a dual-band FreshTomato router to connect one radio to an upstream
   * WiFi network in Wireless Client mode (`sta`) and rebroadcast a local WiFi
   * network on the other radio in Access Point mode (`ap`).
   */
  async configureWirelessRepeater(
    config: RepeaterConfig
  ): Promise<{ ok: boolean; status: number }> {
    const clientPrefix = assertWlPrefix(config.clientRadio.nvramPrefix);
    const apPrefix = assertWlPrefix(config.apRadio.nvramPrefix);

    if (clientPrefix === apPrefix) {
      throw new Error('clientRadio and apRadio must be different physical radios (e.g. wl0 and wl1).');
    }

    const clientSec =
      config.clientRadio.securityMode ??
      (config.clientRadio.wpaKey ? 'wpa2_personal' : 'disabled');
    const apSec =
      config.apRadio.securityMode ??
      (config.apRadio.wpaKey ? 'wpa2_personal' : 'disabled');

    const vars: Record<string, string> = {
      // Disable band steering when using Wireless Client mode
      wl_bsteering: '0',

      // Upstream Wireless Client (STA) radio
      [`${clientPrefix}_radio`]: '1',
      [`${clientPrefix}_mode`]: 'sta',
      [`${clientPrefix}_ssid`]: config.clientRadio.ssid,
      [`${clientPrefix}_security_mode`]: clientSec,
      [`${clientPrefix}_crypto`]:
        config.clientRadio.crypto ?? (clientSec === 'disabled' ? 'aes' : 'aes'),

      // Local Rebroadcast Access Point (AP) radio
      [`${apPrefix}_radio`]: '1',
      [`${apPrefix}_mode`]: 'ap',
      [`${apPrefix}_ssid`]: config.apRadio.ssid,
      [`${apPrefix}_security_mode`]: apSec,
      [`${apPrefix}_crypto`]:
        config.apRadio.crypto ?? (apSec === 'disabled' ? 'aes' : 'aes'),
    };

    if (config.clientRadio.wpaKey && clientSec !== 'disabled') {
      vars[`${clientPrefix}_wpa_psk`] = config.clientRadio.wpaKey;
    }
    if (config.clientRadio.channel !== undefined) {
      vars[`${clientPrefix}_channel`] = String(config.clientRadio.channel);
    }

    if (config.apRadio.wpaKey && apSec !== 'disabled') {
      vars[`${apPrefix}_wpa_psk`] = config.apRadio.wpaKey;
    }
    if (config.apRadio.channel !== undefined) {
      vars[`${apPrefix}_channel`] = String(config.apRadio.channel);
    }

    // Bind WAN0 to Wireless Client mode if requested (default: true)
    if (config.clientRadio.configureWanDhcp !== false) {
      vars.wan_proto = 'dhcp';
      if (config.clientRadio.ifname) {
        vars.wan_sta = sanitizeIfname(config.clientRadio.ifname);
      }
    }

    const res = await this.setNvram(vars, 'net-restart');
    if (config.commit !== false) {
      await this.commitNvram();
    }
    return res;
  }

  /**
   * Updates SSID / channel / security / passphrase for a radio without changing its mode.
   * (Ported from the QuickUI embedded client.)
   */
  async setRadioConfig(
    nvramPrefix: string,
    cfg: RadioConfigUpdate,
    restartService: 'wireless-restart' | 'net-restart' = 'wireless-restart'
  ): Promise<CommandResult> {
    const prefix = assertWlPrefix(nvramPrefix);
    const vars: Record<string, string> = {};
    if (cfg.ssid !== undefined) vars[`${prefix}_ssid`] = cfg.ssid;
    if (cfg.channel !== undefined) vars[`${prefix}_channel`] = String(cfg.channel);
    if (cfg.securityMode !== undefined) {
      vars[`${prefix}_security_mode`] = cfg.securityMode;
    }
    if (cfg.crypto !== undefined) {
      vars[`${prefix}_crypto`] = cfg.crypto;
    }
    if (cfg.bandwidth !== undefined) {
      vars[`${prefix}_nbw_cap`] = bandwidthToCap(cfg.bandwidth);
    }
    if (cfg.wpaKey !== undefined) vars[`${prefix}_wpa_psk`] = cfg.wpaKey;
    await this.setNvram(vars, restartService);
    return {
      ok: true,
      status: 200,
      command: `nvram set ${Object.keys(vars).join(' ')} && service ${restartService}`,
      output: `Updated ${prefix} settings`,
    };
  }

  /** Legal control channels for a radio, from the driver's own regulatory table. */
  async getChannelOptions(ifname: string, width: 20 | 40 | 80 = 20, sideband: 'upper' | 'lower' = 'lower'): Promise<ChannelOptions> {
    const res = await this.runShell(`wl -i ${sanitizeIfname(ifname)} chanspecs 2>/dev/null`);
    const channels = parseChanspecs(res.output, width, sideband);
    return { channels, fromDriver: channels.length > 0 };
  }

  /**
   * Spectrum scan: every BSSID heard on a radio, with channel width. Briefly pauses Wi-Fi on that
   * band (~2–3 s) while the radio sweeps. Kept short to stay under the shell.cgi length limit.
   */
  async scanSpectrum(ifname: string, waitSeconds = 3): Promise<ScanNetwork[]> {
    const i = sanitizeIfname(ifname);
    const wait = Math.max(1, Math.min(6, Math.round(waitSeconds)));
    const res = await this.runShell(`wl -i ${i} scan >/dev/null 2>&1; sleep ${wait}; wl -i ${i} scanresults 2>/dev/null`, { timeoutMs: 20000 });
    return parseScanResults(res.output);
  }

  /** Scans for nearby networks using `wl scan` / `wl scanresults` on a physical interface. */
  async scanWifi(ifname: string): Promise<WifiScanResult[]> {
    const cleanIf = sanitizeIfname(ifname);
    const res = await this.runShell(
      `wl -i ${cleanIf} scan >/dev/null 2>&1; sleep 2; wl -i ${cleanIf} scanresults 2>/dev/null || true`
    );
    const results: WifiScanResult[] = [];
    let current: Partial<WifiScanResult> = {};
    const flush = () => {
      if (current.ssid) {
        results.push({
          ssid: current.ssid,
          bssid: current.bssid ?? '',
          channel: current.channel ?? 'Auto',
          rssi: current.rssi ?? -70,
        });
      }
    };

    for (const line of res.output.split(/\r?\n/)) {
      const ssidM = line.match(/SSID:\s*"(.*)"/);
      if (ssidM && !/BSSID/.test(line)) {
        flush();
        current = { ssid: ssidM[1] };
      }
      const bssidM = line.match(/BSSID:\s*([0-9A-Fa-f:]{17})/);
      if (bssidM) current.bssid = bssidM[1].toUpperCase();
      const rssiM = line.match(/RSSI:\s*(-?\d+)/);
      if (rssiM) current.rssi = Number(rssiM[1]);
      const chM = line.match(/Channel:\s*(\d+)/i);
      if (chM) current.channel = chM[1];
    }
    flush();

    // Keep the strongest entry per SSID
    const best = new Map<string, WifiScanResult>();
    for (const r of results) {
      if (!r.ssid.trim()) continue;
      const prev = best.get(r.ssid);
      if (!prev || r.rssi > prev.rssi) best.set(r.ssid, r);
    }
    return Array.from(best.values()).sort((a, b) => b.rssi - a.rssi);
  }

  /** Lists MACs associated with each wireless interface (`wl assoclist`), with RSSI when available. */
  async listWirelessClients(): Promise<WirelessAssociation[]> {
    const res = await this.runShell(
      [
        'for i in $(nvram get wl_ifnames) $(nvram get wl0_vifs) $(nvram get wl1_vifs); do',
        '  for m in $(wl -i $i assoclist 2>/dev/null | awk \'{print $2}\'); do',
        '    echo "$i $m $(wl -i $i rssi $m 2>/dev/null)";',
        '  done;',
        'done',
      ].join(' ')
    );
    const out: WirelessAssociation[] = [];
    for (const line of res.output.split(/\r?\n/)) {
      const [ifname, mac, rssi] = line.trim().split(/\s+/);
      if (ifname && mac && isValidMac(mac)) {
        const n = Number(rssi);
        out.push({ ifname, mac: mac.toUpperCase(), rssi: Number.isFinite(n) && n < 0 ? n : undefined });
      }
    }
    return out;
  }

  /** Returns null when this firmware build has no band steering (key absent, e.g. R6400 SDK6). */
  async getBandSteering(): Promise<boolean | null> {
    const present = await this.nvramKeysPresent(['wl_bsteering']);
    if (!present.has('wl_bsteering')) return null;
    const res = await this.runShell('nvram get wl_bsteering 2>/dev/null');
    return res.output.trim() === '1';
  }

  async setBandSteering(enabled: boolean): Promise<CommandResult> {
    await this.setNvram({ wl_bsteering: enabled ? '1' : '0' }, 'wireless-restart');
    return {
      ok: true,
      status: 200,
      command: `nvram set wl_bsteering=${enabled ? 1 : 0} && service wireless-restart`,
      output: `Band steering ${enabled ? 'enabled' : 'disabled'}`,
    };
  }

  // ---------------------------------------------------------------------------
  // Access Restriction rules
  // ---------------------------------------------------------------------------

  async toggleAccessRule(rule: AccessRule, enabled = !rule.enabled): Promise<CommandResult> {
    const f = rule.raw.split('|');
    f[0] = enabled ? '1' : '0';
    const nextRaw = f.join('|');
    await this.setNvram({ [`rrule${rule.slot}`]: nextRaw }, 'restrict-restart');
    return {
      ok: true,
      status: 200,
      command: `nvram set rrule${rule.slot}="${nextRaw}" && service restrict-restart`,
      output: `${enabled ? 'Enabled' : 'Disabled'} rrule${rule.slot}`,
    };
  }

  async deleteAccessRule(slot: number): Promise<CommandResult> {
    const safeSlot = Math.trunc(slot);
    if (!(safeSlot >= 0 && safeSlot < 100)) throw new Error(`Invalid rule slot: ${slot}`);
    const res = await this.runShell(`nvram unset rrule${safeSlot} && service restrict restart`);
    this.onNvramWrite?.([`rrule${safeSlot}`], false);
    return res;
  }

  /**
   * Creates or replaces an Access Restriction rule. When `existingRaw` is given, fields the
   * UI does not edit (web filters, protocol rules) are preserved.
   */
  async saveAccessRule(input: AccessRuleInput, existingRaw?: string): Promise<CommandResult> {
    const slot = Math.trunc(input.slot);
    if (!(slot >= 0 && slot < 100)) throw new Error(`Invalid rule slot: ${input.slot}`);
    // Layout as written by FreshTomato itself: en|start|end|days|targets|http|proto|exts|desc
    const fields = existingRaw ? existingRaw.split('|') : ['', '', '', '', '', '', '', '0', ''];
    while (fields.length < 9) fields.push('');
    const safeDesc = input.description.replace(/[|<>]/g, ' ').trim().slice(0, 32) || `Rule ${slot}`;
    const targets = input.targets
      .map((t) => (isValidMac(t) ? normalizeMac(t) : t.replace(/[^0-9a-zA-Z.:/-]/g, '')))
      .filter(Boolean);
    fields[0] = input.enabled ? '1' : '0';
    fields[1] = String(Math.trunc(input.startMinutes));
    fields[2] = String(Math.trunc(input.endMinutes));
    fields[3] = String(input.daysMask & 127);
    fields[4] = targets.join('>');
    fields[fields.length - 1] = safeDesc;
    const raw = fields.join('|');
    await this.setNvram({ [`rrule${slot}`]: raw }, 'restrict-restart');
    return {
      ok: true,
      status: 200,
      command: `nvram set rrule${slot}="${raw}" && service restrict-restart`,
      output: `Saved rrule${slot}`,
    };
  }

  // ---------------------------------------------------------------------------
  // Backup / Restore / System
  // ---------------------------------------------------------------------------

  /**
   * Reads every NVRAM variable with its true value. `nvram show` alone is ambiguous for
   * multi-line values (scripts, certificates): their continuation lines look like new keys.
   * So key names come from `nvram show`, values from `nvram get`, and multi-line values are
   * escaped. Names that `nvram get` cannot resolve (continuation-line artefacts) and empty
   * values are dropped.
   */
  async exportNvram(): Promise<{ entries: Record<string, string>; multilineKeys: Set<string>; keys: Set<string> }> {
    // `nvram show` (short, proven on FreshTomato) gives every key; multi-line values are then
    // re-read exactly with `nvram get`, since their text in `nvram show` is ambiguous.
    const show = await this.runShell('nvram show 2>/dev/null', { timeoutMs: Math.max(this.timeoutMs, 30_000) });
    const parsed = parseNvramShow(show.output);
    const entries: Record<string, string> = {};
    const multilineKeys = new Set<string>();
    const keys = new Set<string>();
    for (const [key, e] of parsed.byKey) {
      keys.add(key);
      if (e.multiline) multilineKeys.add(key);
      else if (e.value !== '') entries[key] = e.value;
    }
    for (const key of multilineKeys) {
      if (!/^[A-Za-z0-9_.:/-]+$/.test(key)) continue;
      // runShell trims the reply; values here never rely on leading/trailing whitespace
      const res = await this.runShell(`nvram get ${shellQuote(key)}`);
      if (res.output !== '') entries[key] = res.output;
    }
    return { entries, multilineKeys, keys };
  }

  async backupNvram(): Promise<{ filename: string; content: string }> {
    const { entries } = await this.exportNvram();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return {
      filename: `freshtomato-nvram-backup-${stamp}.txt`,
      content: serializeNvramBackup(entries, { model: entries.t_model_name }),
    };
  }

  /**
   * Writes `key=value` pairs back with `nvram set` (shell, so keys outside tomato.cgi's
   * allowlist can be restored). Protected hardware/boot keys and invalid values are always
   * refused; device-specific keys (VLAN layout, interface bindings, LAN IP, admin access)
   * are only written when `includeHighRisk` is true. Does NOT commit.
   */
  async restoreNvram(
    entries: Record<string, string>,
    options: { includeHighRisk?: boolean; format?: 'v2' | 'legacy' } = {}
  ): Promise<CommandResult> {
    // Re-plan against the live router so only existing keys are ever written
    const current = await this.exportNvram();
    const plan = planNvramRestore(entries, {
      existingKeys: current.keys,
      multilineKeys: current.multilineKeys,
      format: options.format ?? 'legacy',
    });
    const toWrite: Record<string, string> = { ...plan.apply };
    if (options.includeHighRisk) for (const h of plan.highRisk) toWrite[h.key] = h.value;
    const keys = Object.keys(toWrite);
    await this.shellSetNvram(toWrite);
    if (keys.length) this.onNvramWrite?.(keys, false);
    const skipped = plan.skippedProtected.length + plan.invalid.length + (options.includeHighRisk ? 0 : plan.highRisk.length);
    return {
      ok: true,
      status: 200,
      command: `nvram set (${keys.length} variables)`,
      output: `Restored ${keys.length} NVRAM variables (not yet committed); skipped ${skipped}`,
    };
  }

  /**
   * `nvram set` over the shell while keeping every command under MAX_SHELL_COMMAND:
   * short assignments are batched; a long value is appended to a temp file in quoted
   * pieces and then set from it.
   */
  private async shellSetNvram(vars: Record<string, string>): Promise<void> {
    let batch: string[] = [];
    let batchLen = 0;
    const flush = async () => {
      if (batch.length) await this.runShell(batch.join('; '));
      batch = [];
      batchLen = 0;
    };
    for (const [key, value] of Object.entries(vars)) {
      if (!/^[A-Za-z0-9_.:/-]+$/.test(key)) throw new Error(`Invalid NVRAM key: ${key}`);
      const cmd = `nvram set ${key}=${shellQuote(value)}`;
      if (cmd.length <= MAX_SHELL_COMMAND) {
        if (batchLen + cmd.length + 2 > MAX_SHELL_COMMAND) await flush();
        batch.push(cmd);
        batchLen += cmd.length + 2;
        continue;
      }
      await flush();
      const tmp = '/tmp/.ftreact_nv';
      await this.runShell(`: > ${tmp}`);
      // Quoting can expand a piece (each ' becomes 4 chars), so size pieces conservatively
      const pieceLen = Math.floor((MAX_SHELL_COMMAND - 40) / 4);
      for (let i = 0; i < value.length; i += pieceLen) {
        await this.runShell(`printf '%s' ${shellQuote(value.slice(i, i + pieceLen))} >> ${tmp}`);
      }
      // $(cat) drops trailing newlines; FreshTomato values that end in newlines are
      // calibration keys, which are protected and never written.
      await this.runShell(`nvram set ${key}="$(cat ${tmp})"; rm -f ${tmp}`);
    }
    await flush();
  }

  /** Returns which of the given keys exist in NVRAM (even with an empty value). */
  async nvramKeysPresent(keys: string[]): Promise<Set<string>> {
    const safe = keys.filter((k) => /^[A-Za-z0-9_.]+$/.test(k));
    if (!safe.length) return new Set();
    const res = await this.runShell(
      `nvram show 2>/dev/null | grep -oE '^(${safe.map((k) => k.replace(/\./g, '\\.')).join('|')})=' | sed 's/=$//'`
    );
    return new Set(res.output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  }

  /** Reads several NVRAM variables in one shell call. */
  async getNvramValues(keys: string[]): Promise<Record<string, string>> {
    const safe = keys.filter((k) => /^[A-Za-z0-9_.]+$/.test(k));
    if (!safe.length) return {};
    const res = await this.runShell(
      `for k in ${safe.join(' ')}; do echo "$k=$(nvram get $k 2>/dev/null)"; done`
    );
    return parseKeyValues(res.output);
  }

  /**
   * One lightweight shell call with everything the dashboard needs: uptime, CPU ticks,
   * memory, temperature, WAN counters, WAN settings and an internet reachability ping.
   */
  async getSystemSnapshot(options: { internet?: boolean } = {}): Promise<SystemSnapshot> {
    const wanKeys = [
      'wan_proto',
      'wan_ipaddr',
      'wan_netmask',
      'wan_gateway',
      'wan_gateway_get',
      'wan_get_dns',
      'wan_dns',
      'wan_sta',
      'wan_iface',
      'wan_ifname',
    ];
    // Several short, independent commands instead of one long script: each uses only
    // constructs already proven on FreshTomato (cat, grep, the nvram get loop), and a part
    // that fails leaves the others intact. httpd handles requests one at a time, so these
    // run sequentially.
    const parts: Record<string, string> = {};
    const run = async (name: string, cmd: string) => {
      try {
        parts[name] = (await this.runShell(cmd)).output;
      } catch (err) {
        parts[name] = '';
        if (name === 'proc') throw err; // connection-level failure: surface it
      }
      return parts[name];
    };

    const proc = await run('proc', 'cat /proc/uptime; cat /proc/loadavg; head -n 1 /proc/stat; grep -E "^(MemTotal|MemFree|Buffers|Cached):" /proc/meminfo');
    const nv = parseKeyValues(await run('nvram', `for k in ${wanKeys.join(' ')}; do echo "$k=$(nvram get $k 2>/dev/null)"; done`));
    const netdev = await run('netdev', 'cat /proc/net/dev');
    // Prefer FreshTomato's own status data (exact numbers its GUI shows); fall back to sensors via shell
    let status: StatusData | null = null;
    try {
      status = await this.getStatusData();
    } catch {
      status = null;
    }
    const statusTemps = status && (status.cpuTempC !== null || status.radioTemps.length > 0) ? status : null;
    // Labelled lines: CPU sensor (often absent, e.g. R6400), thermal zone, then each radio's own sensor
    const temp = statusTemps ? '' : await run(
      'temp',
      'echo "dmu=$(cat /proc/dmu/temperature 2>/dev/null)"; echo "tz=$(cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null)"; for i in $(nvram get wl_ifnames); do echo "wl:$i=$(wl -i $i phy_tempsense 2>/dev/null)"; done'
    );
    const inet = options.internet === false
      ? ''
      : await run('inet', 'ping -c 1 -W 2 1.1.1.1 >/dev/null 2>&1 && echo up || ping -c 1 -W 2 8.8.8.8 >/dev/null 2>&1 && echo up || echo down');

    // --- /proc: uptime, load, cpu, memory
    let uptime: number | null = null;
    let load: [number, number, number] = [0, 0, 0];
    let cpuTicks: SystemSnapshot['cpuTicks'] = null;
    const mem: Record<string, number> = {};
    for (const line of proc.split(/\r?\n/)) {
      const t = line.trim();
      let m: RegExpMatchArray | null;
      if (uptime === null && (m = t.match(/^(\d+(?:\.\d+)?)\s+\d+(?:\.\d+)?$/))) uptime = Number(m[1]);
      else if ((m = t.match(/^(\d+\.\d+)\s+(\d+\.\d+)\s+(\d+\.\d+)\s+\d+\/\d+/))) load = [Number(m[1]), Number(m[2]), Number(m[3])];
      else if (/^cpu\s/.test(t)) {
        const f = t.split(/\s+/).slice(1).map(Number);
        if (f.length >= 4 && f.every(Number.isFinite)) cpuTicks = { total: f.reduce((a, b) => a + b, 0), idle: f[3] + (f[4] ?? 0) };
      } else if ((m = t.match(/^(MemTotal|MemFree|Buffers|Cached):\s+(\d+)/))) mem[m[1]] = Number(m[2]);
    }
    if (uptime === null) {
      const sample = Object.entries(parts)
        .map(([k, v]) => `[${k}] ${v.slice(0, 160) || '(empty)'}`)
        .join('\n');
      const err = new Error(`Status output not recognised. Raw replies:\n${sample}`);
      err.name = 'StatusParseError';
      throw err;
    }

    // --- WAN counters from /proc/net/dev
    const wanIfname = nv.wan_iface || nv.wan_ifname || '';
    let rx = 0;
    let tx = 0;
    for (const line of netdev.split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx < 0 || !wanIfname || line.slice(0, idx).trim() !== wanIfname) continue;
      const f = line.slice(idx + 1).trim().split(/\s+/).map(Number);
      rx = f[0] || 0;
      tx = f[8] || 0;
    }

    // --- temperature
    const tkv = parseKeyValues(temp);
    let temperatureC: number | null = null;
    // /proc/dmu/temperature (Broadcom ARM): either text like "CPU temperature : 62°C" or a bare
    // number in tenths of a degree (e.g. "620"), depending on the build.
    const dmuRaw = (tkv.dmu ?? '').trim();
    const dmuUnit = dmuRaw.match(/(-?\d+(?:\.\d+)?)\s*(?:°|\u00f8|\ufffd)?\s*C\b/i);
    const dmuBare = dmuRaw.match(/^(-?\d+(?:\.\d+)?)$/);
    if (dmuUnit) temperatureC = Number(dmuUnit[1]);
    else if (dmuBare) {
      const n = Number(dmuBare[1]);
      temperatureC = n > 150 ? n / 10 : n;
    } else if (dmuRaw) {
      const n = dmuRaw.match(/(-?\d+(?:\.\d+)?)/);
      if (n) temperatureC = Number(n[1]);
    }
    else if (/^-?\d+$/.test((tkv.tz ?? '').trim())) {
      const n = Number(tkv.tz.trim());
      temperatureC = n > 1000 ? n / 1000 : n;
    }
    // `wl -i eth2 phy_tempsense` → "55 (0x37)". This is a raw sensor value; FreshTomato's
    // status page shows raw / 2 + 20 °C (an R6400 reading 55 raw is shown as 47 °C).
    const radioTemps: { ifname: string; celsius: number }[] = [];
    for (const [k, v] of Object.entries(tkv)) {
      if (!k.startsWith('wl:')) continue;
      const m = v.trim().match(/^(-?\d+)\b/);
      const raw = m ? Number(m[1]) : NaN;
      if (!Number.isFinite(raw) || raw <= 0) continue;
      const celsius = Math.floor(raw / 2 + 20);
      if (celsius > -40 && celsius < 150) radioTemps.push({ ifname: k.slice(3), celsius });
    }

    if (statusTemps) {
      temperatureC = statusTemps.cpuTempC;
      radioTemps.splice(0, radioTemps.length, ...statusTemps.radioTemps);
    }

    const dnsRaw = (nv.wan_get_dns || nv.wan_dns || '').trim();
    const inetState = inet.trim().split(/\s+/).pop();
    return {
      uptimeSeconds: uptime,
      loadAverage: load,
      cpuTicks,
      memory: {
        totalKb: mem.MemTotal ?? 0,
        freeKb: mem.MemFree ?? 0,
        buffersKb: mem.Buffers ?? 0,
        cachedKb: mem.Cached ?? 0,
      },
      temperatureC,
      radioTemps,
      status,
      wanIfname,
      wanRxBytes: rx,
      wanTxBytes: tx,
      internetReachable: inetState === 'up' ? true : inetState === 'down' ? false : null,
      wan: {
        proto: nv.wan_proto || 'dhcp',
        ipaddr: nv.wan_ipaddr || '',
        netmask: nv.wan_netmask || '',
        gateway: nv.wan_gateway_get || nv.wan_gateway || '',
        dns: dnsRaw ? dnsRaw.split(/[\s,]+/).filter(Boolean) : [],
        staIfname: nv.wan_sta || '',
      },
      timestamp: Date.now(),
    };
  }

  async getRouterInfo(): Promise<RouterInfo> {
    const res = await this.runShell(
      [
        'for k in t_model_name model router_name os_version os_date lan_hwaddr et0macaddr; do echo "$k=$(nvram get $k 2>/dev/null)"; done',
        'echo "nvsize=$(nvram show 2>&1 >/dev/null | grep -i size)"',
      ].join('; ')
    );
    const kv = parseKeyValues(res.output);
    const size = (kv.nvsize ?? '').match(/(\d+)\s*bytes\s*\((\d+)\s*left\)/i);
    return {
      model: kv.t_model_name || kv.model || 'FreshTomato Router',
      routerName: kv.router_name || 'FreshTomato',
      firmware: kv.os_version || '',
      firmwareDate: kv.os_date || '',
      lanMac: (kv.lan_hwaddr || kv.et0macaddr || '').toUpperCase(),
      nvramUsedBytes: size ? Number(size[1]) : null,
      nvramFreeBytes: size ? Number(size[2]) : null,
    };
  }

  async getLanConfig(): Promise<LanConfig> {
    const kv = await this.getNvramValues([
      'lan_ipaddr',
      'lan_netmask',
      'lan_proto',
      'dhcpd_startip',
      'dhcpd_endip',
      'dhcp_start',
      'dhcp_num',
      'dhcp_lease',
      'wan_dns',
      'wan_dns_auto',
    ]);
    const ip = kv.lan_ipaddr || '192.168.1.1';
    const base = ip.split('.').slice(0, 3).join('.');
    let start = kv.dhcpd_startip || '';
    let end = kv.dhcpd_endip || '';
    if (!start && kv.dhcp_start) {
      const s = Number(kv.dhcp_start);
      const n = Number(kv.dhcp_num) || 50;
      start = `${base}.${s}`;
      end = `${base}.${s + n - 1}`;
    }
    return {
      ipaddr: ip,
      netmask: kv.lan_netmask || '255.255.255.0',
      dhcpEnabled: (kv.lan_proto || 'dhcp') === 'dhcp',
      dhcpStart: start,
      dhcpEnd: end,
      leaseMinutes: Number(kv.dhcp_lease) || 1440,
      // wan_dns is ignored by the firmware while wan_dns_auto=1
      dnsServers: kv.wan_dns_auto === '0' ? (kv.wan_dns || '').split(/\s+/).filter(Boolean) : [],
      storedDnsServers: (kv.wan_dns || '').split(/\s+/).filter(Boolean),
    };
  }

  async setLanConfig(update: LanConfigUpdate): Promise<CommandResult> {
    const vars: Record<string, string> = {};
    if (update.dhcpEnabled !== undefined) vars.lan_proto = update.dhcpEnabled ? 'dhcp' : 'static';
    if (update.dhcpStart !== undefined) vars.dhcpd_startip = assertIpv4(update.dhcpStart);
    if (update.dhcpEnd !== undefined) vars.dhcpd_endip = assertIpv4(update.dhcpEnd);
    if (update.leaseMinutes !== undefined) vars.dhcp_lease = String(Math.max(1, Math.trunc(update.leaseMinutes)));
    if (update.dnsServers !== undefined) {
      if (update.dnsServers.length) {
        vars.wan_dns = update.dnsServers.map(assertIpv4).join(' ');
        vars.wan_dns_auto = '0';
      } else {
        vars.wan_dns_auto = '1'; // back to ISP DNS; keep the old list in wan_dns untouched
      }
    }
    await this.setNvram(vars, 'dnsmasq-restart');
    return {
      ok: true,
      status: 200,
      command: `nvram set ${Object.keys(vars).join(' ')} && service dnsmasq-restart`,
      output: 'LAN settings applied',
    };
  }

  async setWanConfig(update: WanConfigUpdate): Promise<CommandResult> {
    const vars: Record<string, string> = { wan_proto: update.proto };
    if (update.proto === 'static') {
      vars.wan_ipaddr = assertIpv4(update.ipaddr ?? '');
      vars.wan_netmask = assertIpv4(update.netmask ?? '');
      vars.wan_gateway = assertIpv4(update.gateway ?? '');
    }
    if (update.proto === 'pppoe') {
      vars.wan_ppp_username = update.pppUsername ?? '';
      if (update.pppPassword !== undefined) vars.wan_ppp_passwd = update.pppPassword;
    }
    if (update.proto === 'pptp' || update.proto === 'l2tp') {
      vars.wan_ppp_username = update.pppUsername ?? '';
      if (update.pppPassword !== undefined) vars.wan_ppp_passwd = update.pppPassword;
      vars[`wan_${update.proto}_server_ip`] = update.tunnelServer ?? '';
      vars.wan_pptp_dhcp = update.tunnelDhcp ? '1' : '0';
      if (!update.tunnelDhcp) {
        vars.wan_ipaddr = assertIpv4(update.ipaddr ?? '');
        vars.wan_netmask = assertIpv4(update.netmask ?? '');
        vars.wan_gateway = assertIpv4(update.gateway ?? '');
      }
    }
    if (update.proto === 'lte') {
      vars.wan_modem_dev = update.modemDev ?? '';
      vars.wan_modem_apn = update.modemApn ?? '';
      if (update.modemPin !== undefined && update.modemPin !== '') vars.wan_modem_pin = update.modemPin;
    }
    if (update.dns !== undefined && update.dns.length) {
      vars.wan_dns = update.dns.map(assertIpv4).join(' ');
      vars.wan_dns_auto = '0';
    }
    await this.setNvram(vars, 'wan-restart');
    return {
      ok: true,
      status: 200,
      command: `nvram set wan_proto=${update.proto} ... && service wan-restart`,
      output: 'Internet settings applied',
    };
  }

  /**
   * Moves the router's LAN address. The router applies it with `_moveip=1` and then
   * re-initialises (`_service=*`), so the old address stops answering. Read-back is
   * skipped because the router is no longer reachable there. The caller must show the
   * new address to reconnect at.
   */
  async setLanAddress(update: { ipaddr: string; netmask: string; gateway?: string; dhcpStart: string; dhcpEnd: string }): Promise<CommandResult> {
    const vars: Record<string, string> = {
      lan_ipaddr: assertIpv4(update.ipaddr),
      lan_netmask: assertIpv4(update.netmask),
      dhcpd_startip: assertIpv4(update.dhcpStart),
      dhcpd_endip: assertIpv4(update.dhcpEnd),
      dhcp_moveip: '0',
    };
    if (update.gateway) vars.lan_gateway = assertIpv4(update.gateway);
    await this.setNvram(vars, '*', { verify: false, extraParams: { _moveip: '1' } });
    return {
      ok: true,
      status: 200,
      command: 'nvram set lan_ipaddr=… lan_netmask=… && restart all (SIGHUP init)',
      output: `Router address changed to ${update.ipaddr}`,
    };
  }

  /**
   * Factory reset: POSTs mode=1 to defaults.cgi, which sets restore_defaults and reboots.
   * (mode=2, the NVRAM erase, is left to the classic interface on purpose.)
   */
  async factoryReset(): Promise<CommandResult> {
    const httpId = await this.ensureHttpId();
    await this.requestText('/defaults.cgi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ _http_id: httpId, mode: '1' }).toString(),
    });
    return { ok: true, status: 200, command: 'defaults.cgi mode=1', output: 'Restoring default settings' };
  }

  /**
   * Uploads a firmware image to upgrade.cgi, the same request the classic Upgrade page
   * makes. The router checks and writes it, then reboots. Callers must check the file
   * first (see checkFirmwareFile in firmware.ts).
   */
  async uploadFirmware(file: File, eraseSettings: boolean): Promise<CommandResult> {
    const httpId = await this.ensureHttpId();
    const form = new FormData();
    form.append('file', file, file.name);
    const params = new URLSearchParams({ _http_id: httpId, _reset: eraseSettings ? '1' : '0' });
    await this.requestText(`/upgrade.cgi?${params.toString()}`, { method: 'POST', body: form }, 15 * 60_000);
    return { ok: true, status: 200, command: `upgrade.cgi (${file.name})`, output: 'Firmware sent. The router is writing it and will reboot.' };
  }

  /** Reads the local web interface ports. */
  async getAdminPorts(): Promise<{ http: string; https: string }> {
    const values = await this.getNvramValues(['http_lanport', 'https_lanport']);
    return { http: values.http_lanport ?? '', https: values.https_lanport ?? '' };
  }

  /**
   * Changes the local HTTP and/or HTTPS port and restarts the admin service. The router
   * stops answering on the old port as this runs, so read-back is skipped.
   */
  async setAdminPorts(update: { http?: number; https?: number }): Promise<CommandResult> {
    const vars: Record<string, string> = {};
    if (update.http !== undefined) vars.http_lanport = String(update.http);
    if (update.https !== undefined) vars.https_lanport = String(update.https);
    await this.setNvram(vars, 'admin-restart', { verify: false });
    return { ok: true, status: 200, command: 'nvram set http_lanport/https_lanport && service admin-restart', output: 'Admin ports changed' };
  }

  /** Reads the static routes (`routes_static`). */
  async listStaticRoutes(): Promise<StaticRoute[]> {
    const values = await this.getNvramValues(['routes_static']);
    return parseStaticRoutes(values.routes_static ?? '');
  }

  /**
   * Replaces the whole static route table and applies it with `routing-restart`.
   * The registry validates every route before anything is sent.
   */
  async setStaticRoutes(routes: StaticRoute[]): Promise<CommandResult> {
    const raw = serializeStaticRoutes(routes);
    await this.setNvram({ routes_static: raw }, 'routing-restart');
    return {
      ok: true,
      status: 200,
      command: 'nvram set routes_static=… && service routing-restart',
      output: `${routes.length} static route${routes.length === 1 ? '' : 's'} applied`,
    };
  }

  /**
   * Writes one Dynamic DNS client slot (0–3). `value` is the packed string from
   * buildDdnsValue(); an empty string disables the client.
   */
  async setDdnsClient(slot: number, value: string): Promise<CommandResult> {
    if (!Number.isInteger(slot) || slot < 0 || slot > 3) throw new Error(`Invalid Dynamic DNS slot: ${slot}`);
    await this.setNvram({ [`ddnsx${slot}`]: value }, 'ddns-restart');
    return {
      ok: true,
      status: 200,
      command: `nvram set ddnsx${slot}=… && service ddns-restart`,
      output: value ? 'Dynamic DNS settings applied' : 'Dynamic DNS disabled',
    };
  }

  /** Reads one raw Dynamic DNS client value (slot 0–3). */
  async getDdnsClient(slot: number): Promise<string> {
    const values = await this.getNvramValues([`ddnsx${slot}`]);
    return values[`ddnsx${slot}`] ?? '';
  }

  /** Restarts a named FreshTomato service through tomato.cgi (e.g. "wan-restart"). */
  async restartService(service: string): Promise<CommandResult> {
    if (!/^[a-z0-9_-]+$/i.test(service)) throw new Error(`Invalid service name: ${service}`);
    await this.setNvram({}, service);
    return { ok: true, status: 200, command: `service ${service}`, output: `Requested ${service}` };
  }

  /** Reboots the router. The request usually times out because the router goes away. */
  async reboot(): Promise<CommandResult> {
    try {
      return await this.runShell('(sleep 1; reboot) >/dev/null 2>&1 &');
    } catch {
      return { ok: true, status: 200, command: 'reboot', output: 'Reboot requested' };
    }
  }

  // ---------------------------------------------------------------------------
  // Diagnostics (read-only helpers around runShell with sanitized input)
  // ---------------------------------------------------------------------------

  async ping(host: string, count = 4): Promise<CommandResult> {
    const safeHost = sanitizeHost(host);
    const n = Math.min(Math.max(Math.trunc(count), 1), 10);
    return this.runShell(`ping -c ${n} -W 2 ${safeHost} 2>&1`);
  }

  async dnsLookup(host: string): Promise<CommandResult> {
    return this.runShell(`nslookup ${sanitizeHost(host)} 2>&1`);
  }

  async traceroute(host: string): Promise<CommandResult> {
    return this.runShell(`traceroute -n -w 2 -m 15 ${sanitizeHost(host)} 2>&1`);
  }

  /**
   * Reads temperatures from FreshTomato's own status data (`/status-data.jsx`), the same
   * numbers Status › Overview shows. Requires the session token (_http_id).
   */
  async getStatusData(): Promise<StatusData> {
    const httpId = await this.ensureHttpId();
    const text = await this.requestText(`/status-data.jsx?_http_id=${encodeURIComponent(httpId)}`, { method: 'GET' });
    return parseStatusData(text);
  }

  /**
   * Fetches a raw admin page exactly as the router serves it (HTML with all
   * embedded data intact). Used by the capture utility to record the router's
   * own pages verbatim. Set `withHttpId` for endpoints that require the token.
   */
  async fetchPage(path: string, options: { withHttpId?: boolean } = {}): Promise<string> {
    let p = path.startsWith('/') ? path : `/${path}`;
    if (options.withHttpId) {
      const httpId = await this.ensureHttpId();
      p += `${p.includes('?') ? '&' : '?'}_http_id=${encodeURIComponent(httpId)}`;
    }
    return this.requestText(p, { method: 'GET' });
  }

  /** NVRAM needed to label switch ports (VLAN membership, which VLAN is LAN/WAN). */
  async getPortLayoutNvram(): Promise<Record<string, string>> {
    const res = await this.runShell('nvram show 2>/dev/null | grep -E "^(vlan[0-9]+ports|(lan|wan)[0-9]?_ifnames|wan[0-9]?_proto|mwan_num)="');
    return parseKeyValues(res.output);
  }

  /** Raw `nvram show` output (stderr included for the size line). Parse with parseNvramShow(). */
  async getNvramShow(): Promise<CommandResult> {
    return this.runShell('nvram show 2>&1', { timeoutMs: Math.max(this.timeoutMs, 30_000) });
  }

  async getArpTable(): Promise<CommandResult> {
    return this.runShell('cat /proc/net/arp');
  }

  async getInterfaces(): Promise<CommandResult> {
    return this.runShell('ifconfig 2>/dev/null || ip addr');
  }

  async getConnectionStatus(): Promise<CommandResult> {
    return this.runShell(
      [
        'echo "== Routes =="; route -n 2>/dev/null || ip route',
        'echo; echo "== Tracked connections =="; cat /proc/sys/net/netfilter/nf_conntrack_count 2>/dev/null || cat /proc/sys/net/ipv4/netfilter/ip_conntrack_count 2>/dev/null',
        'echo; echo "== DNS =="; cat /etc/resolv.conf 2>/dev/null',
      ].join('; ')
    );
  }

  /** Pending requests run one at a time, matching the router's single-threaded httpd. */
  private requestQueue: Promise<unknown> = Promise.resolve();

  private requestText(path: string, init: RequestInit, timeoutMs = this.timeoutMs): Promise<string> {
    const run = this.requestQueue.then(() => this.sendRequest(path, init, timeoutMs));
    this.requestQueue = run.catch(() => undefined);
    return run;
  }

  private async sendRequest(path: string, init: RequestInit, timeoutMs: number): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await this.fetchFn(`${this.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          Authorization: this.authHeader,
          ...(init.headers ?? {}),
        },
      });

      if (!response.ok) {
        throw new FreshTomatoError(
          `Router returned HTTP ${response.status} for ${path}`,
          response.status,
          path
        );
      }

      return await response.text();
    } finally {
      clearTimeout(timer);
    }
  }
}
