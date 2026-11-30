/**
 * Mutable simulator state: NVRAM store (config baseline + runtime overrides),
 * traffic counters, boot time, iptables block rules, and the /tmp scratch file
 * used by the client's long-value NVRAM writes.
 *
 * Time-varying numbers are never stored — they are derived per request from the
 * config via shared/fluctuation.ts (deterministic in wall time).
 */
import { randomUUID } from 'node:crypto';
import {
  chanceAt,
  metricAt,
  secondsSinceDown,
  simTime,
} from '../shared/fluctuation';
import type { LiveValues, SimClient, SimConfig } from '../shared/types';
import { defaultConfig } from '../shared/defaults';

export interface ShellResult {
  output: string;
  code: number;
}

const ALWAYS_KEYS: Record<string, string> = {
  os_name: 'Tomato',
  boot_wait: 'off',
  t_features: '0x0',
  wl0_wme: 'on',
  wl0_nmode: '-1',
  wl0_gmode: '1',
  wl0_frag: '2346',
  wl0_rts: '2347',
  wl0_dtim: '1',
  wl0_plcphdr: 'long',
  wl0_reg_mode: 'off',
  wl0_afterburner: 'off',
  wl1_wme: 'on',
  wl1_nmode: '-1',
  wl1_gmode: '1',
  wl1_frag: '2346',
  wl1_rts: '2347',
  wl1_dtim: '1',
  wl1_plcphdr: 'long',
  wl1_reg_mode: 'off',
  wl1_afterburner: 'off',
  leddc: '0x000000ff',
  wl0_leddc: '0x000000ff',
  wl1_leddc: '0x000000ff',
};

/** Multi-line NVRAM value — exercises the backup/restore multi-line path. */
const SCRIPT_FIRE = [
  '# Keep the guest SSID out of the main LAN',
  'iptables -I FORWARD -i wl0.1 -j DROP',
  'iptables -I FORWARD -i wl1.1 -j DROP',
].join('\n');

export function buildBaselineNvram(config: SimConfig): Record<string, string> {
  const nv: Record<string, string> = { ...ALWAYS_KEYS };
  const s = config.system;
  nv.t_model_name = s.model;
  nv.t_model_id = s.model.replace(/\s+/g, '').toLowerCase();
  nv.model = s.model;
  nv.router_name = s.routerName;
  nv.os_version = s.firmware;
  nv.os_date = s.firmwareDate;
  nv.lan_hwaddr = s.lanMac;
  nv.et0macaddr = s.lanMac;
  nv.lan_ipaddr = config.lan.ipaddr;
  nv.lan_netmask = config.lan.netmask;
  nv.lan_proto = config.lan.dhcpEnabled ? 'dhcp' : 'static';
  nv.dhcpd_startip = config.lan.dhcpStart;
  nv.dhcpd_endip = config.lan.dhcpEnd;
  nv.dhcp_start = config.lan.dhcpStart.split('.')[3] ?? '50';
  nv.dhcp_num = String(
    (Number(config.lan.dhcpEnd.split('.')[3] ?? 100) - Number(config.lan.dhcpStart.split('.')[3] ?? 50) + 1) || 50
  );
  nv.dhcp_lease = String(config.lan.leaseMinutes); // client treats dhcp_lease as minutes

  // Static DHCP reservations: "MAC<IP<NAME<...>MAC<IP<NAME<...>"
  const reserved = config.clients.filter((c) => c.reserved);
  nv.dhcpd_static = reserved.map((c) => `${c.mac.toUpperCase()}<${c.ip}<${c.name}<`).join('>') || '';

  const wan = config.wan;
  nv.wan_proto = wan.proto;
  nv.wan_ipaddr = wan.ipaddr;
  nv.wan_netmask = wan.netmask;
  nv.wan_gateway = wan.gateway;
  nv.wan_gateway_get = wan.gateway;
  nv.wan_dns = wan.dns.join(' ');
  nv.wan_dns_auto = wan.dnsAuto ? '1' : '0';
  nv.wan_get_dns = wan.dns.join(' ');
  nv.wan_iface = wan.ifname;
  nv.wan_ifname = wan.ifname;
  if (wan.proto === 'pppoe') {
    nv.wan_ppp_username = wan.pppUsername;
    nv.wan_ppp_passwd = wan.pppPassword;
  }
  if (wan.staIfname) nv.wan_sta = wan.staIfname;

  // Port/VLAN layout for the Ports card (R6400: WAN = port 0, LAN = ports 1–4)
  nv.mwan_num = '1';
  nv.vlan1ports = '1 2 3 4 8*';
  nv.vlan2ports = '0 8*';
  nv.lan_ifnames = 'vlan1';
  nv.wan_ifnames = 'vlan2';

  const physical = config.radios.filter((r) => !r.isVirtual);
  nv.wl_ifnames = physical.map((r) => r.ifname).join(' ');
  for (const r of config.radios) {
    const p = r.nvramPrefix;
    const parent = config.radios.find((x) => x.nvramPrefix === p.split('.')[0]) ?? r;
    nv[`${p}_ifname`] = r.ifname;
    nv[`${p}_ssid`] = r.ssid;
    nv[`${p}_nband`] = parent.band === '2.4' ? '2' : '1';
    nv[`${p}_mode`] = r.mode;
    nv[`${p}_channel`] = r.channel;
    nv[`${p}_security_mode`] = r.securityMode;
    nv[`${p}_wpa_psk`] = r.wpaPsk;
    nv[`${p}_nbw_cap`] = r.nbwCap;
    nv[`${p}_nctrlsb`] = r.nctrlsb;
    nv[`${p}_radio`] = r.enabled ? '1' : '0';
    nv[`${p}_crypto`] = 'aes';
    nv[`${p}_bw`] = r.nbwCap === '3' ? '80' : r.nbwCap === '1' ? '40' : '20';
  }

  // Band steering: key absent on some builds (R6400 SDK6) or via config
  if (config.bandSteering !== null && !config.quirks.noBandSteering) {
    nv.wl_bsteering = config.bandSteering ? '1' : '0';
  }

  for (const rule of config.rules) {
    const targets = rule.targets.join('>');
    nv[`rrule${rule.slot}`] = [
      rule.enabled ? '1' : '0',
      String(rule.startMinutes),
      String(rule.endMinutes),
      String(rule.daysMask),
      targets,
      rule.http,
      rule.proto,
      rule.exts,
      rule.description,
    ].join('|');
  }

  nv.script_fire = SCRIPT_FIRE;

  // Imported capture data (filler keys, LED/GPIO keys, real scripts …) always wins
  return { ...nv, ...config.extraNvram };
}

