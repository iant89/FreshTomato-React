/**
 * Simulation configuration model — shared by the simulator server and the React
 * config UI. Everything is JSON-serialisable so configs can be saved/loaded.
 *
 * Time-varying metrics are described by a FluctSpec: a base value plus a
 * fluctuation mode. The engine in fluctuation.ts turns a spec into a value at a
 * given time, deterministically (seeded), so the server and the UI previews
 * always agree.
 */

export type FluctMode = 'constant' | 'sine' | 'random' | 'walk' | 'uniform' | 'sequence';

export interface FluctSpec {
  /** Centre value the signal wanders around */
  base: number;
  /** Hard clamp */
  min: number;
  max: number;
  mode: FluctMode;
  /** sine: amplitude; random: half-range per step; walk: stationary spread */
  amplitude: number;
  /** sine: wave period; random/uniform: hold time per draw; walk: correlation time; sequence: seconds per element */
  periodSec: number;
  /** Extra fast noise magnitude (0 = none) */
  jitter: number;
  /** Per-metric seed for deterministic noise */
  seed: number;
  /**
   * mode 'sequence': the value array that is slowly moved through and then
   * repeats. Interpolated smoothly between consecutive elements.
   */
  values?: number[];
}

/** Two-state (up/down) fluctuation, e.g. WAN link or device online status. */
export interface ChanceSpec {
  /** Probability the state is "up" in any slot (0..1) */
  availability: number;
  /** Duration of one decision slot (s) */
  slotSec: number;
  seed: number;
}

export interface SimSystem {
  model: string;
  routerName: string;
  firmware: string;
  firmwareDate: string;
  lanMac: string;
  cpuModel: string;
  /** Kept truncated like the firmware's own JS ("800 MHz (dual") — the GUI appends "-core)" */
  cpuClock: string;
  cfeVersion: string;
  nvramSizeBytes: number;
  /** Seconds of uptime when the simulator starts (router "has been up for") */
  initialUptimeSec: number;
  memTotalKb: number;
  cpuPercent: FluctSpec;
  memUsedPercent: FluctSpec;
  tempC: FluctSpec;
  /** One-minute load average ≈ cpuPercent/100 × cores × wander */
  loadBase: number;
}

export interface SimWan {
  proto: string;
  ipaddr: string;
  netmask: string;
  gateway: string;
  dns: string[];
  dnsAuto: boolean;
  pppUsername: string;
  pppPassword: string;
  /** Interface the WAN counters are read from (eth0 on R6400) */
  ifname: string;
  /** Set when WAN rides a wireless-client radio */
  staIfname: string;
  up: ChanceSpec;
  rxKbps: FluctSpec;
  txKbps: FluctSpec;
  /** DHCP lease length; "lease remaining" counts down from this */
  leaseSec: number;
}

export interface SimLan {
  ipaddr: string;
  netmask: string;
  dhcpEnabled: boolean;
  dhcpStart: string;
  dhcpEnd: string;
  leaseMinutes: number;
}

export interface SimPort {
  port: number;
  /** Raw etherstates value: "1000FD", "100FD", "100HD", "DOWN" */
  state: string;
  /** e.g. "WAN", "LAN 1" (informational; the UI derives roles from NVRAM) */
  role: string;
}

export interface SimRadio {
  /** NVRAM prefix: wl0, wl1, or virtual wl0.1 */
  nvramPrefix: string;
  /** Underlying interface used by `wl -i` (eth1, eth2, wl0.1) */
  ifname: string;
  band: '2.4' | '5';
  ssid: string;
  mode: string;
  channel: string;
  securityMode: string;
  wpaPsk: string;
  /** 0 = 20 MHz, 1 = 40 MHz, 3 = 80 MHz */
  nbwCap: '0' | '1' | '3';
  nctrlsb: 'upper' | 'lower';
  enabled: boolean;
  isVirtual: boolean;
  /** Fluctuating live stats (status-data.jsx wlstats) */
  rateMbps: FluctSpec;
  noiseDbm: FluctSpec;
  /** 0..1 airtime utilisation; > threshold makes status-data report severe interference */
  utilization: FluctSpec;
  tempC: FluctSpec;
}

