/**
 * Default simulation configs. The default models a NETGEAR R6400 running
 * FreshTomato 2024.3 (K26ARM USB AIO-128K) on a home LAN — the same hardware
 * this UI was verified against.
 */
import type { FluctSpec, SimClient, SimConfig, SimNeighbor, SimRule } from './types';

export function spec(
  base: number,
  min: number,
  max: number,
  mode: FluctSpec['mode'],
  amplitude: number,
  periodSec: number,
  jitter = 0,
  seed = 1
): FluctSpec {
  return { base, min, max, mode, amplitude, periodSec, jitter, seed };
}

function neighbor(
  ssid: string,
  bssid: string,
  channel: number,
  widthMhz: number,
  rssiBase: number,
  security: string,
  protocols: string[],
  sideband?: 'upper' | 'lower'
): SimNeighbor {
  return {
    ssid,
    bssid,
    channel,
    widthMhz,
    sideband,
    security,
    protocols,
    rssi: spec(rssiBase, rssiBase - 12, rssiBase + 6, 'walk', 4, 90, 1, ssid.length * 17 + 3),
  };
}

function client(
  id: string,
  name: string,
  mac: string,
  ip: string,
  type: SimClient['type'],
  wireless: boolean,
  radioPrefix: string | undefined,
  opts: Partial<SimClient> = {}
): SimClient {
  return {
    id,
    name,
    mac,
    ip,
    type,
    iface: wireless ? (radioPrefix === 'wl1' ? 'eth2' : 'eth1') : 'br0',
    wireless,
    radioPrefix,
    reserved: false,
    blocked: false,
    online: { availability: 0.92, slotSec: 240, seed: id.length * 31 + 5 },
    rssi: wireless ? spec(-52, -78, -38, 'walk', 8, 120, 2, id.length * 13 + 9) : spec(-60, -60, -60, 'constant', 0, 60, 0, 1),
    rxKbps: spec(320, 2, 4200, 'walk', 480, 45, 60, id.length * 7 + 2),
    txKbps: spec(90, 1, 1600, 'walk', 160, 50, 25, id.length * 7 + 4),
    ...opts,
  };
}

function rule(
  slot: number,
  enabled: boolean,
  startMinutes: number,
  endMinutes: number,
  daysMask: number,
  targets: string[],
  description: string
): SimRule {
  return { slot, enabled, startMinutes, endMinutes, daysMask, targets, description, http: '', proto: '', exts: '0' };
}

