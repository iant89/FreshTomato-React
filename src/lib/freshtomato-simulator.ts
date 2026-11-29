/**
 * In-memory FreshTomato simulator. Implements the same RouterApi surface as the live
 * FreshTomatoClient so the whole UI can be developed and demoed without a router.
 */
import {
  NvramValidationError,
  normalizeMac,
  parseChanspecs,
  planNvramRestore,
  serializeNvramBackup,
  type ChannelOptions,
  type StatusData,
  type AccessRule,
  type AccessRuleInput,
  type BlockOptions,
  type CommandResult,
  type LanConfig,
  type LanConfigUpdate,
  type RadioConfigUpdate,
  type RadioInfo,
  type RadioModeOptions,
  type RepeaterConfig,
  type RouterDevice,
  type RouterInfo,
  type SystemSnapshot,
  type WanConfigUpdate,
  type WanStatus,
  type WifiScanResult,
  type WirelessAssociation,
} from './freshtomato-client';
import type { RouterApi } from './router-api';
import { bandOf, type ScanNetwork } from './wifi-spectrum';
import { validateNvramWrite } from './nvram-schema';

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms + Math.random() * ms * 0.5));
const ok = (command: string, output: string): CommandResult => ({ ok: true, status: 200, command, output });

export class FreshTomatoSimulator implements RouterApi {
  /** Same callback contract as FreshTomatoClientConfig.onNvramWrite */
  onNvramWrite?: (keys: string[], committed: boolean) => void;

  /** Applies the same NVRAM registry checks as the live client, so mistakes show up in the simulator too. */
  private guard(vars: Record<string, string>) {
    const issues = validateNvramWrite(vars);
    if (issues.length) throw new NvramValidationError(issues);
    this.onNvramWrite?.(Object.keys(vars), false);
  }

  private bootTime = Date.now() - (4 * 86400 + 12 * 3600 + 17 * 60) * 1000;
  private cpuTotal = 9_000_000;
  private cpuIdle = 8_000_000;
  private rxBytes = 48_213_778_112;
  private txBytes = 6_902_114_560;
  private rxRate = 420_000;
  private txRate = 88_000;
  private wanDown = false;
  private lastSnap = Date.now() - 5000;

  devices: RouterDevice[] = [
    { mac: 'A8:23:FE:41:9B:02', ip: '192.168.1.104', hostname: 'Living-Room-LG-TV', iface: 'br0', isBlocked: false, source: 'dhcp', online: true },
    { mac: '3C:7C:3F:88:12:D4', ip: '192.168.1.112', hostname: 'Workstation-PC', iface: 'br0', isBlocked: false, source: 'static', online: true },
    { mac: 'F4:D4:88:62:7A:19', ip: '192.168.1.118', hostname: 'MacBook-Pro-14', iface: 'br0', isBlocked: false, source: 'dhcp', online: true },
    { mac: 'D2:91:4A:0E:55:C1', ip: '192.168.1.125', hostname: 'Pixel-9-Pro', iface: 'br0', isBlocked: false, source: 'dhcp', online: true },
    { mac: '70:56:81:C3:20:8E', ip: '192.168.1.131', hostname: 'Kids-iPad-Air', iface: 'br0', isBlocked: true, source: 'static', online: true },
    { mac: 'C8:69:CD:11:4F:77', ip: '192.168.1.140', hostname: 'Bedroom-AppleTV', iface: 'br0', isBlocked: false, source: 'dhcp', online: true },
    { mac: '5C:CF:7F:A0:31:E9', ip: '192.168.1.151', hostname: 'esp-garage-sensor', iface: 'br0', isBlocked: false, source: 'dhcp', online: true },
    { mac: '9A:12:6B:0D:77:40', ip: '192.168.1.163', hostname: '*', iface: 'br0', isBlocked: false, source: 'arp', online: false },
  ];

  private wireless: Record<string, { ifname: string; rssi: number }> = {
    'F4:D4:88:62:7A:19': { ifname: 'eth2', rssi: -52 },
    'D2:91:4A:0E:55:C1': { ifname: 'eth2', rssi: -58 },
    '70:56:81:C3:20:8E': { ifname: 'eth1', rssi: -64 },
    'C8:69:CD:11:4F:77': { ifname: 'eth2', rssi: -61 },
    '5C:CF:7F:A0:31:E9': { ifname: 'eth1', rssi: -71 },
  };

  radios: RadioInfo[] = [
    { nvramPrefix: 'wl0', ifname: 'eth1', ssid: 'HomeNet_2.4G', mode: 'ap', band: '2.4 GHz', channel: '6', securityMode: 'wpa2_personal', wpaKey: 'correct-horse-24', enabled: true, isVirtual: false, bandwidth: 40, sideband: 'upper' },
    { nvramPrefix: 'wl1', ifname: 'eth2', ssid: 'HomeNet_5G', mode: 'ap', band: '5 GHz', channel: '36', securityMode: 'wpa2_personal', wpaKey: 'correct-horse-5g', enabled: true, isVirtual: false, bandwidth: 80, sideband: 'lower' },
    { nvramPrefix: 'wl0.1', ifname: 'wl0.1', ssid: 'HomeNet_Guest', mode: 'ap', band: '2.4 GHz', channel: '6', securityMode: 'wpa2_personal', wpaKey: 'guest-pass-2024', enabled: false, isVirtual: true },
  ];

  /** null = this build has no band steering (key absent), like an R6400 */
  bandSteering: boolean | null = null;