export interface SimNeighbor {
  /** Empty string = hidden network */
  ssid: string;
  bssid: string;
  channel: number;
  widthMhz: number;
  sideband?: 'upper' | 'lower';
  rssi: FluctSpec;
  /** e.g. "WPA2-PSK", "WPA2/WPA3-SAE", "Open", "WEP" */
  security: string;
  /** b/g/n/ac/ax flags shown in scan results */
  protocols: string[];
}

export type SimClientType = 'phone' | 'laptop' | 'desktop' | 'tv' | 'tablet' | 'console' | 'iot' | 'printer';

export interface SimClient {
  id: string;
  name: string;
  mac: string;
  ip: string;
  type: SimClientType;
  /** Interface seen in ARP (br0 for bridged LAN hosts) */
  iface: string;
  /** Wireless clients are matched to radios via assoclist by MAC */
  wireless: boolean;
  /** Which radio the wireless client associates with (nvramPrefix of the radio) */
  radioPrefix?: string;
  /** Static DHCP reservation (appears in dhcpd_static) */
  reserved: boolean;
  /** Starts with an iptables FORWARD drop rule */
  blocked: boolean;
  online: ChanceSpec;
  rssi: FluctSpec;
  rxKbps: FluctSpec;
  txKbps: FluctSpec;
}

export interface SimRule {
  slot: number;
  enabled: boolean;
  /** Minutes since midnight, -1 = all day */
  startMinutes: number;
  endMinutes: number;
  /** Sun=1 … Sat=64, 127 = every day */
  daysMask: number;
  targets: string[];
  description: string;
  /** FreshTomato rrule fields the UI does not edit */
  http: string;
  proto: string;
  exts: string;
}

export interface SimQuirks {
  /**
   * R6400 quirk: shell.cgi returns an empty reply for commands longer than this
   * (0 = unlimited). Real hardware chokes around ~800 chars; the client's own
   * commands stay under ~300.
   */
  maxShellLength: number;
  /** shell.cgi / tomato.cgi / status-data.jsx require a valid _http_id */
  requireHttpId: boolean;
  /** R6400 has no CPU temp sensor (/proc/dmu/temperature missing) */
  noCpuTemp: boolean;
  /** R6400 SDK6 has no band steering (wl_bsteering key absent) */
  noBandSteering: boolean;
  /** Artificial response latency in ms (real LAN feels like 5–30 ms) */
  latencyMs: number;
  /**
   * `wl rssi <mac>` output style. 'plain' = "-45 dBm" (what the UI's parser
   * needs), 'wordy' = Broadcom's real "rssi is -45 dBm" (the UI drops it).
   */
  wlRssiStyle: 'plain' | 'wordy';
  /** Scale factor for `wl scan` sleep times (real firmware pauses ~2–3 s) */
  scanDelayScale: number;
}

export interface SimConfig {
  version: 1;
  system: SimSystem;
  wan: SimWan;
  lan: SimLan;
  ports: SimPort[];
  radios: SimRadio[];
  neighbors: SimNeighbor[];
  clients: SimClient[];
  rules: SimRule[];
  bandSteering: boolean | null;
  quirks: SimQuirks;
  /** Global fluctuation controls */
  fluctuation: {
    /** Master seed mixed into every metric seed */
    seed: number;
    /** Time multiplier: 2 = everything fluctuates twice as fast */
    speed: number;
    /** WAN byte counters integrate this fast (internal) */
  };
  /** Extra raw NVRAM keys layered onto the generated map (imported from captures) */
  extraNvram: Record<string, string>;
  /** Captured virtual files served by `cat` (e.g. /etc/motd, /proc/cpuinfo) */
  files: Record<string, string>;
}

// ---------------------------------------------------------------------------//
// Live values returned by /__sim__/api/state for the config UI readouts
// ---------------------------------------------------------------------------//