/** The default home-router simulation. */
export function defaultConfig(): SimConfig {
  return {
    version: 1,
    system: {
      model: 'Netgear R6400',
      routerName: 'FreshTomato',
      firmware: '2024.3 K26ARM USB AIO-128K',
      firmwareDate: '2024-06-02',
      lanMac: 'B0:7F:B9:12:34:56',
      cpuModel: 'Broadcom BCM4708A0 (dual-core ARMv7)',
      cpuClock: '800 MHz (dual',
      cfeVersion: '1.0.3',
      nvramSizeBytes: 65536,
      initialUptimeSec: 3 * 86400 + 4 * 3600 + 12 * 60,
      memTotalKb: 254176,
      cpuPercent: spec(8, 1, 100, 'walk', 7, 30, 1.5, 11),
      memUsedPercent: spec(46, 30, 92, 'walk', 6, 180, 0.5, 13),
      tempC: spec(58, 40, 92, 'sine', 4, 600, 0.6, 17),
      loadBase: 0.12,
    },
    wan: {
      proto: 'dhcp',
      ipaddr: '203.0.113.42',
      netmask: '255.255.255.0',
      gateway: '203.0.113.1',
      dns: ['1.1.1.1', '8.8.8.8'],
      dnsAuto: true,
      pppUsername: '',
      pppPassword: '',
      ifname: 'eth0',
      staIfname: '',
      up: { availability: 0.995, slotSec: 60, seed: 23 },
      rxKbps: spec(2400, 40, 24000, 'walk', 1400, 60, 180, 19),
      txKbps: spec(620, 10, 6000, 'walk', 420, 70, 60, 21),
      leaseSec: 86400,
    },
    lan: {
      ipaddr: '192.168.1.1',
      netmask: '255.255.255.0',
      dhcpEnabled: true,
      dhcpStart: '192.168.1.50',
      dhcpEnd: '192.168.1.200',
      leaseMinutes: 1440,
    },
    ports: [
      { port: 0, state: '1000FD', role: 'WAN' },
      { port: 1, state: '1000FD', role: 'LAN 1' },
      { port: 2, state: 'DOWN', role: 'LAN 2' },
      { port: 3, state: '100FD', role: 'LAN 3' },
      { port: 4, state: '1000FD', role: 'LAN 4' },
    ],
    radios: [
      {
        nvramPrefix: 'wl0',
        ifname: 'eth1',
        band: '2.4',
        ssid: 'HomeWiFi',
        mode: 'ap',
        channel: '6',
        securityMode: 'wpa2_personal',
        wpaPsk: 'correct-horse-battery',
        nbwCap: '1',
        nctrlsb: 'lower',
        enabled: true,
        isVirtual: false,
        rateMbps: spec(144, 6, 300, 'walk', 40, 60, 4, 27),
        noiseDbm: spec(-92, -96, -86, 'walk', 2, 200, 0.5, 29),
        utilization: spec(0.32, 0.02, 0.95, 'walk', 0.18, 90, 0.03, 31),
        tempC: spec(52, 38, 88, 'sine', 3, 700, 0.5, 37),
      },
      {
        nvramPrefix: 'wl1',
        ifname: 'eth2',
        band: '5',
        ssid: 'HomeWiFi-5G',
        mode: 'ap',
        channel: '36',
        securityMode: 'wpa2_personal',
        wpaPsk: 'correct-horse-battery',
        nbwCap: '3',
        nctrlsb: 'lower',
        enabled: true,
        isVirtual: false,
        rateMbps: spec(433, 20, 866, 'walk', 120, 70, 8, 41),
        noiseDbm: spec(-95, -99, -88, 'walk', 2, 240, 0.5, 43),
        utilization: spec(0.18, 0.01, 0.8, 'walk', 0.12, 110, 0.02, 47),
        tempC: spec(55, 40, 92, 'sine', 3.5, 640, 0.5, 53),
      },
    ],
    neighbors: [
      neighbor('HomeWiFi', 'B0:7F:B9:12:34:56', 6, 40, -28, 'WPA2-PSK', ['b', 'g', 'n'], 'lower'),
      neighbor('HomeWiFi-5G', 'B0:7F:B9:12:34:57', 36, 80, -30, 'WPA2-PSK', ['a', 'n', 'ac']),
      neighbor('NETGEAR-Guest', 'A4:2B:8C:11:22:33', 11, 20, -62, 'WPA2-PSK', ['g', 'n']),
      neighbor('xfinitywifi', '9C:3D:CF:44:55:66', 1, 20, -71, 'Open', ['g', 'n']),
      neighbor('TP-Link_4C2A', '50:C7:BF:77:88:99', 6, 20, -58, 'WPA2-PSK', ['g', 'n']),
      neighbor('', 'DE:AD:BE:EF:00:01', 3, 20, -77, 'WEP', ['b', 'g']),
      neighbor('CafeNet 5G', '3C:84:6A:AA:BB:CC', 44, 80, -66, 'WPA2-PSK', ['a', 'n', 'ac']),
      neighbor('Office-Mesh', '78:8A:20:DD:EE:FF', 149, 80, -74, 'WPA2/WPA3-SAE', ['a', 'n', 'ac', 'ax']),
    ],
    clients: [
      client('c1', 'Alice-iPhone', 'F0:18:98:11:22:33', '192.168.1.51', 'phone', true, 'wl0'),
      client('c2', 'Work-Laptop', '3C:22:FB:44:55:66', '192.168.1.52', 'laptop', true, 'wl1', {
        online: { availability: 0.75, slotSec: 300, seed: 61 },
      }),
      client('c3', 'LivingRoom-TV', 'B8:27:EB:77:88:99', '192.168.1.53', 'tv', false, undefined, {
        rxKbps: spec(2200, 10, 9200, 'walk', 2200, 80, 250, 67),
        txKbps: spec(120, 5, 900, 'walk', 130, 75, 30, 71),
      }),
      client('c4', 'Kitchen-Speaker', '44:07:0B:AA:CC:11', '192.168.1.54', 'iot', true, 'wl0', {
        online: { availability: 0.995, slotSec: 600, seed: 73 },
        rxKbps: spec(48, 2, 320, 'walk', 55, 95, 12, 79),
        txKbps: spec(18, 1, 120, 'walk', 22, 95, 6, 83),
      }),
      client('c5', 'Bobs-Desktop', '00:25:64:01:02:03', '192.168.1.55', 'desktop', false, undefined, {
        online: { availability: 0.6, slotSec: 240, seed: 89 },
      }),
      client('c6', 'Office-Printer', '30:05:5C:DE:AD:01', '192.168.1.56', 'printer', false, undefined, {
        reserved: true,
        online: { availability: 0.85, slotSec: 900, seed: 97 },
        rxKbps: spec(2, 0, 40, 'walk', 5, 120, 1, 101),
        txKbps: spec(6, 0, 90, 'walk', 12, 120, 2, 103),
      }),
    ],
    rules: [
      rule(0, true, 1320, 360, 127, ['F0:18:98:11:22:33', 'B8:27:EB:77:88:99'], 'Kids bedtime'),
      rule(1, false, -1, -1, 31, ['00:25:64:01:02:03'], 'Weekday desktop block'),
    ],
    bandSteering: true,
  quirks: {
    // Real R6400: empty replies above ~800 chars; the client keeps its generated
    // commands under 280 and its fixed ones under ~300, so 400 catches free-form
    // Shell Console abuse while everything the UI sends still works.
    maxShellLength: 400,
      requireHttpId: true,
      noCpuTemp: true,
      noBandSteering: false,
      latencyMs: 12,
      wlRssiStyle: 'plain',
      scanDelayScale: 0.15,
    },
    fluctuation: { seed: 20240602, speed: 1 },
    extraNvram: {},
    files: {
      '/etc/motd':
        'FreshTomato 2024.3 K26ARM USB AIO-128K\n' +
        'Welcome to your router. Unauthorized access is prohibited.\n',
      '/etc/issue': 'FreshTomato \\r \\l\n',
    },
  };
}

