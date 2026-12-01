/**
 * NVRAM key registry — the single source of truth for every NVRAM variable this UI
 * is allowed to WRITE, what it means, which values are legal, and how risky it is.
 *
 * Why: FreshTomato keeps its whole configuration in NVRAM and services read it at
 * start-up. A wrong value in the wrong key can take a radio, the LAN or the WAN down,
 * and hardware/boot keys can stop the router from booting at all.
 *
 * Rules enforced by FreshTomatoClient.setNvram():
 *   1. A key with no entry here is refused before anything is sent.
 *   2. Every value is validated by its entry's validator.
 *   3. Keys matching PROTECTED_KEY_PATTERNS are never written (not even by restore).
 *   4. After writing, keys are read back and compared (see NvramVerifyError).
 *
 * `verified` records whether the key name + validator were confirmed against the
 * Tomato httpd source (router/httpd/tomato.c nvset_list, ARM tree). Unverified keys
 * are FreshTomato additions that were not in that table; they are written with
 * `nvram set` over the shell and are read back afterwards, so a wrong assumption
 * surfaces as an error instead of silently doing nothing.
 */

export type NvramRisk = 'low' | 'medium' | 'high';

/** tomato.cgi only stores keys present in its own nvset_list; others are silently ignored. */
export type NvramWritePath = 'cgi' | 'shell';

export interface NvramKeySpec {
  /** Display pattern, e.g. "wl<N>_ssid" */
  name: string;
  pattern: RegExp;
  label: string;
  description: string;
  /** Meaning of each allowed value, when the value is an enum */
  values?: Record<string, string>;
  /** Human readable format, e.g. "IPv4 address" */
  format: string;
  /** Returns an error message, or null when valid */
  validate: (value: string) => string | null;
  risk: NvramRisk;
  /** What can go wrong with a bad value */
  impact: string;
  /** Service typically restarted after a change */
  service?: string;
  path: NvramWritePath;
  verified: boolean;
  /** Value must never appear in logs or UI */
  secret?: boolean;
  /**
   * Only write when the key already exists on the router. Used for build-specific
   * features (e.g. band steering is SDK7-only and absent on an R6400), so the UI never
   * creates stray keys that nothing reads.
   */
  onlyIfPresent?: boolean;
}

// ---------------------------------------------------------------------------
// Validators
// ---------------------------------------------------------------------------

const ok = null;

const oneOf =
  (...allowed: string[]) =>
  (v: string) =>
    allowed.includes(v) ? ok : `must be one of: ${allowed.join(', ')}`;

const intRange = (min: number, max: number) => (v: string) =>
  /^-?\d+$/.test(v) && Number(v) >= min && Number(v) <= max ? ok : `must be a whole number from ${min} to ${max}`;

const length = (min: number, max: number) => (v: string) =>
  v.length >= min && v.length <= max ? ok : `must be ${min}–${max} characters`;

const noControl = (v: string) => (/[\x00-\x1f\x7f]/.test(v) ? 'must not contain control characters or line breaks' : ok);

const all =
  (...fns: ((v: string) => string | null)[]) =>
  (v: string) => {
    for (const f of fns) {
      const e = f(v);
      if (e) return e;
    }
    return ok;
  };

export function isIpv4(v: string): boolean {
  const p = v.split('.');
  return p.length === 4 && p.every((x) => /^\d{1,3}$/.test(x) && Number(x) <= 255);
}

const usableIpv4 = (v: string) => {
  if (!isIpv4(v)) return 'must be an IPv4 address like 192.168.1.1';
  if (v === '0.0.0.0' || v === '255.255.255.255') return 'must not be 0.0.0.0 or 255.255.255.255';
  return ok;
};

const netmask = (v: string) => {
  if (!isIpv4(v)) return 'must be a subnet mask like 255.255.255.0';
  const n = v.split('.').reduce((acc, o) => (acc << 8) + Number(o), 0) >>> 0;
  const inverted = ~n >>> 0;
  if (n === 0 || (inverted & (inverted + 1)) !== 0) return 'is not a valid contiguous subnet mask';
  return ok;
};