export class SimState {
  config: SimConfig;
  /** Baseline NVRAM generated from the config */
  baseline: Record<string, string>;
  /** Writes made through the router UI (tomato.cgi / nvram set) survive config edits */
  overrides: Record<string, string>;
  /** Keys removed by `nvram unset` */
  tombstones: Set<string>;
  /** iptables FORWARD MAC drop rules */
  blockedMacs: Set<string>;
  /** /tmp/.ftreact_nv scratch buffer (client writes long values in pieces) */
  tmpFile = '';
  /** Small virtual filesystem for `echo x > /tmp/file` style writes (reset on reboot) */
  virtualFiles: Record<string, string> = {};
  /** Boot timeline: uptime = (now - bootTime) / 1000 */
  bootTime: number;
  /** While now < downUntil every router endpoint answers 503 (reboot in progress) */
  downUntil = 0;
  /** WAN byte counters integrated lazily */
  private wanRx = 1_240_000_000;
  private wanTx = 84_000_000;
  private cpuTotal = 1_000_000;
  private cpuIdle = 900_000;
  private lastCountersAt = Date.now();
  readonly httpId: string;
  readonly startedAt = Date.now();

  constructor(config: SimConfig = defaultConfig()) {
    this.config = config;
    this.baseline = buildBaselineNvram(config);
    this.overrides = {};
    this.tombstones = new Set();
    this.blockedMacs = new Set(config.clients.filter((c) => c.blocked).map((c) => c.mac.toUpperCase()));
    this.bootTime = Date.now() - config.system.initialUptimeSec * 1000;
    this.httpId = `TID${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`;
  }

  /** Rebuild the baseline after a config edit. Overrides for keys whose baseline value changed are dropped. */
  applyConfig(config: SimConfig): void {
    const next = buildBaselineNvram(config);
    for (const [k, v] of Object.entries(next)) {
      if (this.baseline[k] !== v) delete this.overrides[k];
    }
    this.config = config;
    this.baseline = next;
    for (const k of Object.keys(next)) this.tombstones.delete(k);
  }

  reboot(downMs = 4000): void {
    this.downUntil = Date.now() + downMs;
    setTimeout(() => {
      this.bootTime = this.downUntil;
      this.wanRx = 0;
      this.wanTx = 0;
      this.tmpFile = '';
      this.virtualFiles = {}; // /tmp does not survive a reboot
    }, downMs + 50);
  }

  get isDown(): boolean {
    return Date.now() < this.downUntil;
  }