/** A busier, flakier preset for stress demos. */
export function busyOfficeConfig(): SimConfig {
  const c = defaultConfig();
  c.system.routerName = 'OfficeRouter';
  c.system.model = 'Netgear R7000';
  c.system.cpuPercent = spec(34, 4, 100, 'walk', 18, 25, 3, 211);
  c.system.memUsedPercent = spec(68, 45, 96, 'walk', 12, 120, 1, 223);
  c.system.tempC = spec(71, 55, 96, 'sine', 6, 420, 1, 227);
  c.wan.rxKbps = spec(18000, 500, 94000, 'walk', 16000, 40, 2200, 229);
  c.wan.txKbps = spec(5200, 100, 31000, 'walk', 4800, 45, 700, 233);
  c.wan.up = { availability: 0.97, slotSec: 45, seed: 239 };
  for (const r of c.radios) {
    r.utilization = spec(0.62, 0.15, 0.99, 'walk', 0.22, 60, 0.06, r.utilization.seed + 400);
  }
  c.clients.push(
    client('c7', 'ConfRoom-TV', 'AC:BC:32:0A:0B:0C', '192.168.1.57', 'tv', true, 'wl1', {
      rxKbps: spec(4200, 200, 12000, 'walk', 3100, 70, 380, 241),
    }),
    client('c8', 'Guest-iPad', 'F4:0F:24:0C:0D:0E', '192.168.1.58', 'tablet', true, 'wl0'),
    client('c9', 'Dev-Console', '98:B6:E9:0F:10:11', '192.168.1.59', 'console', true, 'wl1')
  );
  return c;
}

/** Everything static, nothing wanders — useful for screenshots. */
export function calmConfig(): SimConfig {
  const c = defaultConfig();
  const flat = (s: FluctSpec): FluctSpec => ({ ...s, mode: 'constant', amplitude: 0, jitter: 0 });
  c.system.cpuPercent = flat(c.system.cpuPercent);
  c.system.memUsedPercent = flat(c.system.memUsedPercent);
  c.system.tempC = flat(c.system.tempC);
  c.wan.rxKbps = flat(c.wan.rxKbps);
  c.wan.txKbps = flat(c.wan.txKbps);
  c.wan.up = { availability: 1, slotSec: 60, seed: 3 };
  for (const r of c.radios) {
    r.rateMbps = flat(r.rateMbps);
    r.noiseDbm = flat(r.noiseDbm);
    r.utilization = flat(r.utilization);
    r.tempC = flat(r.tempC);
  }
  for (const n of c.neighbors) n.rssi = flat(n.rssi);
  for (const cl of c.clients) {
    cl.online = { availability: 1, slotSec: 600, seed: 3 };
    cl.rssi = flat(cl.rssi);
    cl.rxKbps = flat(cl.rxKbps);
    cl.txKbps = flat(cl.txKbps);
  }
  return c;
}

export const PRESETS: { id: string; label: string; make: () => SimConfig }[] = [
  { id: 'home', label: 'Home router (R6400)', make: defaultConfig },
  { id: 'office', label: 'Busy office (R7000)', make: busyOfficeConfig },
  { id: 'calm', label: 'Calm / static values', make: calmConfig },
];