const ipv4List = (max: number) => (v: string) => {
  if (v === '') return ok;
  const parts = v.split(' ');
  if (parts.length > max) return `may list at most ${max} servers`;
  if (parts.some((p) => usableIpv4(p) !== null)) return 'must be IPv4 addresses separated by single spaces';
  return v.length <= 50 ? ok : 'is too long (50 characters max)';
};

const ifname = (v: string) => (v === '' || /^[a-zA-Z0-9._-]{1,15}$/.test(v) ? ok : 'must be an interface name such as eth1');

/** WPA passphrase: 8–63 printable ASCII, or exactly 64 hex digits. */
const wpaPsk = (v: string) => {
  if (/^[0-9a-fA-F]{64}$/.test(v)) return ok;
  if (v.length < 8 || v.length > 63) return 'must be 8–63 characters (or 64 hex digits)';
  if (/[^\x20-\x7e]/.test(v)) return 'must use printable ASCII characters only';
  return ok;
};

const ssid = (v: string) => {
  const bytes = new TextEncoder().encode(v).length;
  if (bytes < 1 || bytes > 32) return 'must be 1–32 bytes';
  return noControl(v);
};

/** rruleN = enabled|start|end|days|targets|...|description */
const rrule = (v: string) => {
  if (v === '') return ok; // empty = unused slot, as FreshTomato stores it ("rrule1=")
  if (v.length > 2048) return 'is longer than 2048 characters';
  if (/[\r\n]/.test(v)) return 'must not contain line breaks';
  const f = v.split('|');
  if (f.length < 9) return 'must have at least 9 "|"-separated fields';
  if (!['0', '1'].includes(f[0])) return 'field 1 (enabled) must be 0 or 1';
  const t = (x: string) => /^-?\d+$/.test(x) && Number(x) >= -1 && Number(x) <= 1439;
  if (!t(f[1]) || !t(f[2])) return 'start/end must be minutes 0–1439, or -1 for all day';
  if ((f[1] === '-1') !== (f[2] === '-1')) return 'start and end must both be -1 (all day) or both be times';
  if (!/^\d+$/.test(f[3]) || Number(f[3]) < 1 || Number(f[3]) > 127) return 'days must be a bitmask from 1 to 127';
  for (const target of f[4].split('>').filter(Boolean)) {
    if (!/^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/.test(target) && !/^[0-9.\-/]+$/.test(target)) {
      return `target "${target}" must be a MAC address, IP or IP range`;
    }
  }
  return ok;
};

/**
 * Static routes: "dest<gateway<netmask<metric<iface<description" joined by ">".
 * Same field order and interface names as the router's advanced-routing page.
 */
const ROUTE_INTERFACES = ['LAN', 'LAN1', 'LAN2', 'LAN3', 'WAN', 'WAN2', 'WAN3', 'WAN4', 'MAN', 'MAN2', 'MAN3', 'MAN4'];

const staticRoutes = (v: string) => {
  if (v === '') return ok;
  if (v.length > 2048) return 'is longer than 2048 characters';
  if (/[\r\n]/.test(v)) return 'must not contain line breaks';
  for (const route of v.split('>')) {
    const f = route.split('<');
    if (f.length !== 6) return 'each route needs 6 "<"-separated fields (destination, gateway, netmask, metric, interface, description)';
    const [dest, gateway, mask, metric, iface, desc] = f;
    if (usableIpv4(dest) !== null) return `destination "${dest}" must be an IPv4 address`;
    if (usableIpv4(gateway) !== null) return `gateway "${gateway}" must be an IPv4 address`;
    if (netmask(mask) !== null) return `netmask "${mask}" is not a valid subnet mask`;
    if (!/^\d+$/.test(metric) || Number(metric) > 4294967295) return 'metric must be a whole number from 0 to 4294967295';
    if (!ROUTE_INTERFACES.includes(iface)) return `interface "${iface}" must be one of: ${ROUTE_INTERFACES.join(', ')}`;
    if (desc.length > 50) return 'description is too long (50 characters max)';
  }
  return ok;
};