  rules: AccessRule[] = [
    {
      slot: 0,
      enabled: true,
      startMinutes: -1,
      endMinutes: -1,
      daysMask: 127,
      target: '70:56:81:C3:20:8E',
      description: 'Block_Kids_iPad',
      raw: '1|-1|-1|127|70:56:81:C3:20:8E|||0|Block_Kids_iPad',
    },
    {
      slot: 1,
      enabled: false,
      startMinutes: 1290,
      endMinutes: 420,
      daysMask: 62,
      target: 'D2:91:4A:0E:55:C1',
      description: 'School_Nights',
      raw: '0|1290|420|62|D2:91:4A:0E:55:C1|||0|School_Nights',
    },
  ];

  wan: WanStatus = {
    proto: 'dhcp',
    ipaddr: '73.162.48.21',
    netmask: '255.255.248.0',
    gateway: '73.162.48.1',
    dns: ['75.75.75.75', '75.75.76.76'],
    staIfname: '',
  };

  lan: LanConfig = {
    ipaddr: '192.168.1.1',
    netmask: '255.255.255.0',
    dhcpEnabled: true,
    dhcpStart: '192.168.1.100',
    dhcpEnd: '192.168.1.200',
    leaseMinutes: 1440,
    dnsServers: [],
  };

  private ppp = { username: '' };

  async discoverHttpId(): Promise<string> {
    await delay(150);
    return 'TIDsimulator0000';
  }

  async runShell(command: string): Promise<CommandResult> {
    await delay(200);
    const c = command.trim();
    if (/iptables\s+-S\s+FORWARD/.test(c)) {
      const drops = this.devices
        .filter((d) => d.isBlocked)
        .map((d) => `-A FORWARD -m mac --mac-source ${d.mac} -j DROP`);
      return ok(c, ['-P FORWARD DROP', ...drops, '-A FORWARD -i br0 -o br0 -j ACCEPT', '-A FORWARD -m state --state INVALID -j DROP', '-A FORWARD -m state --state RELATED,ESTABLISHED -j ACCEPT'].join('\n'));
    }
    if (/^uptime$/.test(c)) {
      const s = Math.floor((Date.now() - this.bootTime) / 1000);
      return ok(c, ` ${new Date().toTimeString().slice(0, 8)} up ${Math.floor(s / 86400)} days, ${Math.floor((s % 86400) / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')},  load average: 0.08, 0.05, 0.01`);
    }
    if (/^nvram get (\w+)$/.test(c)) {
      const key = c.split(' ')[2];
      const map: Record<string, string> = { wan_proto: this.wan.proto, wan_ipaddr: this.wan.ipaddr, lan_ipaddr: this.lan.ipaddr, wl_bsteering: this.bandSteering ? '1' : '0', os_version: '2024.3 K26ARM USB AIO-128K' };
      return ok(c, map[key] ?? '');
    }
    if (/^nvram show/.test(c)) {
      return ok(c, (await this.backupNvram()).content);
    }
    if (/^(ls|pwd|whoami|id|date|df|free|cat \/proc\/(cpuinfo|meminfo|version))/.test(c)) {
      const samples: Record<string, string> = {
        pwd: '/tmp/home/root',
        whoami: 'root',
        id: 'uid=0(root) gid=0(root)',
        date: new Date().toString(),
        ls: 'etc  home  mnt  tmp  var  www',
        df: 'Filesystem  1K-blocks  Used Available Use% Mounted on\n/dev/root       30720 30720         0 100% /\ntmpfs          127784  1812    125972   1% /tmp',
        free: '              total         used         free       shared      buffers\nMem:         255568       108412       147156            0         9220',
      };
      const key = Object.keys(samples).find((k) => c.startsWith(k));
      if (key) return ok(c, samples[key]);
      return ok(c, 'Linux version 2.6.36.4brcmarm (root@buildhost) (gcc version 4.5.3) #1 SMP PREEMPT');
    }
    return ok(c, `(simulator) executed: ${c}`);
  }

  async probeShell(): Promise<string | null> {
    return null;
  }

  async commitNvram(): Promise<CommandResult> {
    await delay(600);
    return ok('nvram commit', 'NVRAM committed to flash.');
  }

  async listDevices(): Promise<RouterDevice[]> {
    await delay(250);
    return this.devices.map((d) => ({
      ...d,
      hostname: d.hostname === '*' ? `Device-${d.mac.slice(-5)}` : d.hostname,
    }));
  }

  async isDeviceBlocked(mac: string): Promise<boolean> {
    const m = normalizeMac(mac);
    return this.devices.some((d) => d.mac === m && d.isBlocked);
  }