  uptimeSec(): number {
    return Math.max(0, (Date.now() - this.bootTime) / 1000);
  }

  // ------------------------------------------------------------------ NVRAM

  nvramGet(key: string): string | undefined {
    if (this.tombstones.has(key)) return undefined;
    return key in this.overrides ? this.overrides[key] : this.baseline[key];
  }

  nvramSet(key: string, value: string): void {
    this.tombstones.delete(key);
    this.overrides[key] = value;
  }

  nvramUnset(key: string): void {
    delete this.overrides[key];
    this.tombstones.add(key);
  }

  nvramEntries(): Record<string, string> {
    const out: Record<string, string> = { ...this.baseline, ...this.overrides };
    for (const k of this.tombstones) delete out[k];
    return out;
  }

  /** Used bytes estimate shown by `nvram show` */
  nvramUsage(): { used: number; free: number } {
    const entries = this.nvramEntries();
    let used = 0;
    for (const [k, v] of Object.entries(entries)) used += k.length + v.length + 3;
    return { used, free: Math.max(0, this.config.system.nvramSizeBytes - used) };
  }

  // ------------------------------------------------------------- fluctuation

  wanUp(): boolean {
    return chanceAt(this.config, this.config.wan.up, Date.now());
  }

  wanUptimeSec(): number {
    return Math.min(secondsSinceDown(this.config, this.config.wan.up, Date.now()), this.uptimeSec());
  }

  clientOnline(c: SimClient): boolean {
    return chanceAt(this.config, c.online, Date.now());
  }

  /** Integrate WAN byte counters and CPU ticks lazily up to "now". */
  private integrateCounters(): void {
    const now = Date.now();
    const dtSec = Math.min(60, (now - this.lastCountersAt) / 1000);
    if (dtSec <= 0) return;
    this.lastCountersAt = now;
    const cfg = this.config;
    if (this.wanUp()) {
      this.wanRx += metricAt(cfg, cfg.wan.rxKbps, now) * 128 * dtSec; // kbps → bytes
      this.wanTx += metricAt(cfg, cfg.wan.txKbps, now) * 128 * dtSec;
    }
    const cpu = metricAt(cfg, cfg.system.cpuPercent, now);
    this.cpuTotal += 100 * dtSec;
    this.cpuIdle += (100 - cpu) * dtSec;
  }

  wanCounters(): { rx: number; tx: number } {
    this.integrateCounters();
    return { rx: Math.floor(this.wanRx), tx: Math.floor(this.wanTx) };
  }

  cpuTicks(): { total: number; idle: number } {
    this.integrateCounters();
    return { total: Math.floor(this.cpuTotal), idle: Math.floor(this.cpuIdle) };
  }

  /** Everything the config UI shows in its live readouts. */
  liveValues(): LiveValues {
    const cfg = this.config;
    const now = Date.now();
    const t = simTime(cfg, now);
    const uptime = this.uptimeSec();
    const load = cfg.system.loadBase * (1 + metricAt(cfg, cfg.system.cpuPercent, now) / 40);
    return {
      now,
      uptimeSec: uptime,
      cpuPercent: metricAt(cfg, cfg.system.cpuPercent, now),
      memUsedPercent: metricAt(cfg, cfg.system.memUsedPercent, now),
      load: [load, load * 0.9, load * 0.8],
      tempC: metricAt(cfg, cfg.system.tempC, now),
      wan: {
        up: this.wanUp(),
        uptimeSec: this.wanUptimeSec(),
        leaseRemainingSec: Math.floor(cfg.wan.leaseSec - (t % cfg.wan.leaseSec)),
        rxKbps: metricAt(cfg, cfg.wan.rxKbps, now),
        txKbps: metricAt(cfg, cfg.wan.txKbps, now),
      },
      radios: cfg.radios.map((r) => ({
        nvramPrefix: r.nvramPrefix,
        rateMbps: metricAt(cfg, r.rateMbps, now),
        noiseDbm: metricAt(cfg, r.noiseDbm, now),
        utilization: metricAt(cfg, r.utilization, now),
        tempC: metricAt(cfg, r.tempC, now),
      })),
      clients: cfg.clients.map((c) => ({
        id: c.id,
        online: this.clientOnline(c),
        rssi: metricAt(cfg, c.rssi, now),
        rxKbps: metricAt(cfg, c.rxKbps, now),
        txKbps: metricAt(cfg, c.txKbps, now),
      })),
      ports: cfg.ports.map((p) => ({ port: p.port, state: p.state })),
    };
  }
}