/** Dynamic DNS client: "provider<user:pass<host<wildcard<mx<backupmx<custom|token". */
const ddnsClient = (v: string) => {
  if (v === '') return ok;
  if (v.length > 2048) return 'is longer than 2048 characters';
  if (/[\r\n]/.test(v)) return 'must not contain line breaks';
  if (!/^[a-z0-9-]+</.test(v) && !/^[a-z0-9-]+$/.test(v)) return 'must start with a provider code such as dyndns';
  return ok;
};

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

const WL = String.raw`wl\d+(?:\.\d+)?`;
const WL_PHYS = String.raw`wl\d+`;

export const NVRAM_SCHEMA: NvramKeySpec[] = [
  // ----- Wireless (per radio; wl0 = first radio, wl1 = second, wl0.1 = virtual/guest) -----
  {
    name: 'wl<N>_radio',
    pattern: new RegExp(`^${WL}_radio$`),
    label: 'Radio enabled',
    description: 'Whether this radio / virtual network is switched on at start-up.',
    values: { '0': 'Off', '1': 'On' },
    format: '0 or 1',
    validate: oneOf('0', '1'),
    risk: 'low',
    impact: 'Wi-Fi on this band turns off; wired access is unaffected.',
    service: 'wireless-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wl<N>_mode',
    pattern: new RegExp(`^${WL_PHYS}_mode$`),
    label: 'Wireless mode',
    description: 'Role of the physical radio.',
    values: {
      ap: 'Access Point — broadcasts a network for your devices',
      sta: 'Wireless Client — joins another network and uses it as WAN',
      wet: 'Wireless Ethernet Bridge — joins another network on the same subnet',
      psta: 'Media Bridge (ARM SDK6/7 builds)',
      wds: 'WDS — links access points together',
    },
    format: 'ap | sta | wet | psta | wds',
    validate: oneOf('ap', 'sta', 'wet', 'psta', 'wds'),
    risk: 'high',
    impact: 'Wrong mode takes this radio off your network; sta/wet also change how WAN/LAN work. Recover over a wired port.',
    service: 'net-restart',
    path: 'cgi',
    verified: true, // psta is a FreshTomato addition; older Tomato validated length 2–3
  },
  {
    name: 'wl<N>_ssid',
    pattern: new RegExp(`^${WL}_ssid$`),
    label: 'Network name (SSID)',
    description: 'Name broadcast in AP mode, or the upstream network to join in client modes.',
    format: '1–32 bytes, no line breaks',
    validate: ssid,
    risk: 'medium',
    impact: 'Wireless devices must reconnect to the new name.',
    service: 'wireless-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wl<N>_channel',
    pattern: new RegExp(`^${WL_PHYS}_channel$`),
    label: 'Channel',
    description: 'Control channel; 0 lets the driver choose automatically.',
    format: '0 (Auto) or 1–216; must be legal for the band and country',
    validate: intRange(0, 216),
    risk: 'medium',
    impact: 'A channel not valid for the band/country can leave the radio unable to start.',
    service: 'wireless-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wl<N>_security_mode',
    pattern: new RegExp(`^${WL}_security_mode$`),
    label: 'Security mode',
    description: 'Authentication method for the network.',
    values: {
      disabled: 'Open — no password',
      wpa_personal: 'WPA Personal',
      wpa2_personal: 'WPA2 Personal',
      wpaX_personal: 'WPA / WPA2 Personal (mixed)',
    },
    format: 'disabled | wpa_personal | wpa2_personal | wpaX_personal',
    // Enterprise/RADIUS/WEP exist in firmware but this UI never writes them.
    validate: oneOf('disabled', 'wpa_personal', 'wpa2_personal', 'wpaX_personal'),
    risk: 'medium',
    impact: 'Devices that do not support the mode cannot connect.',
    service: 'wireless-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wl<N>_crypto',
    pattern: new RegExp(`^${WL}_crypto$`),
    label: 'Cipher',
    description: 'WPA data encryption cipher.',
    values: { aes: 'AES (CCMP)', tkip: 'TKIP (legacy)', 'tkip+aes': 'TKIP + AES' },
    format: 'aes | tkip | tkip+aes',
    validate: oneOf('aes', 'tkip', 'tkip+aes'),
    risk: 'low',
    impact: 'Old devices may not support AES-only.',
    service: 'wireless-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wl<N>_nbw_cap',
    pattern: new RegExp(`^${WL}_nbw_cap$`),
    label: 'Channel width',
    description: 'Maximum channel width the radio may use.',
    values: { '0': '20 MHz', '1': '40 MHz', '3': '80 MHz' },
    format: '0 (20 MHz), 1 (40 MHz) or 3 (80 MHz)',
    validate: oneOf('0', '1', '3'),
    risk: 'medium',
    impact: 'A width the channel does not support can leave the radio unable to start.',
    service: 'wireless-restart',
    path: 'shell',
    verified: false,
  },
  {
    name: 'wl<N>_wpa_psk',
    pattern: new RegExp(`^${WL}_wpa_psk$`),
    label: 'Wi-Fi password',
    description: 'WPA pre-shared key.',
    format: '8–63 printable ASCII characters, or 64 hex digits',
    validate: wpaPsk,
    risk: 'medium',
    impact: 'Every wireless device must re-enter the password.',
    service: 'wireless-restart',
    path: 'cgi',
    verified: true,
    secret: true,
  },
  {
    name: 'wl_bsteering',
    pattern: /^wl_bsteering$/,
    label: 'Band steering',
    description: 'Moves dual-band clients between 2.4 and 5 GHz (FreshTomato SDK7 feature). Must be off when a radio is a client/bridge.',
    values: { '0': 'Off', '1': 'On' },
    format: '0 or 1',
    validate: oneOf('0', '1'),
    risk: 'low',
    impact: 'Clients may stick to a weaker band.',
    service: 'wireless-restart',
    path: 'shell',
    verified: false,
    onlyIfPresent: true,
  },

  // ----- WAN -----
  {
    name: 'wan_proto',
    pattern: /^wan_proto$/,
    label: 'Internet connection type',
    description: 'How the router obtains its WAN address.',
    values: { dhcp: 'Automatic (DHCP)', static: 'Static IP', pppoe: 'PPPoE', pptp: 'PPTP', l2tp: 'L2TP', lte: '4G/LTE modem' },
    format: 'dhcp | static | pppoe | pptp | l2tp | lte (ppp3g is not written by this UI)',
    validate: oneOf('dhcp', 'static', 'pppoe', 'pptp', 'l2tp', 'lte'),
    risk: 'high',
    impact: 'Wrong type means no internet until corrected; LAN access is unaffected.',
    service: 'wan-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wan_ipaddr',
    pattern: /^wan_ipaddr$/,
    label: 'WAN IP address',
    description: 'Static WAN address (only used when wan_proto=static).',
    format: 'IPv4 address',
    validate: usableIpv4,
    risk: 'high',
    impact: 'No internet if wrong.',
    service: 'wan-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wan_netmask',
    pattern: /^wan_netmask$/,
    label: 'WAN subnet mask',
    description: 'Static WAN netmask.',
    format: 'contiguous IPv4 netmask',
    validate: netmask,
    risk: 'high',
    impact: 'No internet if wrong.',
    service: 'wan-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wan_gateway',
    pattern: /^wan_gateway$/,
    label: 'WAN gateway',
    description: 'Static default gateway.',
    format: 'IPv4 address',
    validate: usableIpv4,
    risk: 'high',
    impact: 'No internet if wrong.',
    service: 'wan-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wan_dns',
    pattern: /^wan_dns$/,
    label: 'Static DNS servers',
    description: 'Space-separated DNS servers. Empty = use the ISP-provided servers.',
    format: 'up to 3 IPv4 addresses separated by spaces (50 chars max)',
    validate: ipv4List(3),
    risk: 'medium',
    impact: 'Name lookups fail for every device if the servers are unreachable.',
    service: 'dnsmasq-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wan_dns_auto',
    pattern: /^wan_dns_auto$/,
    label: 'Use ISP DNS',
    description:
      'When 1, the router uses the DNS servers handed out by the ISP and ignores wan_dns. Must be 0 for wan_dns (custom / Pi-hole) to take effect.',
    values: { '0': 'Use wan_dns (manual)', '1': 'Use ISP-provided DNS' },
    format: '0 or 1',
    validate: oneOf('0', '1'),
    risk: 'medium',
    impact: 'With 1, custom DNS servers are silently ignored.',
    service: 'dnsmasq-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wan_sta',
    pattern: /^wan_sta$/,
    label: 'Wireless Client WAN interface',
    description: 'Physical radio interface used as WAN in Wireless Client mode (e.g. eth1).',
    format: 'interface name, or empty',
    validate: ifname,
    risk: 'high',
    impact: 'WAN binds to the wrong interface: no internet in Wireless Client mode.',
    service: 'net-restart',
    path: 'shell',
    verified: false,
  },
  {
    name: 'wan_ppp_username',
    pattern: /^wan_ppp_username$/,
    label: 'PPPoE username',
    description: 'ISP account username for PPPoE.',
    format: 'up to 60 characters',
    validate: all(length(0, 60), noControl),
    risk: 'medium',
    impact: 'PPPoE login fails.',
    service: 'wan-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wan_ppp_passwd',
    pattern: /^wan_ppp_passwd$/,
    label: 'PPPoE password',
    description: 'ISP account password for PPPoE.',
    format: 'up to 60 characters',
    validate: all(length(0, 60), noControl),
    risk: 'medium',
    impact: 'PPPoE login fails.',
    service: 'wan-restart',
    path: 'cgi',
    verified: true,
    secret: true,
  },

  // ----- LAN / DHCP -----
  {
    name: 'lan_proto',
    pattern: /^lan_proto$/,
    label: 'DHCP server',
    description: 'Whether dnsmasq hands out addresses on the LAN.',
    values: { dhcp: 'DHCP server on', static: 'DHCP server off' },
    format: 'dhcp | static',
    validate: oneOf('dhcp', 'static'),
    risk: 'medium',
    impact: 'With DHCP off, new devices get no address unless another DHCP server exists.',
    service: 'dnsmasq-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'dhcpd_startip',
    pattern: /^dhcpd_startip$/,
    label: 'DHCP pool start',
    description: 'First address handed out by the DHCP server.',
    format: 'IPv4 address inside the LAN subnet',
    validate: usableIpv4,
    risk: 'medium',
    impact: 'Devices may get no address or addresses outside the LAN.',
    service: 'dnsmasq-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'dhcpd_endip',
    pattern: /^dhcpd_endip$/,
    label: 'DHCP pool end',
    description: 'Last address handed out by the DHCP server.',
    format: 'IPv4 address inside the LAN subnet, after the start',
    validate: usableIpv4,
    risk: 'medium',
    impact: 'Devices may get no address or addresses outside the LAN.',
    service: 'dnsmasq-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'dhcp_lease',
    pattern: /^dhcp_lease$/,
    label: 'DHCP lease time',
    description: 'Lease duration in minutes.',
    format: 'minutes, 1–99999',
    validate: intRange(1, 99999),
    risk: 'low',
    impact: 'Very short leases cause frequent renewals.',
    service: 'dnsmasq-restart',
    path: 'cgi',
    verified: true,
  },

  // ----- Access restrictions -----
  {
    name: 'rrule<N>',
    pattern: /^rrule([0-9]|[1-4][0-9])$/,
    label: 'Access restriction rule',
    description:
      'enabled|startMin|endMin|daysMask|targets|…|description. start/end are minutes after midnight (-1 = all day), daysMask Sun=1…Sat=64 (127 = every day), targets joined by ">".',
    format: 'pipe-separated rule (see description), max 2048 chars, slot 0–49',
    validate: rrule,
    risk: 'medium',
    impact: 'A broad target can block internet for every device.',
    service: 'restrict-restart',
    path: 'cgi',
    verified: true,
  },

  {
    name: 'http_lanport',
    pattern: /^http_lanport$/,
    label: 'Local HTTP port',
    description: 'Local port the router web interface listens on (default 80). Changing it means reconnecting at the new port.',
    format: 'whole number from 2 to 65535',
    validate: intRange(2, 65535),
    risk: 'high',
    impact: 'You lose the connection to the router page until you reconnect at the new port.',
    service: 'admin-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'https_lanport',
    pattern: /^https_lanport$/,
    label: 'Local HTTPS port',
    description: 'Local port the router web interface listens on (default 443). Changing it means reconnecting at the new port.',
    format: 'whole number from 2 to 65535',
    validate: intRange(2, 65535),
    risk: 'high',
    impact: 'You lose the connection to the router page until you reconnect at the new port.',
    service: 'admin-restart',
    path: 'cgi',
    verified: true,
  },

  // ----- Router (LAN) address. Changing it drops the connection to the router -----
  {
    name: 'lan_ipaddr',
    pattern: /^lan_ipaddr$/,
    label: 'Router address',
    description: 'The router’s own address on your home network. Changing it means reconnecting at the new address.',
    format: 'IPv4 address',
    validate: usableIpv4,
    risk: 'high',
    impact: 'You lose the connection to the router page until you reconnect at the new address.',
    service: '*',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'lan_netmask',
    pattern: /^lan_netmask$/,
    label: 'Router subnet mask',
    description: 'Subnet mask of the home network.',
    format: 'subnet mask, e.g. 255.255.255.0',
    validate: netmask,
    risk: 'high',
    impact: 'Wrong mask cuts off devices outside the new range.',
    service: '*',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'lan_gateway',
    pattern: /^lan_gateway$/,
    label: 'LAN gateway',
    description: 'Default gateway for the LAN (used only when set).',
    format: 'IPv4 address',
    validate: (v) => (v === '' || usableIpv4(v) === null ? ok : 'must be an IPv4 address'),
    risk: 'medium',
    impact: 'Wrong gateway breaks routing for LAN devices.',
    service: '*',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'dhcp_moveip',
    pattern: /^dhcp_moveip$/,
    label: 'Automatic LAN address helper',
    description: 'GUI helper for automatic IP change. Always 0 for a manual change.',
    format: '0',
    validate: oneOf('0'),
    risk: 'low',
    impact: 'Used only by the classic UI.',
    service: '*',
    path: 'cgi',
    verified: true,
  },

  // ----- Tunnel and modem WAN types (Advanced > Internet) -----
  {
    name: 'wan_pptp_server_ip',
    pattern: /^wan_pptp_server_ip$/,
    label: 'PPTP server',
    description: 'Address or host name of the PPTP tunnel server (wan_proto=pptp).',
    format: 'IPv4 address or host name, up to 128 characters',
    validate: all(length(0, 128), noControl),
    risk: 'medium',
    impact: 'PPTP cannot connect. The internet stays down until corrected.',
    service: 'wan-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wan_l2tp_server_ip',
    pattern: /^wan_l2tp_server_ip$/,
    label: 'L2TP server',
    description: 'Address or host name of the L2TP tunnel server (wan_proto=l2tp).',
    format: 'IPv4 address or host name, up to 128 characters',
    validate: all(length(0, 128), noControl),
    risk: 'medium',
    impact: 'L2TP cannot connect. The internet stays down until corrected.',
    service: 'wan-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wan_pptp_dhcp',
    pattern: /^wan_pptp_dhcp$/,
    label: 'Use DHCP on tunnel',
    description: '1 = take the tunnel address by DHCP, 0 = use the static address fields.',
    format: '0 or 1',
    validate: oneOf('0', '1'),
    risk: 'medium',
    impact: 'Wrong value gives the tunnel no address.',
    service: 'wan-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wan_modem_dev',
    pattern: /^wan_modem_dev$/,
    label: 'Modem device',
    description: 'Device node of the USB modem, for example /dev/ttyUSB0 or /dev/cdc-wdm1.',
    format: 'device path, up to 14 characters',
    validate: (v) => (v === '' || (/^\/dev\/[A-Za-z0-9_-]{1,10}$/.test(v) || /^[A-Za-z0-9_-]{1,14}$/.test(v)) ? ok : 'must be a device such as /dev/ttyUSB0'),
    risk: 'medium',
    impact: 'Wrong device means the modem never connects.',
    service: 'wan-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wan_modem_apn',
    pattern: /^wan_modem_apn$/,
    label: 'Modem APN',
    description: 'Access point name from your mobile carrier. Empty = not sent.',
    format: 'up to 25 characters',
    validate: all(length(0, 25), noControl),
    risk: 'medium',
    impact: 'Wrong APN means no mobile data.',
    service: 'wan-restart',
    path: 'cgi',
    verified: true,
  },
  {
    name: 'wan_modem_pin',
    pattern: /^wan_modem_pin$/,
    label: 'SIM PIN',
    description: 'PIN for the SIM card. Leave empty if the SIM has no PIN.',
    format: 'up to 6 digits',
    validate: (v) => (v === '' || /^\d{1,6}$/.test(v) ? ok : 'must be up to 6 digits'),
    risk: 'medium',
    impact: 'A wrong PIN can lock the SIM after a few tries.',
    service: 'wan-restart',
    path: 'cgi',
    verified: true,
    secret: true,
  },

  // ----- Static routes (Advanced > Network) -----
  {
    name: 'routes_static',
    pattern: /^routes_static$/,
    label: 'Static routes',
    description:
      'Routes joined by ">". Each route is destination<gateway<netmask<metric<interface<description. Interface is LAN, LAN1–LAN3, WAN, WAN2–WAN4 or MAN, MAN2–MAN4 (same names as the router UI).',
    format: 'routes separated by ">", fields separated by "<" (max 2048 chars)',
    validate: staticRoutes,
    risk: 'medium',
    impact: 'A wrong route can send traffic for a network to the wrong interface or drop it, including management traffic.',
    service: 'routing-restart',
    path: 'cgi',
    verified: true,
  },

  // ----- Dynamic DNS (Basic > Dynamic DNS), one slot per client 0–3 -----
  {
    name: 'ddnsx<N>',
    pattern: /^ddnsx[0-3]$/,
    label: 'Dynamic DNS client',
    description:
      'provider<user:password<hostname<wildcard<mx<backup-mx<custom-url-or-token, fields separated by "<". An empty value disables the client. Fields a provider does not use are left empty.',
    format: 'fields separated by "<" (max 2048 chars); first field is the provider code or empty',
    validate: ddnsClient,
    risk: 'low',
    impact: 'A wrong provider or credentials stops dynamic DNS updates. Your public name then points to an old address.',
    service: 'ddns-restart',
    path: 'cgi',
    verified: true,
    secret: true, // the value holds the DDNS password, so it is masked everywhere
  },
];