  async blockDevice(mac: string, options: BlockOptions = {}): Promise<CommandResult> {
    await delay(300);
    const m = normalizeMac(mac);
    if (options.method === 'rrule') {
      const slot = options.rruleSlot ?? 0;
      const label = (options.label ?? `Block_${m.slice(-5)}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 28);
      const raw = `1|-1|-1|127|${m}|||0|${label}`;
      this.guard({ [`rrule${slot}`]: raw });
      this.upsertRule(slot, raw);
      return ok(`nvram set rrule${slot}="${raw}" && service restrict-restart`, `Updated rrule${slot}`);
    }
    this.devices = this.devices.map((d) => (d.mac === m ? { ...d, isBlocked: true } : d));
    return ok(`/sbin/iptables -I FORWARD -m mac --mac-source ${m} -j DROP`, '');
  }

  async unblockDevice(mac: string, options: BlockOptions = {}): Promise<CommandResult> {
    await delay(300);
    const m = normalizeMac(mac);
    if (options.method === 'rrule') {
      const slot = options.rruleSlot ?? 0;
      const rule = this.rules.find((r) => r.slot === slot);
      if (rule) {
        const f = rule.raw.split('|');
        f[0] = '0';
        this.guard({ [`rrule${slot}`]: f.join('|') });
        this.upsertRule(slot, f.join('|'));
      }
      return ok(`nvram set rrule${slot}=... && service restrict-restart`, `Disabled rrule${slot}`);
    }
    this.devices = this.devices.map((d) => (d.mac === m ? { ...d, isBlocked: false } : d));
    return ok(`/sbin/iptables -D FORWARD -m mac --mac-source ${m} -j DROP`, '');
  }

  async setInternetAccess(mac: string, enabled: boolean, options: BlockOptions = {}): Promise<CommandResult> {
    return enabled ? this.unblockDevice(mac, options) : this.blockDevice(mac, options);
  }

  async wakeOnLan(mac: string, interfaceName = 'br0'): Promise<CommandResult> {
    await delay(200);
    const m = normalizeMac(mac);
    return ok(`ether-wake -i ${interfaceName} ${m}`, `Sent magic packet to ${m}`);
  }

  async listAccessRules(): Promise<AccessRule[]> {
    await delay(200);
    return this.rules.map((r) => ({ ...r })).sort((a, b) => a.slot - b.slot);
  }

  async toggleAccessRule(rule: AccessRule, enabled = !rule.enabled): Promise<CommandResult> {
    await delay(300);
    const f = rule.raw.split('|');
    f[0] = enabled ? '1' : '0';
    this.guard({ [`rrule${rule.slot}`]: f.join('|') });
    this.upsertRule(rule.slot, f.join('|'));
    return ok(`nvram set rrule${rule.slot}=... && service restrict-restart`, `Toggled rrule${rule.slot}`);
  }

  async deleteAccessRule(slot: number): Promise<CommandResult> {
    await delay(300);
    this.rules = this.rules.filter((r) => r.slot !== slot);
    this.onNvramWrite?.([`rrule${slot}`], false);
    return ok(`nvram unset rrule${slot} && service restrict restart`, `Removed rrule${slot}`);
  }

  async saveAccessRule(input: AccessRuleInput, existingRaw?: string): Promise<CommandResult> {
    await delay(350);
    const f = existingRaw ? existingRaw.split('|') : ['', '', '', '', '', '', '', '0', ''];
    while (f.length < 9) f.push('');
    f[0] = input.enabled ? '1' : '0';
    f[1] = String(input.startMinutes);
    f[2] = String(input.endMinutes);
    f[3] = String(input.daysMask & 127);
    f[4] = input.targets.map((t) => t.toUpperCase()).join('>');
    f[f.length - 1] = input.description.replace(/[|<>]/g, ' ').trim() || `Rule ${input.slot}`;
    this.guard({ [`rrule${input.slot}`]: f.join('|') });
    this.upsertRule(input.slot, f.join('|'));
    return ok(`nvram set rrule${input.slot}=... && service restrict-restart`, `Saved rrule${input.slot}`);
  }

  private upsertRule(slot: number, raw: string) {
    const f = raw.split('|');
    const rule: AccessRule = {
      slot,
      enabled: f[0] === '1',
      startMinutes: Number(f[1] ?? -1),
      endMinutes: Number(f[2] ?? -1),
      daysMask: Number(f[3] ?? 127),
      target: f[4] ?? '',
      description: f[8] ?? f[f.length - 1] ?? '',
      raw,
    };
    this.rules = [...this.rules.filter((r) => r.slot !== slot), rule];
  }

  async listRadios(): Promise<RadioInfo[]> {
    await delay(350);
    return this.radios.map((r) => ({ ...r }));
  }

  async setAllRadios(enabled: boolean): Promise<CommandResult> {
    await delay(500);
    this.radios = this.radios.map((r) => (r.isVirtual && enabled ? r : { ...r, enabled }));
    return ok(enabled ? '/sbin/radio on' : '/sbin/radio off', '');
  }

  async toggleAllRadios(): Promise<CommandResult> {
    const anyOn = this.radios.some((r) => r.enabled);
    return this.setAllRadios(!anyOn);
  }

  async setRadio(ifname: string, enabled: boolean, nvramPrefix?: string): Promise<CommandResult> {
    await delay(400);
    if (nvramPrefix) this.guard({ [`${nvramPrefix}_radio`]: enabled ? '1' : '0' });
    this.radios = this.radios.map((r) => (r.ifname === ifname ? { ...r, enabled } : r));
    return ok(`wl -i ${ifname} radio ${enabled ? 'on' : 'off'}`, '');
  }

  async setRadioMode(nvramPrefix: string, options: RadioModeOptions): Promise<{ ok: boolean; status: number }> {
    await delay(700);
    const p = nvramPrefix;
    this.guard({
      [`${p}_mode`]: options.mode,
      [`${p}_radio`]: options.enabled === false ? '0' : '1',
      ...(options.ssid !== undefined ? { [`${p}_ssid`]: options.ssid } : {}),
      ...(options.channel !== undefined ? { [`${p}_channel`]: String(options.channel) } : {}),
      ...(options.securityMode ? { [`${p}_security_mode`]: options.securityMode } : {}),
      ...(options.wpaKey !== undefined ? { [`${p}_wpa_psk`]: options.wpaKey } : {}),
    });
    if ((options.mode === 'sta' || options.mode === 'wet' || options.mode === 'psta') && this.bandSteering !== null) this.bandSteering = false;
    this.radios = this.radios.map((r) =>
      r.nvramPrefix === nvramPrefix
        ? {
            ...r,
            mode: options.mode,
            enabled: options.enabled !== false,
            ssid: options.ssid ?? r.ssid,
            channel: options.channel !== undefined ? String(options.channel) : r.channel,
            securityMode: options.securityMode ?? r.securityMode,
            wpaKey: options.wpaKey ?? r.wpaKey,
          }
        : r
    );
    if (options.mode === 'sta') {
      const radio = this.radios.find((r) => r.nvramPrefix === nvramPrefix);
      this.wan = { ...this.wan, proto: 'dhcp', staIfname: radio?.ifname ?? '' };
    } else if (this.wan.staIfname && this.radios.every((r) => r.mode !== 'sta')) {
      this.wan = { ...this.wan, staIfname: '' };
    }
    return { ok: true, status: 200 };
  }

  async setRadioConfig(nvramPrefix: string, cfg: RadioConfigUpdate): Promise<CommandResult> {
    await delay(600);
    const p = nvramPrefix;
    this.guard({
      ...(cfg.ssid !== undefined ? { [`${p}_ssid`]: cfg.ssid } : {}),
      ...(cfg.channel !== undefined ? { [`${p}_channel`]: cfg.channel } : {}),
      ...(cfg.securityMode !== undefined ? { [`${p}_security_mode`]: cfg.securityMode, [`${p}_crypto`]: 'aes' } : {}),
      ...(cfg.wpaKey !== undefined ? { [`${p}_wpa_psk`]: cfg.wpaKey } : {}),
    });
    this.radios = this.radios.map((r) =>
      r.nvramPrefix === nvramPrefix
        ? {
            ...r,
            ssid: cfg.ssid ?? r.ssid,
            channel: cfg.channel ?? r.channel,
            securityMode: cfg.securityMode ?? r.securityMode,
            wpaKey: cfg.wpaKey ?? r.wpaKey,
          }
        : r
    );
    return ok(`nvram set ${nvramPrefix}_* && service wireless-restart`, `Updated ${nvramPrefix}`);
  }

  async configureWirelessRepeater(cfg: RepeaterConfig): Promise<{ ok: boolean; status: number }> {
    await delay(900);
    const c = cfg.clientRadio;
    const a = cfg.apRadio;
    const cSec = c.securityMode ?? (c.wpaKey ? 'wpa2_personal' : 'disabled');
    const aSec = a.securityMode ?? (a.wpaKey ? 'wpa2_personal' : 'disabled');
    this.guard({
      wan_proto: 'dhcp',
      ...(c.ifname ? { wan_sta: c.ifname } : {}),
      [`${c.nvramPrefix}_radio`]: '1',
      [`${c.nvramPrefix}_mode`]: 'sta',
      [`${c.nvramPrefix}_ssid`]: c.ssid,
      [`${c.nvramPrefix}_security_mode`]: cSec,
      [`${c.nvramPrefix}_crypto`]: 'aes',
      ...(c.wpaKey && cSec !== 'disabled' ? { [`${c.nvramPrefix}_wpa_psk`]: c.wpaKey } : {}),
      [`${a.nvramPrefix}_radio`]: '1',
      [`${a.nvramPrefix}_mode`]: 'ap',
      [`${a.nvramPrefix}_ssid`]: a.ssid,
      [`${a.nvramPrefix}_security_mode`]: aSec,
      [`${a.nvramPrefix}_crypto`]: 'aes',
      ...(a.wpaKey && aSec !== 'disabled' ? { [`${a.nvramPrefix}_wpa_psk`]: a.wpaKey } : {}),
    });
    if (this.bandSteering !== null) this.bandSteering = false;
    this.radios = this.radios.map((r) => {
      if (r.nvramPrefix === cfg.clientRadio.nvramPrefix) {
        return { ...r, mode: 'sta', ssid: cfg.clientRadio.ssid, securityMode: cfg.clientRadio.securityMode ?? 'wpa2_personal', wpaKey: cfg.clientRadio.wpaKey ?? '', enabled: true };
      }
      if (r.nvramPrefix === cfg.apRadio.nvramPrefix) {
        return { ...r, mode: 'ap', ssid: cfg.apRadio.ssid, securityMode: cfg.apRadio.securityMode ?? 'wpa2_personal', wpaKey: cfg.apRadio.wpaKey ?? r.wpaKey, channel: cfg.apRadio.channel !== undefined ? String(cfg.apRadio.channel) : r.channel, enabled: true };
      }
      return r;
    });
    const sta = this.radios.find((r) => r.nvramPrefix === cfg.clientRadio.nvramPrefix);
    this.wan = { ...this.wan, proto: 'dhcp', staIfname: cfg.clientRadio.ifname ?? sta?.ifname ?? '', ipaddr: '192.168.0.57', gateway: '192.168.0.1', netmask: '255.255.255.0', dns: ['192.168.0.1'] };
    return { ok: true, status: 200 };
  }

  async scanWifi(ifname: string): Promise<WifiScanResult[]> {
    await delay(1800);
    if (ifname === 'eth2') {
      return [
        { ssid: 'Upstream_ISP_5G', bssid: '14:CC:20:AA:11:22', channel: '149', rssi: -48 },
        { ssid: 'Neighbor_Mesh_5G', bssid: '80:2A:A8:55:44:33', channel: '36', rssi: -64 },
        { ssid: 'DIRECT-7F-HP OfficeJet', bssid: 'FA:8F:CA:10:22:01', channel: '44', rssi: -77 },
      ];
    }
    return [
      { ssid: 'Upstream_ISP_WiFi', bssid: '14:CC:20:AA:11:20', channel: '6', rssi: -44 },
      { ssid: 'MainHouse_2G', bssid: 'B0:BE:76:90:12:34', channel: '1', rssi: -59 },
      { ssid: 'Neighbor_2G', bssid: '60:38:E0:AB:CD:EF', channel: '11', rssi: -68 },
      { ssid: 'Guest_Hotspot', bssid: '00:11:22:33:44:55', channel: '11', rssi: -79 },
    ];
  }

  /** Neighbourhood for the spectrum analyzer: fixed networks with jittered RSSI, occasional drop-outs. */
  async scanSpectrum(ifname: string, waitSeconds = 3): Promise<ScanNetwork[]> {
    await delay(Math.min(waitSeconds, 3) * 400 + 300);
    type Row = [ssid: string, bssid: string, channel: number, width: number, sideband: 'upper' | 'lower' | undefined, rssi: number, security: string, protocols: string];
    const hood: Row[] =
      ifname === 'eth2'
        ? [
            ['Upstream_ISP_5G', '14:CC:20:AA:11:22', 149, 80, undefined, -48, 'WPA2-PSK', 'a/n/ac/ax'],
            ['Neighbor_Mesh_5G', '80:2A:A8:55:44:33', 36, 80, undefined, -63, 'WPA2/WPA3-PSK', 'a/n/ac/ax'],
            ['Neighbor_Mesh_5G', '80:2A:A8:55:44:34', 44, 80, undefined, -71, 'WPA2/WPA3-PSK', 'a/n/ac/ax'],
            ['DIRECT-7F-HP OfficeJet', 'FA:8F:CA:10:22:01', 44, 20, undefined, -77, 'WPA2-PSK', 'a/n'],
            ['Apt3B', 'B4:FB:E4:01:02:03', 100, 80, undefined, -74, 'WPA2-PSK', 'a/n/ac'],
            ['', 'B4:FB:E4:01:02:04', 100, 80, undefined, -75, 'WPA2-PSK', 'a/n/ac'],
            ['TP-Link_5G_7A', 'A8:42:A1:7A:00:01', 157, 40, undefined, -82, 'WPA2-PSK', 'a/n/ac'],
          ]
        : [
            ['Upstream_ISP_WiFi', '14:CC:20:AA:11:20', 6, 20, undefined, -44, 'WPA2-PSK', 'b/g/n/ax'],
            ['MainHouse_2G', 'B0:BE:76:90:12:34', 1, 20, undefined, -59, 'WPA2-PSK', 'b/g/n'],
            ['Neighbor_2G', '60:38:E0:AB:CD:EF', 11, 40, 'upper', -66, 'WPA/WPA2-PSK', 'b/g/n'],
            ['Guest_Hotspot', '00:11:22:33:44:55', 11, 20, undefined, -79, 'Open', 'b/g/n'],
            ['xfinitywifi', '3C:37:86:11:22:33', 3, 20, undefined, -81, 'Open', 'g/n'],
            ['ESP_32A1', '24:6F:28:32:A1:00', 8, 20, undefined, -72, 'WPA2-PSK', 'b/g/n'],
            ['', '24:6F:28:32:A1:01', 4, 40, 'lower', -85, 'WEP', 'b/g'],
          ];
    return hood
      .filter(() => Math.random() > 0.08)
      .map(([ssid, bssid, channel, widthMhz, sideband, rssi, security, protocols]) => {
        const r = rssi + Math.round(Math.random() * 8 - 4);
        const noise = -92 + Math.round(Math.random() * 4 - 2);
        return { ssid: ssid || '(hidden)', bssid, channel, widthMhz, sideband, rssi: r, noise, snr: r - noise, security, protocols: protocols.split('/'), band: bandOf(channel) };
      });
  }

  async listWirelessClients(): Promise<WirelessAssociation[]> {
    await delay(150);
    const activeIfs = new Set(this.radios.filter((r) => r.enabled && r.mode === 'ap').map((r) => r.ifname));
    return Object.entries(this.wireless)
      .filter(([, v]) => activeIfs.has(v.ifname))
      .map(([mac, v]) => ({ mac, ifname: v.ifname, rssi: v.rssi + Math.round(Math.random() * 4 - 2) }));
  }

  async getBandSteering(): Promise<boolean | null> {
    return this.bandSteering;
  }

  async nvramKeysPresent(keys: string[]): Promise<Set<string>> {
    const map = this.nvramMap();
    return new Set(keys.filter((k) => k in map));
  }

  async getChannelOptions(ifname: string, width: 20 | 40 | 80 = 20, sideband: 'upper' | 'lower' = 'lower'): Promise<ChannelOptions> {
    await delay(150);
    // Driver-style chanspec list (country SG on 2.4 GHz, EE on 5 GHz)
    const lines =
      ifname === 'eth2'
        ? [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140].flatMap((c) => [`${c} (0x0)`, `${c}${c % 8 === 4 ? 'l' : 'u'} (0x0)`, `${c}/80 (0x0)`])
        : [
            ...Array.from({ length: 13 }, (_, i) => `${i + 1} (0x0)`),
            ...Array.from({ length: 9 }, (_, i) => `${i + 1}l (0x0)`),
            ...Array.from({ length: 9 }, (_, i) => `${i + 5}u (0x0)`),
          ];
    const channels = parseChanspecs(lines.join('\n'), width, sideband);
    return { channels, fromDriver: true };
  }

  async setBandSteering(enabled: boolean): Promise<CommandResult> {
    await delay(400);
    if (this.bandSteering === null) throw new Error('Band steering is not available on this firmware build');
    this.guard({ wl_bsteering: enabled ? '1' : '0' });
    this.bandSteering = enabled;
    return ok(`nvram set wl_bsteering=${enabled ? 1 : 0} && service wireless-restart`, '');
  }

  /** A representative slice of R6400 NVRAM, derived from the simulator's state. */
  private nvramMap(): Record<string, string> {
    const map: Record<string, string> = {
      t_model_name: 'Netgear R6400',
      os_version: '2024.3 K26ARM USB AIO-128K',
      router_name: 'FreshTomato',
      boardtype: '0x0646',
      et0macaddr: 'E4:F4:C6:0A:12:7B',
      lan_ipaddr: this.lan.ipaddr,
      lan_netmask: this.lan.netmask,
      lan_proto: this.lan.dhcpEnabled ? 'dhcp' : 'static',
      dhcpd_startip: this.lan.dhcpStart,
      dhcpd_endip: this.lan.dhcpEnd,
      dhcp_lease: String(this.lan.leaseMinutes),
      wan_proto: this.wan.proto,
      wan_dns: this.lan.dnsServers.join(' '),
      wan_dns_auto: this.lan.dnsServers.length ? '0' : '1',
      wan_sta: this.wan.staIfname,
      wan_ppp_username: this.ppp.username,
      vlan1ports: '1 2 3 5*',
      sch_c5_cmd: '#!/bin/sh\nping -q -c 5 8.8.8.8 >/dev/null 2>&1;\nSTATUS=$?\n[ $STATUS = 1 ] && service wan restart\nexit 0;',
      ...Object.fromEntries(this.rules.map((r) => [`rrule${r.slot}`, r.raw])),
    };
    if (this.bandSteering !== null) map.wl_bsteering = this.bandSteering ? '1' : '0';
    for (const r of this.radios) {
      map[`${r.nvramPrefix}_ifname`] = r.ifname;
      map[`${r.nvramPrefix}_ssid`] = r.ssid;
      map[`${r.nvramPrefix}_mode`] = String(r.mode);
      map[`${r.nvramPrefix}_channel`] = r.channel ?? '0';
      map[`${r.nvramPrefix}_security_mode`] = String(r.securityMode ?? 'disabled');
      map[`${r.nvramPrefix}_radio`] = r.enabled ? '1' : '0';
      if (r.wpaKey) map[`${r.nvramPrefix}_wpa_psk`] = r.wpaKey;
    }
    return map;
  }

  async exportNvram(): Promise<{ entries: Record<string, string>; multilineKeys: Set<string>; keys: Set<string> }> {
    await delay(500);
    const map = this.nvramMap();
    const entries = Object.fromEntries(Object.entries(map).filter(([, v]) => v !== ''));
    const multilineKeys = new Set(Object.keys(entries).filter((k) => entries[k].includes('\n')));
    return { entries, multilineKeys, keys: new Set(Object.keys(map)) };
  }

  async backupNvram(): Promise<{ filename: string; content: string }> {
    const { entries } = await this.exportNvram();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return { filename: `freshtomato-nvram-backup-${stamp}.txt`, content: serializeNvramBackup(entries, { model: entries.t_model_name }) };
  }

  async restoreNvram(entries: Record<string, string>, options: { includeHighRisk?: boolean; format?: 'v2' | 'legacy' } = {}): Promise<CommandResult> {
    await delay(800);
    const current = await this.exportNvram();
    const plan = planNvramRestore(entries, { existingKeys: current.keys, multilineKeys: current.multilineKeys, format: options.format ?? 'legacy' });
    const keys = [...Object.keys(plan.apply), ...(options.includeHighRisk ? plan.highRisk.map((h) => h.key) : [])];
    this.onNvramWrite?.(keys, false);
    const n = keys.length;
    return ok(`nvram set (${n} variables)`, `Restored ${n} NVRAM variables (not yet committed)`);
  }

  async getSystemSnapshot(): Promise<SystemSnapshot> {
    await delay(120);
    const now = Date.now();
    const dt = Math.max(0.5, (now - this.lastSnap) / 1000);
    this.lastSnap = now;
    const busy = 6 + Math.random() * 14 + (Math.random() > 0.9 ? 25 : 0);
    const totalInc = 100 * dt;
    this.cpuTotal += totalInc;
    this.cpuIdle += totalInc * (1 - busy / 100);

    // Traffic random walk with occasional bursts
    const burst = Math.random() > 0.85 ? 2_500_000 * Math.random() : 0;
    this.rxRate = Math.max(30_000, this.rxRate * (0.7 + Math.random() * 0.6) + burst * 0.3);
    if (this.rxRate > 4_000_000) this.rxRate *= 0.5;
    this.txRate = Math.max(8_000, this.rxRate * (0.12 + Math.random() * 0.15));
    this.rxBytes += this.rxRate * dt;
    this.txBytes += this.txRate * dt;

    return {
      uptimeSeconds: (Date.now() - this.bootTime) / 1000,
      loadAverage: [0.08 + Math.random() * 0.2, 0.06, 0.02],
      cpuTicks: { total: this.cpuTotal, idle: this.cpuIdle },
      memory: { totalKb: 255_568, freeKb: 120_000 + Math.round(Math.random() * 8_000), buffersKb: 9_220, cachedKb: 18_400 },
      temperatureC: 61 + Math.round(Math.random() * 2), // R6400 status page: CPU ~62 °C
      status: this.statusData((Date.now() - this.bootTime) / 1000),
      radioTemps: [
        { ifname: 'eth1', celsius: 43 + Math.round(Math.random()) },
        { ifname: 'eth2', celsius: 47 + Math.round(Math.random()) },
      ],
      wanIfname: this.wan.staIfname || 'vlan2',
      wanRxBytes: this.rxBytes,
      wanTxBytes: this.txBytes,
      internetReachable: !this.wanDown,
      wan: { ...this.wan, dns: this.lan.dnsServers.length ? this.lan.dnsServers : this.wan.dns },
      timestamp: now,
    };
  }

  async getRouterInfo(): Promise<RouterInfo> {
    await delay(150);
    return {
      model: 'Netgear R6400',
      routerName: 'FreshTomato',
      firmware: '2024.3 K26ARM USB AIO-128K',
      firmwareDate: 'Fri, 20 Sep 2024',
      lanMac: 'E4:F4:C6:0A:12:7B',
      nvramUsedBytes: 39_412,
      nvramFreeBytes: 26_124,
    };
  }

  async getLanConfig(): Promise<LanConfig> {
    await delay(200);
    return { ...this.lan, dnsServers: [...this.lan.dnsServers] };
  }

  async setLanConfig(update: LanConfigUpdate): Promise<CommandResult> {
    await delay(500);
    this.guard({
      ...(update.dhcpEnabled !== undefined ? { lan_proto: update.dhcpEnabled ? 'dhcp' : 'static' } : {}),
      ...(update.dhcpStart !== undefined ? { dhcpd_startip: update.dhcpStart } : {}),
      ...(update.dhcpEnd !== undefined ? { dhcpd_endip: update.dhcpEnd } : {}),
      ...(update.leaseMinutes !== undefined ? { dhcp_lease: String(update.leaseMinutes) } : {}),
      ...(update.dnsServers !== undefined
        ? update.dnsServers.length
          ? { wan_dns: update.dnsServers.join(' '), wan_dns_auto: '0' }
          : { wan_dns_auto: '1' }
        : {}),
    });
    this.lan = {
      ...this.lan,
      dhcpEnabled: update.dhcpEnabled ?? this.lan.dhcpEnabled,
      dhcpStart: update.dhcpStart ?? this.lan.dhcpStart,
      dhcpEnd: update.dhcpEnd ?? this.lan.dhcpEnd,
      leaseMinutes: update.leaseMinutes ?? this.lan.leaseMinutes,
      dnsServers: update.dnsServers ?? this.lan.dnsServers,
    };
    return ok('nvram set lan_* && service dnsmasq-restart', 'LAN settings applied');
  }

  async setWanConfig(update: WanConfigUpdate): Promise<CommandResult> {
    await delay(900);
    this.guard({
      wan_proto: update.proto,
      ...(update.proto === 'static' ? { wan_ipaddr: update.ipaddr ?? '', wan_netmask: update.netmask ?? '', wan_gateway: update.gateway ?? '' } : {}),
      ...(update.proto === 'pppoe' ? { wan_ppp_username: update.pppUsername ?? '', ...(update.pppPassword !== undefined ? { wan_ppp_passwd: update.pppPassword } : {}) } : {}),
      ...(update.dns !== undefined && update.dns.length ? { wan_dns: update.dns.join(' '), wan_dns_auto: '0' } : {}),
    });
    this.ppp.username = update.pppUsername ?? this.ppp.username;
    this.wan = {
      ...this.wan,
      proto: update.proto,
      ipaddr: update.proto === 'static' ? update.ipaddr ?? this.wan.ipaddr : update.proto === 'pppoe' ? '100.64.12.9' : '73.162.48.21',
      netmask: update.proto === 'static' ? update.netmask ?? this.wan.netmask : '255.255.248.0',
      gateway: update.proto === 'static' ? update.gateway ?? this.wan.gateway : '73.162.48.1',
      dns: update.dns && update.dns.length ? update.dns : this.wan.dns,
    };
    return ok(`nvram set wan_proto=${update.proto} && service wan-restart`, 'Internet settings applied');
  }

  async restartService(service: string): Promise<CommandResult> {
    await delay(1200);
    if (service === 'wan-restart') this.wanDown = false;
    return ok(`service ${service}`, `Requested ${service}`);
  }

  async reboot(): Promise<CommandResult> {
    await delay(500);
    this.bootTime = Date.now();
    return ok('reboot', 'Reboot requested');
  }

  async ping(host: string, count = 4): Promise<CommandResult> {
    await delay(900);
    const ip = /^\d+\.\d+\.\d+\.\d+$/.test(host) ? host : '142.250.72.14';
    const times = Array.from({ length: count }, () => (11 + Math.random() * 6).toFixed(3));
    const lines = [
      `PING ${host} (${ip}): 56 data bytes`,
      ...times.map((t, i) => `64 bytes from ${ip}: seq=${i} ttl=117 time=${t} ms`),
      '',
      `--- ${host} ping statistics ---`,
      `${count} packets transmitted, ${count} packets received, 0% packet loss`,
      `round-trip min/avg/max = ${Math.min(...times.map(Number)).toFixed(3)}/${(times.map(Number).reduce((a, b) => a + b, 0) / count).toFixed(3)}/${Math.max(...times.map(Number)).toFixed(3)} ms`,
    ];
    return ok(`ping -c ${count} ${host}`, lines.join('\n'));
  }

  async dnsLookup(host: string): Promise<CommandResult> {
    await delay(500);
    return ok(
      `nslookup ${host}`,
      [`Server:    127.0.0.1`, `Address 1: 127.0.0.1 localhost`, '', `Name:      ${host}`, `Address 1: 142.250.72.14`, `Address 2: 2607:f8b0:4005:80b::200e`].join('\n')
    );
  }

  async traceroute(host: string): Promise<CommandResult> {
    await delay(1600);
    const hops = ['73.162.48.1', '96.110.176.53', '68.86.143.93', '96.110.32.246', '142.250.169.178', '142.250.72.14'];
    return ok(
      `traceroute -n ${host}`,
      [`traceroute to ${host} (142.250.72.14), 15 hops max, 38 byte packets`, ...hops.map((h, i) => ` ${i + 1}  ${h}  ${(8 + i * 2.2 + Math.random()).toFixed(3)} ms`)].join('\n')
    );
  }

  /** Same shape as the real command: unordered key=value lines, multi-line values printed raw. */
  async getPortLayoutNvram(): Promise<Record<string, string>> {
    await delay(150);
    return { lan_ifnames: 'vlan1 eth1 eth2', wan_ifnames: 'vlan2', wan2_ifnames: 'vlan5', wan_proto: this.wan.proto, wan2_proto: 'disabled', mwan_num: '1', vlan1ports: '1 2 3 5*', vlan2ports: '0 5', vlan5ports: '4 5' };
  }

  private statusData(uptime: number): StatusData {
    const wl = this.radios.filter((r) => !r.isVirtual);
    return {
      cpuTempC: null,
      radioTemps: [],
      ports: [
        { port: 0, state: '1000FD', up: true, speedMbps: 1000, duplex: 'full' },
        { port: 1, state: '1000FD', up: true, speedMbps: 1000, duplex: 'full' },
        { port: 2, state: 'DOWN', up: false, speedMbps: null, duplex: null },
        { port: 3, state: '100FD', up: true, speedMbps: 100, duplex: 'full' },
        { port: 4, state: 'DOWN', up: false, speedMbps: null, duplex: null },
      ],
      wan: { up: !this.wanDown, uptime: `${Math.floor(uptime / 86400)} day(s), ${Math.floor((uptime % 86400) / 3600)}h`, lease: this.wan.proto === 'dhcp' ? '18h 53m 05s' : null, dns: this.wan.dns },
      radios: wl.map((r, index) => ({
        index,
        enabled: r.enabled,
        client: r.mode === 'sta',
        channel: r.channel && r.channel !== '0' ? Number(r.channel) : r.band === '5 GHz' ? 52 : 6,
        mhz: r.band === '5 GHz' ? 5000 + 5 * (r.channel && r.channel !== '0' ? Number(r.channel) : 52) : 2407 + 5 * (r.channel && r.channel !== '0' ? Number(r.channel) : 6),
        rateMbps: r.band === '5 GHz' ? 270 : 72,
        widthMhz: r.band === '5 GHz' ? 40 : 40,
        sideband: r.sideband ?? null,
        noiseDbm: r.band === '5 GHz' ? -92 : -89,
        rssiDbm: null,
        interference: 'acceptable',
      })),
      cpu: { model: 'ARMv7 Processor rev 0 (v7l)', clock: '800 MHz (dual-core)' },
      cfeVersion: 'v1.0.31',
      nvram: { sizeBytes: 131072, freeBytes: 92228 },
      uptimeText: null,
    };
  }

  async getNvramShow(): Promise<CommandResult> {
    await delay(600);
    const map: Record<string, string> = {
      ...this.nvramMap(),
      'pci/1/1/boardflags': '0x80003200',
      'pci/2/1/rpcal5gb0': '0x95f6\n',
      sdram_init: '0x0000',
      clkfreq: '800,533',
      wl0_hwaddr: 'E4:F4:C6:0A:12:7C',
      http_passwd: 'simulator-admin',
      wl_ifnames: 'eth1 eth2',
      lan_ifnames: 'vlan1 eth1 eth2',
      wan_ifname: 'vlan2',
      wan_iface: this.wan.staIfname || 'vlan2',
      w11_mode: 'sta',
      NC_Verbosity: '2',
    };
    const lines = Object.entries(map).map(([k, v]) => `${k}=${v}`);
    const used = lines.join('\n').length;
    return ok('nvram show 2>&1', `${lines.join('\n')}\nsize: ${used} bytes (${131072 - used} left)`);
  }

  async getArpTable(): Promise<CommandResult> {
    await delay(200);
    const header = 'IP address       HW type     Flags       HW address            Mask     Device';
    const rows = this.devices.map((d) => `${d.ip.padEnd(17)}0x1         ${d.online ? '0x2' : '0x0'}         ${d.mac.toLowerCase()}     *        br0`);
    return ok('cat /proc/net/arp', [header, ...rows].join('\n'));
  }

  async getInterfaces(): Promise<CommandResult> {
    await delay(250);
    return ok(
      'ifconfig',
      [
        'br0       Link encap:Ethernet  HWaddr E4:F4:C6:0A:12:7B',
        `          inet addr:${this.lan.ipaddr}  Bcast:192.168.1.255  Mask:${this.lan.netmask}`,
        '          UP BROADCAST RUNNING MULTICAST  MTU:1500  Metric:1',
        '',
        'eth1      Link encap:Ethernet  HWaddr E4:F4:C6:0A:12:7C',
        '          UP BROADCAST RUNNING MULTICAST  MTU:1500  Metric:1',
        '',
        'eth2      Link encap:Ethernet  HWaddr E4:F4:C6:0A:12:7D',
        '          UP BROADCAST RUNNING MULTICAST  MTU:1500  Metric:1',
        '',
        'vlan2     Link encap:Ethernet  HWaddr E4:F4:C6:0A:12:7E',
        `          inet addr:${this.wan.ipaddr}  Mask:${this.wan.netmask}`,
        '          UP BROADCAST RUNNING MULTICAST  MTU:1500  Metric:1',
        `          RX bytes:${Math.round(this.rxBytes)}  TX bytes:${Math.round(this.txBytes)}`,
      ].join('\n')
    );
  }

  async getConnectionStatus(): Promise<CommandResult> {
    await delay(300);
    return ok(
      'route -n; conntrack count; resolv.conf',
      [
        '== Routes ==',
        'Kernel IP routing table',
        'Destination     Gateway         Genmask         Flags Metric Ref    Use Iface',
        `0.0.0.0         ${this.wan.gateway.padEnd(16)}0.0.0.0         UG    0      0        0 vlan2`,
        '192.168.1.0     0.0.0.0         255.255.255.0   U     0      0        0 br0',
        '',
        '== Tracked connections ==',
        String(180 + Math.round(Math.random() * 60)),
        '',
        '== DNS ==',
        ...this.wan.dns.map((d) => `nameserver ${d}`),
      ].join('\n')
    );
  }
}