export interface LiveValues {
  now: number;
  uptimeSec: number;
  cpuPercent: number;
  memUsedPercent: number;
  load: [number, number, number];
  tempC: number;
  wan: {
    up: boolean;
    uptimeSec: number;
    leaseRemainingSec: number;
    rxKbps: number;
    txKbps: number;
  };
  radios: {
    nvramPrefix: string;
    rateMbps: number;
    noiseDbm: number;
    utilization: number;
    tempC: number;
  }[];
  clients: {
    id: string;
    online: boolean;
    rssi: number;
    rxKbps: number;
    txKbps: number;
  }[];
  ports: { port: number; state: string }[];
}

// ---------------------------------------------------------------------------//
// Capture recordings — produced by the capture utility against a real router
// and importable into the simulator (see docs/SIMULATOR.md)
// ---------------------------------------------------------------------------//

/** One point-in-time sample of everything that fluctuates on a live router. */
export interface CaptureSample {
  /** ms since epoch */
  t: number;
  uptimeSec: number;
  /** null on the first sample (no delta yet) */
  cpuPercent: number | null;
  memUsedPercent: number;
  loadAvg: [number, number, number];
  temperatureC: number | null;
  radioTemps: { ifname: string; celsius: number }[];
  wan: {
    up: boolean | null;
    ipaddr: string;
    uptimeSec: number | null;
    leaseRemainingSec: number | null;
    dns: string[];
    /** Cumulative interface counters — rates are derived on import */
    rxBytes: number;
    txBytes: number;
  };
  radios: {
    nvramPrefix: string;
    enabled: boolean;
    channel: number;
    rateMbps: number | null;
    widthMhz: number | null;
    noiseDbm: number | null;
    interference: 'acceptable' | 'severe' | null;
  }[];
  clients: {
    mac: string;
    ip: string;
    hostname: string;
    iface: string;
    online: boolean;
    isBlocked: boolean;
    rssi?: number;
  }[];
  ports: { port: number; state: string }[];
  /** Present only on scan ticks */
  neighbors?: {
    ssid: string;
    bssid: string;
    channel: number;
    widthMhz: number;
    rssi: number;
    security?: string;
    protocols?: string[];
    band: '2.4' | '5';
  }[];
}

/** One-time material copied off the router: everything embedded in its admin pages. */
export interface CaptureStatic {
  hardware: {
    model: string;
    routerName: string;
    firmware: string;
    firmwareDate: string;
    lanMac: string;
    nvramUsedBytes: number | null;
    nvramFreeBytes: number | null;
  };
  cpu: { model: string | null; clock: string | null; cfeVersion: string | null };
  /** Every NVRAM variable, true values (multi-line included) */
  nvram: Record<string, string>;
  /** Radio inventory (count, bands, config) */
  radios: {
    nvramPrefix: string;
    ifname: string;
    band: '2.4 GHz' | '5 GHz' | 'Unknown';
    ssid: string;
    mode: string;
    channel?: string;
    securityMode?: string;
    wpaKey?: string;
    bandwidth?: number;
    isVirtual: boolean;
    enabled: boolean;
  }[];
  bandSteering: boolean | null;
  lan: {
    ipaddr: string;
    netmask: string;
    dhcpEnabled: boolean;
    dhcpStart: string;
    dhcpEnd: string;
    leaseMinutes: number;
  };
  rules: {
    slot: number;
    enabled: boolean;
    startMinutes: number;
    endMinutes: number;
    daysMask: number;
    targets: string[];
    description: string;
    raw: string;
  }[];
  /** Raw /status-data.jsx text */
  statusDataRaw: string;
  /** Raw HTML of every admin page that answered (verbatim — all embedded data) */
  pages: Record<string, string>;
  /** Shell-captured files: /etc/motd, /proc/cpuinfo, led/gpio listings, … */
  files: Record<string, string>;
  /** LED / GPIO / brightness NVRAM keys (the router's "lights") */
  ledNvram: Record<string, string>;
}

export interface CaptureRecording {
  version: 1;
  startedAt: number;
  endedAt: number | null;
  intervalSec: number;
  /** Where it was captured (password is never stored) */
  source: { baseUrl: string; username: string };
  static: CaptureStatic;
  samples: CaptureSample[];
}