/**
 * Keys this UI must NEVER write, including from a restore file. These describe the
 * hardware, bootloader (CFE) and radio calibration. Wrong values here can prevent the
 * router from booting or permanently degrade the radios.
 */
export const PROTECTED_KEY_PATTERNS: { pattern: RegExp; reason: string }[] = [
  { pattern: /^\d+:/, reason: 'Per-radio SROM calibration (e.g. 0:boardflags, 1:pa2ga0)' },
  { pattern: /^(pci|sb)\//, reason: 'Radio/PCI hardware calibration' },
  { pattern: /^devpath\d+$/, reason: 'Hardware device path' },
  { pattern: /^board(type|num|rev|flags\d*|vendor|_id)$/, reason: 'Board identification' },
  { pattern: /^(sromrev|ccode|regrev|xtalfreq|clkfreq|cpurev|chiprev|chipnum)$/, reason: 'Chip, clock or regulatory hardware setting' },
  { pattern: /^sdram_/, reason: 'Memory timing — wrong values prevent booting' },
  { pattern: /^(bootflags|bootnv_ver|boot_wait|wait_time|partialboots|reset_gpio|watchdog|nvram_ver|manual_boot_nv)$/, reason: 'Bootloader behaviour' },
  { pattern: /^(cfe_|pmon_|os_(flash|ram)_addr)/, reason: 'Bootloader (CFE) setting' },
  { pattern: /^(et\d*|il\d*|wl\d*(\.\d+)?_hw|wan_hw|lan_hw|)macaddr$|_hwaddr$/, reason: 'Hardware MAC address' },
  { pattern: /^(model|modelNumber|productid|odmpid|hardware_version|firmver|secret_code|wps_device_pin)$/, reason: 'Factory identification' },
  { pattern: /^(os_version|os_date|t_model|t_model_name|t_fix1|t_features|http_id|restore_defaults)$/, reason: 'Set by firmware at boot' },
  { pattern: /^gpio\d+$/, reason: 'GPIO wiring' },
];

/**
 * Keys a restore may write only after explicit opt-in: correct values are
 * device-specific and a mismatch locks you out (fixable with a factory reset).
 */
export const HIGH_RISK_RESTORE_PATTERNS: { pattern: RegExp; reason: string }[] = [
  { pattern: /^vlan\d+(ports|hwname|vid)$/, reason: 'Switch port / VLAN layout' },
  { pattern: /^(lan|wan|wl|lan\d)_ifnames?$|^(lan|wan)\d*_ifname$/, reason: 'Interface bindings' },
  { pattern: /^(lan_ipaddr|lan_netmask)$/, reason: 'Router LAN address — you may lose access to this page' },
  { pattern: /^(http_lanport|https_lanport|http_enable|https_enable|web_wl_filter|remote_management|http_passwd)$/, reason: 'Admin access' },
  { pattern: /^wl\d*_country(_code|_rev)?$/, reason: 'Wireless regulatory domain' },
];

export function findNvramSpec(key: string): NvramKeySpec | undefined {
  return NVRAM_SCHEMA.find((s) => s.pattern.test(key));
}

export function protectedReason(key: string): string | null {
  return PROTECTED_KEY_PATTERNS.find((p) => p.pattern.test(key))?.reason ?? null;
}

export function highRiskReason(key: string): string | null {
  return HIGH_RISK_RESTORE_PATTERNS.find((p) => p.pattern.test(key))?.reason ?? null;
}

export function isSecretKey(key: string): boolean {
  return (
    Boolean(findNvramSpec(key)?.secret) ||
    /(passwd|password|psk|secret|token|private|hostkey|ecdsakey|ed25519|dsskey|ca_key|_key\d?$|_key$)/i.test(key)
  );
}

export interface NvramIssue {
  key: string;
  message: string;
}

/** Validates a set of writes against the registry. Returns every problem found. */
export function validateNvramWrite(vars: Record<string, string>): NvramIssue[] {
  const issues: NvramIssue[] = [];
  for (const [key, value] of Object.entries(vars)) {
    const prot = protectedReason(key);
    if (prot) {
      issues.push({ key, message: `is a protected hardware/boot key (${prot}) and is never written` });
      continue;
    }
    const spec = findNvramSpec(key);
    if (!spec) {
      issues.push({ key, message: 'is not in the NVRAM registry; refusing to write an unknown key' });
      continue;
    }
    const err = spec.validate(value);
    if (err) issues.push({ key, message: `${spec.label} ${err}` });
  }
  return issues;
}

/** Masks secret values for display. */
export function displayNvramValue(key: string, value: string): string {
  return isSecretKey(key) ? (value ? '••••••••' : '(empty)') : value === '' ? '(empty)' : value;
}
