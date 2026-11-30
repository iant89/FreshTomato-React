/**
 * NVRAM safety self-test. Runs the real FreshTomatoClient against an in-memory fake router.
 *   npx tsx scripts/nvram-selftest.ts
 */
import {
  derivePortRoles,
  parseStatusData,
  decodeShellResponse,
  FreshTomatoClient,
  MAX_SHELL_COMMAND,
  NvramValidationError,
  NvramVerifyError,
  parseChanspecs,
  parseNvramBackup,
  planNvramRestore,
  serializeNvramBackup,
  shellQuote,
} from '../src/lib/freshtomato-client';
import { NVRAM_SCHEMA, validateNvramWrite } from '../src/lib/nvram-schema';
import { maskNvramShow, parseNvramShow } from '../src/lib/nvram-inspect';
import { centerChannel, channelSpan, mergeScan, parseScanResults, scoreChannels, updateSeen } from '../src/lib/wifi-spectrum';
import { assignmentLabel, decodeMac, lookupVendor } from '../src/lib/mac-decode';

let failures = 0;
const check = (name: string, cond: boolean, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  -> ${detail}` : ''}`);
  if (!cond) failures++;
};

// ---------------------------------------------------------------- fake router
const nvram: Record<string, string> = {
  wl0_ssid: 'Home',
  wan_proto: 'dhcp',
  // values copied from the R6400 dump (no secrets)
  rrule0: '0|-1|-1|127|BC:5C:17:2E:E3:C8|||0|BC:5C:17:2E:E3:C8',
  rrule1: '',
  rrule2: '',
  wan_dns: '172.20.10.1 8.8.8.8',
  wan_dns_auto: '1',
  lan_ipaddr: '10.251.1.1',
  lan_netmask: '255.255.255.0',
  lan_proto: 'dhcp',
  dhcpd_startip: '10.251.1.10',
  dhcpd_endip: '10.251.1.254',
  dhcp_lease: '1440',
};
const requests: { path: string; body: string }[] = [];
/** Keys the fake tomato.cgi silently ignores (simulates a key missing from nvset_list) */
const cgiIgnores = new Set<string>(['dhcp_lease']);

function unquote(v: string) {
  return v.replace(/^'/, '').replace(/'$/, '').replace(/'\\''/g, "'");
}

/** Mimics Tomato httpd web_putj(): quotes, backslashes and non-printables become \\xHH */
const jsEscape = (v: string) =>
  Array.from(new TextEncoder().encode(v))
    .map((b) => (b === 0x22 || b === 0x27 || b === 0x5c || b < 0x20 || b > 0x7e ? `\\x${b.toString(16).padStart(2, '0')}` : String.fromCharCode(b)))
    .join('');
/** Realistic R6400 replies for the status commands */
let procReply = [
  '146402.72 290000.00',
  '0.08 0.03 0.01 1/80 1234',
  'cpu  1000 0 500 90000 20 0 30 0 0 0',
  'MemTotal:         255568 kB',
  'MemFree:          120000 kB',
  'Buffers:            9220 kB',
  'Cached:            18400 kB',
].join('\n');
const netdevReply = [
  'Inter-|   Receive                                                |  Transmit',
  ' face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed',
  '    lo:    1000      10    0    0    0     0          0         0     1000      10    0    0    0     0       0          0',
  ' vlan2: 48213778112 3121 0 0 0 0 0 0 6902114560 2001 0 0 0 0 0 0',
].join('\n');
/** Exactly what Ian's R6400 returned: no CPU sensor, nothing from eth1, 55 °C on eth2 */
let tempReply = ['dmu=', 'tz=', 'wl:eth1=', 'wl:eth2=55 (0x37)'].join('\n');
// FreshTomato's GUI showed eth2 = 47 °C and eth1 = 43 °C for the same router

/** When true, /shell.cgi replies like FreshTomato's System Commands: cmdresult = '…'; */
let wrapShell = true;
let tmpFile = '';
/** When true, /status-data.jsx answers like Ian's R6400 (lines copied from the real file) */
let statusJsx = false;
const STATUS_JSX = [
  'nvstat = { size: 131072, free: 92228 };',
  'etherstates = {\tport0: \'1000FD\',',
  "\tport1: 'DOWN',",
  "\tport2: 'DOWN',",
  "\tport3: '1000FD',",
  "\tport4: 'DOWN'",
  '};',
  "stats.wanup = [1,0,0,0];",
  "stats.wanuptime = ['1 day, 17h 06m 56s','-','-','-'];",
  "stats.wanlease = ['18h 53m 05s','','',''];",
  "stats.dns = [['192.168.1.1:53'],['192.168.2.1:53'],[],[]];",
  "wlstats = [ { radio: 1, client: 0, channel:  9, mhz: 2452, rate: 144, ctrlsb: 'upper', nbw: 40, rssi: 0, noise: -89, intf: 0 }",
  ",{ radio: 1, client: 0, channel:  52, mhz: 5260, rate: 540, ctrlsb: 'lower', nbw: 40, rssi: 0, noise: -92, intf: 0 }",
  '];',
  'sysinfo = {',
  "\tsystemtype: 'ARMv7 Processor rev 0 (v7l)',",
  "\tcpuclk: '800 MHz (dual',",
  "\tuptime: 148038,",
  "\tcputemp: '62',",
  "\twlsense: 'eth1: 2.4G - 44&#176;C&nbsp;/&nbsp;111&#176;F&nbsp;&nbsp;&nbsp;&nbsp;eth2: 5G - 47&#176;C&nbsp;/&nbsp;117&#176;F',",
  "\tcfeversion: 'v1.0.31',",
  '};',
].join('\n');

const fakeFetch = (async (url: string, init?: RequestInit) => {
  const path = url.replace('http://router', '');
  const body = String(init?.body ?? '');
  requests.push({ path, body });
  const params = new URLSearchParams(body);
  let text = '';
  if (path === '/admin-access.asp') text = 'var x = "_http_id=TIDtest123"';
  if (path.startsWith('/status-data.jsx')) {
    if (!statusJsx) return new Response('', { status: 404 });
    if (!path.includes('_http_id=TIDtest123')) return new Response('', { status: 403 });
    text = STATUS_JSX;
  }
  if (path === '/tomato.cgi') {
    for (const [k, v] of params) if (!k.startsWith('_') && !cgiIgnores.has(k)) nvram[k] = v;
  }
  if (path === '/shell.cgi') {
    const cmd = params.get('command') ?? '';
    // temp-file writes used for long values
    if (cmd.startsWith(': > /tmp/.ftreact_nv')) tmpFile = '';
    for (const m of cmd.matchAll(/printf '%s' ('(?:[^']|'\\'')*') >> \/tmp\/\.ftreact_nv/g)) tmpFile += unquote(m[1]);
    const fromTmp = cmd.match(/^nvram set ([A-Za-z0-9_.:/-]+)="\$\(cat \/tmp\/\.ftreact_nv\)"/);
    if (fromTmp) nvram[fromTmp[1]] = tmpFile;
    if (cmd.startsWith('nvram show 2>')) text = Object.entries(nvram).map(([k, v]) => `${k}=${v}`).join('\n');
    const get1 = cmd.match(/^nvram get ('(?:[^']|'\\'')*')$/);
    if (get1) text = nvram[unquote(get1[1])] ?? '';
    for (const m of cmd.matchAll(/nvram set ([A-Za-z0-9_.:/-]+)=('(?:[^']|'\\'')*')/g)) nvram[m[1]] = unquote(m[2]);
    const loop = cmd.match(/^for k in (.+); do echo/);
    if (loop) text = loop[1].split(' ').map((k) => `${k}=${nvram[k] ?? ''}`).join('\n');
    const presence = cmd.match(/grep -oE '\^\(([^)]+)\)='/);
    if (presence) text = presence[1].split('|').map((k) => k.replace(/\\\./g, '.')).filter((k) => k in nvram).join('\n');
    if (cmd.includes('grep "^rrule')) text = Object.entries(nvram).filter(([k]) => /^rrule\d+$/.test(k)).map(([k, v]) => `${k}=${v}`).join('\n');
    if (cmd.startsWith('echo FT_PROBE')) text = 'FT_PROBE_7f3a\nline2\n';
    if (cmd.startsWith('cat /proc/uptime')) text = procReply;
    if (cmd === 'cat /proc/net/dev') text = netdevReply;
    if (cmd.startsWith('echo "dmu=')) text = tempReply;
    if (cmd.startsWith('ping -c 1')) text = 'up\n';
    if (wrapShell) text = `\ncmdresult = '${jsEscape(text)}';`;
  }
  return new Response(text, { status: 200 });
}) as typeof fetch;

const written: string[][] = [];
const client = new FreshTomatoClient({
  baseUrl: 'http://router',
  username: 'root',
  password: 'x',
  fetchImpl: fakeFetch,
  onNvramWrite: (keys) => written.push(keys),
});

// ---------------------------------------------------------------- shell.cgi reply decoding
check('decodes cmdresult wrapper with \\x escapes', decodeShellResponse("\ncmdresult = 'a=1\\x0ab=\\x27q\\x27\\x0a';") === "a=1\nb='q'\n");
check('decodes \\n, \\\\ and \\u escapes', decodeShellResponse("cmdresult = 'x\\ny\\\\z\\u00e9';") === 'x\ny\\zé');
check('decodes UTF-8 sent as bytes', decodeShellResponse(`cmdresult = '${jsEscape('Café')}';`) === 'Café');
check('plain-text replies pass through unchanged', decodeShellResponse('uptime=12\nload=0.1') === 'uptime=12\nload=0.1');
check('probe passes through the wrapped reply', (await client.probeShell()) === null);
wrapShell = false;
check('probe passes with plain-text replies too', (await client.probeShell()) === null);
wrapShell = true;

// ---------------------------------------------------------------- status snapshot
{
  Object.assign(nvram, {
    wan_proto: 'dhcp',
    wan_ipaddr: '192.168.1.153',
    wan_netmask: '255.255.255.0',
    wan_gateway: '192.168.1.1',
    wan_gateway_get: '192.168.1.1',
    wan_get_dns: '192.168.1.1',
    wan_iface: 'vlan2',
    wan_ifname: 'vlan2',
  });
  const before = requests.length;
  const snap = await client.getSystemSnapshot();
  const shellCmds = requests.slice(before).filter((r) => r.path === '/shell.cgi').map((r) => new URLSearchParams(r.body).get('command') ?? '');
  check(`snapshot: uses only short commands (<= ${MAX_SHELL_COMMAND} chars)`, shellCmds.every((c) => c.length <= MAX_SHELL_COMMAND), shellCmds.map((c) => c.length).join(','));
  check('snapshot: uptime parsed', Math.round(snap.uptimeSeconds) === 146403);
  check('snapshot: load parsed', snap.loadAverage[0] === 0.08);
  check('snapshot: memory parsed from meminfo lines', snap.memory.totalKb === 255568 && snap.memory.cachedKb === 18400);
  check('snapshot: no CPU sensor → temperatureC null (R6400)', snap.temperatureC === null, String(snap.temperatureC));
  check('snapshot: 5 GHz raw 55 → 47 °C, matching the FreshTomato GUI', JSON.stringify(snap.radioTemps) === JSON.stringify([{ ifname: 'eth2', celsius: 47 }]), JSON.stringify(snap.radioTemps));
  const savedT = tempReply;
  tempReply = ['dmu=', 'tz=', 'wl:eth1=46 (0x2e)', 'wl:eth2=55 (0x37)'].join('\n');
  const both = await client.getSystemSnapshot();
  check('snapshot: 2.4 GHz raw 46 → 43 °C, matching the FreshTomato GUI', both.radioTemps?.find((r) => r.ifname === 'eth1')?.celsius === 43);
  tempReply = savedT;
  const savedTemp = tempReply;
  tempReply = ['dmu=CPU temperature\t: 58\u00b0C', 'tz=', 'wl:eth1=', 'wl:eth2=55 (0x37)'].join('\n');
  const withCpu = await client.getSystemSnapshot();
  check('snapshot: CPU sensor parsed with degree sign', withCpu.temperatureC === 58, String(withCpu.temperatureC));
  tempReply = ['dmu=620', 'tz=', 'wl:eth1=', 'wl:eth2='].join('\n');
  check('snapshot: bare /proc/dmu value in tenths → 62 °C', (await client.getSystemSnapshot()).temperatureC === 62);
  tempReply = ['dmu=62', 'tz=', 'wl:eth1=', 'wl:eth2='].join('\n');
  check('snapshot: bare /proc/dmu value in degrees → 62 °C', (await client.getSystemSnapshot()).temperatureC === 62);
  tempReply = ['dmu=CPU temperature\t: 62\u00f8C', 'tz=', 'wl:eth1=', 'wl:eth2='].join('\n');
  check('snapshot: CP437 degree sign → 62 °C', (await client.getSystemSnapshot()).temperatureC === 62);
  tempReply = ['dmu=', 'tz=52000', 'wl:eth1=', 'wl:eth2='].join('\n');
  check('snapshot: thermal zone millidegrees parsed', (await client.getSystemSnapshot()).temperatureC === 52);
  tempReply = savedTemp;

  // FreshTomato's own status data wins when available
  const parsedJsx = parseStatusData(STATUS_JSX);
  check('status-data.jsx: cputemp parsed', parsedJsx.cpuTempC === 62);
  check(
    'status-data.jsx: wlsense parsed for both radios',
    JSON.stringify(parsedJsx.radioTemps) === JSON.stringify([{ ifname: 'eth1', celsius: 44 }, { ifname: 'eth2', celsius: 47 }]),
    JSON.stringify(parsedJsx.radioTemps)
  );
  check('status-data.jsx: ports', parsedJsx.ports.map((p) => `${p.port}:${p.up ? p.speedMbps : 'down'}`).join() === '0:1000,1:down,2:down,3:1000,4:down');
  check('status-data.jsx: WAN up, uptime, lease, DNS', parsedJsx.wan.up === true && parsedJsx.wan.uptime === '1 day, 17h 06m 56s' && parsedJsx.wan.lease === '18h 53m 05s' && parsedJsx.wan.dns.join() === '192.168.1.1');
  check('status-data.jsx: live 5 GHz on channel 52 at 40 MHz, 270 Mbps', parsedJsx.radios[1]?.channel === 52 && parsedJsx.radios[1]?.widthMhz === 40 && parsedJsx.radios[1]?.rateMbps === 270);
  check('status-data.jsx: noise and interference', parsedJsx.radios[0]?.noiseDbm === -89 && parsedJsx.radios[0]?.interference === 'acceptable');
  check('status-data.jsx: CPU model + clock', parsedJsx.cpu.model === 'ARMv7 Processor rev 0 (v7l)' && parsedJsx.cpu.clock === '800 MHz (dual-core)');
  check('status-data.jsx: CFE + nvstat', parsedJsx.cfeVersion === 'v1.0.31' && parsedJsx.nvram?.freeBytes === 92228);
  const roles = derivePortRoles(
    { lan_ifnames: 'vlan1 eth2 eth1', wan_ifnames: 'vlan2', wan2_ifnames: 'vlan5', wan_proto: 'dhcp', wan2_proto: 'disabled', mwan_num: '1', vlan1ports: '1 2 3 5*', vlan2ports: '0 5', vlan5ports: '4 5' },
    5
  );
  check(
    'port roles from the R6400 VLAN layout',
    [0, 1, 2, 3, 4].map((p) => `${roles.get(p)?.role}${roles.get(p)?.active ? '' : '-off'}`).join() === 'WAN,LAN,LAN,LAN,WAN 2-off',
    [...roles].map(([p, r]) => `${p}=${r.role}`).join()
  );
  check('missing status data parses to nulls, not errors', parseStatusData('').ports.length === 0 && parseStatusData('').wan.up === null);

  statusJsx = true;
  const before2 = requests.length;
  const viaJsx = await client.getSystemSnapshot();
  check('snapshot: uses CPU temp from status-data.jsx (62 °C)', viaJsx.temperatureC === 62);
  check('snapshot: uses both radio temps from status-data.jsx', viaJsx.radioTemps?.map((r) => `${r.ifname}:${r.celsius}`).join() === 'eth1:44,eth2:47');
  check(
    'snapshot: skips the shell temperature command when status data works',
    !requests.slice(before2).some((r) => (new URLSearchParams(r.body).get('command') ?? '').startsWith('echo "dmu='))
  );
  statusJsx = false;
  check('snapshot: WAN details parsed', snap.wan.ipaddr === '192.168.1.153' && snap.wan.dns.join() === '192.168.1.1');
  check('snapshot: WAN counters from /proc/net/dev', snap.wanRxBytes === 48213778112 && snap.wanTxBytes === 6902114560);
  check('snapshot: internet up', snap.internetReachable === true);
  check('snapshot: CPU ticks parsed', snap.cpuTicks?.total === 91550 && snap.cpuTicks?.idle === 90020, JSON.stringify(snap.cpuTicks));
  const saved = procReply;
  procReply = '';
  let err: unknown = null;
  try {
    await client.getSystemSnapshot();
  } catch (e) {
    err = e;
  }
  check('snapshot: unreadable reply throws with each part shown', err instanceof Error && err.name === 'StatusParseError' && err.message.includes('[proc] (empty)') && err.message.includes('[nvram]'));
  procReply = saved;
}

// ---------------------------------------------------------------- registry
check('every schema entry has a validator and description', NVRAM_SCHEMA.every((s) => s.description && typeof s.validate === 'function'));

const good: Record<string, string> = {
  wl0_radio: '1', 'wl0.1_radio': '0', wl1_mode: 'sta', wl0_ssid: 'Café Net', wl1_channel: '149', wl0_security_mode: 'wpa2_personal',
  wl0_crypto: 'aes', wl0_wpa_psk: 'correct horse', wl_bsteering: '0', wan_proto: 'static', wan_ipaddr: '203.0.113.10',
  wan_netmask: '255.255.255.0', wan_gateway: '203.0.113.1', wan_dns: '1.1.1.1 1.0.0.1', wan_dns_auto: '0', wan_sta: 'eth1', wan_ppp_username: 'user',
  lan_proto: 'dhcp', dhcpd_startip: '192.168.1.100', dhcpd_endip: '192.168.1.200', dhcp_lease: '1440',
  rrule3: '1|1290|420|62|D2:91:4A:0E:55:C1||||School_Nights',
};
check('empty rrule slot (as on the R6400) is valid', validateNvramWrite({ rrule1: '' }).length === 0);
check('valid UI writes pass', validateNvramWrite(good).length === 0, JSON.stringify(validateNvramWrite(good)));

const bad: [string, string][] = [
  ['foo_bar', '1'], // unknown
  ['et0macaddr', '00:11:22:33:44:55'], // protected
  ['0:boardflags', '0x1000'], // protected calibration
  ['sdram_init', '0x0'], // protected
  ['wl0_wpa_psk', 'short'],
  ['wl0_mode', 'apx'],
  ['wl0_channel', '999'],
  ['wl0_ssid', 'x'.repeat(33)],
  ['wl0_ssid', 'line\nbreak'],
  ['wan_netmask', '255.0.255.0'],
  ['wan_dns', '1.1.1.1,8.8.8.8'],
  ['wan_ipaddr', '0.0.0.0'],
  ['wl0_security_mode', 'wep'],
  ['rrule0', '1|-1|-1|0|AA:BB:CC:DD:EE:FF||||x'],
  ['rrule0', '1|-1|600|127|AA:BB:CC:DD:EE:FF||||x'],
  ['rrule50', '1|-1|-1|127|AA:BB:CC:DD:EE:FF||||x'],
  ['dhcp_lease', '0'],
  ['ppp_username', 'user'], // old Tomato name; FreshTomato uses wan_ppp_username
  ['wan_dns_auto', '2'],
  ['w10_mode', 'ap'], // typo key found in the R6400 dump
];
for (const [k, v] of bad) check(`rejects ${k}=${JSON.stringify(v).slice(0, 30)}`, validateNvramWrite({ [k]: v }).length === 1);

// ---------------------------------------------------------------- client writes
await (async () => {
  requests.length = 0;
  let threw = false;
  try {
    await client.setNvram({ wl0_ssid: 'ok', wl0_wpa_psk: 'short' }, 'wireless-restart');
  } catch (e) {
    threw = e instanceof NvramValidationError;
  }
  check('invalid batch throws NvramValidationError', threw);
  check('invalid batch sends nothing to the router', requests.filter((r) => r.path !== '/admin-access.asp').length === 0);

  requests.length = 0;
  nvram.wl_bsteering = '1'; // present on SDK7 builds
  await client.setNvram({ wl0_ssid: "Bob's Wi-Fi", wl_bsteering: '0' }, 'wireless-restart');
  const cgi = requests.find((r) => r.path === '/tomato.cgi');
  const cgiParams = new URLSearchParams(cgi?.body ?? '');
  check('tomato.cgi receives _commit=0', cgiParams.get('_commit') === '0');
  check('tomato.cgi does not receive _nocommit', !cgiParams.has('_nocommit'));
  check('tomato.cgi receives _service', cgiParams.get('_service') === 'wireless-restart');
  check('cgi-path key sent to tomato.cgi', cgiParams.get('wl0_ssid') === "Bob's Wi-Fi");
  check('shell-path key NOT sent to tomato.cgi', !cgiParams.has('wl_bsteering'));
  check('shell-path key written via nvram set', nvram.wl_bsteering === '0');
  check('value with quote stored intact', nvram.wl0_ssid === "Bob's Wi-Fi");
  check('write listener received keys', JSON.stringify(written.at(-1)) === JSON.stringify(['wl0_ssid', 'wl_bsteering']));
  check('no nvram commit sent', !requests.some((r) => /nvram commit/.test(new URLSearchParams(r.body).get('command') ?? '')));

  let verifyErr: unknown = null;
  try {
    await client.setNvram({ dhcp_lease: '720' }, 'dnsmasq-restart');
  } catch (e) {
    verifyErr = e;
  }
  check('silently ignored key throws NvramVerifyError', verifyErr instanceof NvramVerifyError, String(verifyErr));
  check('verify error names the key', verifyErr instanceof NvramVerifyError && verifyErr.keys.includes('dhcp_lease'));

  let psk: unknown = null;
  cgiIgnores.add('wl0_wpa_psk');
  try {
    await client.setNvram({ wl0_wpa_psk: 'super-secret-pass' });
  } catch (e) {
    psk = e;
  }
  check('verify error masks secret values', psk instanceof Error && !psk.message.includes('super-secret-pass'), String(psk));
})();

// ---------------------------------------------------------------- R6400 dump behaviours
await (async () => {
  delete nvram.wl_bsteering;
  await client.setNvram({ wl0_ssid: 'Home', wl_bsteering: '0' });
  check('band steering not created when the build lacks it', !('wl_bsteering' in nvram));
  nvram.wl_bsteering = '1';
  await client.setNvram({ wl_bsteering: '0' });
  check('band steering written when the key exists', nvram.wl_bsteering === '0');
  check('getBandSteering reports support', (await client.getBandSteering()) === false);
  delete nvram.wl_bsteering;
  check('getBandSteering returns null when absent', (await client.getBandSteering()) === null);

  const rules = await client.listAccessRules();
  check('empty rrule slots are not listed as rules', rules.length === 1 && rules[0].slot === 0, JSON.stringify(rules.map((r) => r.slot)));

  await client.saveAccessRule({ slot: 1, enabled: true, startMinutes: -1, endMinutes: -1, daysMask: 127, targets: ['aa:bb:cc:dd:ee:ff'], description: 'Test' });
  check('new rule uses the router layout (field 8 = 0)', nvram.rrule1 === '1|-1|-1|127|AA:BB:CC:DD:EE:FF|||0|Test', nvram.rrule1);

  const lan = await client.getLanConfig();
  check('wan_dns ignored while wan_dns_auto=1', lan.dnsServers.length === 0 && lan.storedDnsServers?.join(' ') === '172.20.10.1 8.8.8.8');
  await client.setLanConfig({ dnsServers: ['192.168.1.2'] });
  check('custom DNS also sets wan_dns_auto=0', nvram.wan_dns === '192.168.1.2' && nvram.wan_dns_auto === '0');
  await client.setLanConfig({ dnsServers: [] });
  check('ISP DNS sets wan_dns_auto=1 and keeps wan_dns', nvram.wan_dns_auto === '1' && nvram.wan_dns === '192.168.1.2');

  await client.setWanConfig({ proto: 'pppoe', pppUsername: 'isp-user' });
  check('PPPoE writes wan_ppp_username', nvram.wan_ppp_username === 'isp-user' && !('ppp_username' in nvram));
  nvram.wan_proto = 'dhcp';
})();

const chanspecs = ['1 (0x1001)', '9 (0x1009)', '5u (0xd905)', '9u (0xd909)', '1l (0xd903)', '36 (0xd024)', '36l (0xd826)', '40u (0xd926)', '36/80 (0xe02a)'].join('\n');
check('chanspecs 20 MHz', parseChanspecs(chanspecs, 20).join() === '1,9,36');
check('chanspecs 40 MHz upper', parseChanspecs(chanspecs, 40, 'upper').join() === '5,9,40');
check('chanspecs 40 MHz lower', parseChanspecs(chanspecs, 40, 'lower').join() === '1,36');
check('chanspecs 80 MHz', parseChanspecs(chanspecs, 80).join() === '36');

// ---------------------------------------------------------------- backup format
const script = '#!/bin/sh\nping -q -c 5 8.8.8.8 >/dev/null 2>&1;\nSTATUS=$?\necho "a\\nb"\nexit 0;';
const v2 = serializeNvramBackup({ sch_c5_cmd: script, wl0_ssid: 'Home', path_val: 'C:\\x' });
const back = parseNvramBackup(v2);
check('v2 backup round-trips multi-line values exactly', back.format === 'v2' && back.entries.sch_c5_cmd === script, JSON.stringify(back.entries.sch_c5_cmd));
check('v2 backup round-trips backslashes', back.entries.path_val === 'C:\\x');
check('v2 backup has no fake keys from script lines', !('STATUS' in back.entries));

// A plain `nvram show` listing, as in the R6400 dump: script lines look like keys
const legacyText = ['sch_c5_cmd=#!/bin/sh', 'ping -q -c 5 8.8.8.8 >/dev/null 2>&1;', 'STATUS=$?', 'wl0_ssid=Old'].join('\n');
const legacy = parseNvramBackup(legacyText);
check('legacy file detected', legacy.format === 'legacy');
const legacyPlan = planNvramRestore(legacy.entries, {
  existingKeys: new Set(['sch_c5_cmd', 'wl0_ssid']),
  multilineKeys: new Set(['sch_c5_cmd']),
  format: 'legacy',
});
check('legacy restore never truncates a multi-line script', legacyPlan.skippedMultiline.includes('sch_c5_cmd') && !('sch_c5_cmd' in legacyPlan.apply));
check('legacy restore skips fake keys from script lines', legacyPlan.skippedUnknown.includes('STATUS'));
check('legacy restore still applies normal keys', legacyPlan.apply.wl0_ssid === 'Old');

// ---------------------------------------------------------------- nvram show parser (Diagnostics → NVRAM)
const show = [
  'wl0_ssid=Home',
  'sch_c5_cmd=#!/bin/sh',
  'ping -q -c 5 8.8.8.8 >/dev/null 2>&1;',
  'STATUS=$?',
  '',
  'exit 0;',
  'NC_Verbosity=2',
  'w10_mode=ap',
  'wl0_wpa_psk=supersecret1',
  'et0macaddr=a0:63:91:f0:62:da',
  'wl0_channel=999',
  'pci/2/1/rpcal5gb0=0x95f6',
  '',
  'rrule1=',
  'size: 39412 bytes (91660 left)',
].join('\n');
const parsedShow = parseNvramShow(show);
check('show: size line parsed, not a key', parsedShow.usedBytes === 39412 && parsedShow.freeBytes === 91660 && !parsedShow.byKey.has('size'));
check('show: multi-line script reassembled', parsedShow.byKey.get('sch_c5_cmd')?.value === '#!/bin/sh\nping -q -c 5 8.8.8.8 >/dev/null 2>&1;\nSTATUS=$?\n\nexit 0;');
check('show: STATUS flagged as script line, not a key', !parsedShow.byKey.has('STATUS') && parsedShow.entries.some((e) => e.key === 'STATUS' && e.suspectOf === 'sch_c5_cmd'));
check('show: mixed-case real key after script kept', parsedShow.byKey.get('NC_Verbosity')?.value === '2');
check('show: trailing blank line makes multi-line value', parsedShow.byKey.get('pci/2/1/rpcal5gb0')?.multiline === true);
check('show: typo key flagged', parsedShow.byKey.get('w10_mode')?.typo === true);
check('show: protected key flagged', Boolean(parsedShow.byKey.get('et0macaddr')?.protectedReason));
check('show: invalid registry value flagged', Boolean(parsedShow.byKey.get('wl0_channel')?.invalid));
check('show: empty rule slot is not invalid', !parsedShow.byKey.get('rrule1')?.invalid);
check('show: total excludes script lines', parsedShow.counts.total === 9, String(parsedShow.counts.total));
check('show: console masking hides secrets', !maskNvramShow(show).includes('supersecret1') && maskNvramShow(show).includes('wl0_ssid=Home'));

// ---------------------------------------------------------------- long values & backup via short commands
{
  const longValue = Array.from({ length: 12 }, (_, i) => `AA:BB:CC:DD:EE:${String(i).padStart(2, '0')}<10.251.1.${100 + i}<Host'${i}<1`).join('>');
  nvram.dhcpd_static = 'old';
  await client.restoreNvram({ dhcpd_static: longValue, wl0_ssid: 'Restored' }, { format: 'v2' });
  check('restore: long value written intact in pieces', nvram.dhcpd_static === longValue, `${nvram.dhcpd_static.length} vs ${longValue.length}`);
  check('restore: short value written', nvram.wl0_ssid === 'Restored');

  nvram.sch_c5_cmd = '#!/bin/sh\nping -q -c 5 8.8.8.8 >/dev/null 2>&1;\nSTATUS=$?\nexit 0;';
  const exp = await client.exportNvram();
  check('export: multi-line value read exactly via nvram get', exp.entries.sch_c5_cmd === nvram.sch_c5_cmd);
  check('export: script line is not a key', !exp.keys.has('STATUS'));
  check('export: empty keys counted as existing', exp.keys.has('rrule2'));
  const backup = await client.backupNvram();
  check('backup: round-trips multi-line value', parseNvramBackup(backup.content).entries.sch_c5_cmd === nvram.sch_c5_cmd);
}

check(
  `every shell command sent stays <= ${MAX_SHELL_COMMAND} chars`,
  requests.filter((r) => r.path === '/shell.cgi').every((r) => (new URLSearchParams(r.body).get('command') ?? '').length <= MAX_SHELL_COMMAND),
  String(Math.max(...requests.filter((r) => r.path === '/shell.cgi').map((r) => (new URLSearchParams(r.body).get('command') ?? '').length)))
);

// ---------------------------------------------------------------- restore
const plan = planNvramRestore({
  wl0_ssid: 'Home2',
  et0macaddr: '00:11:22:33:44:55',
  '0:boardflags': '0x1',
  sdram_config: '0x1',
  vlan1ports: '1 2 3 4 8*',
  lan_ipaddr: '10.0.0.1',
  wl0_wpa_psk: 'short',
  ddns_enable: '0',
});
check('restore applies safe keys', 'wl0_ssid' in plan.apply && 'ddns_enable' in plan.apply);
check('restore skips protected keys', plan.skippedProtected.map((p) => p.key).sort().join() === ['0:boardflags', 'et0macaddr', 'sdram_config'].sort().join());
check('restore flags high-risk keys', plan.highRisk.map((h) => h.key).sort().join() === 'lan_ipaddr,vlan1ports');
check('restore rejects invalid registry values', plan.invalid.some((i) => i.key === 'wl0_wpa_psk'));

check("shellQuote escapes single quotes", shellQuote("a'b") === `'a'\\''b'`);

// --- Spectrum analyzer ------------------------------------------------------
const scanSample = `SSID: "Neighbor_5G"
Mode: Managed	RSSI: -61 dBm	SNR: 31 dB	noise: -92 dBm	Flags: RSSI on-channel 	Channel: 36/80
BSSID: 80:2a:a8:55:44:33	Capability: ESS Privacy
Supported Rates: [ 6(b) 9 12(b) 18 24(b) 36 48 54 ]
VHT Capable:
	Chanspec: 5GHz channel 42 80MHz (0xe02a)
	Primary channel: 36

SSID: ""
Mode: Managed	RSSI: -80 dBm	SNR: 10 dB	noise: -92 dBm	Channel: 6
BSSID: 24:6f:28:32:a1:01	Capability: ESS

SSID: "Upstairs"
Mode: Managed	RSSI: -55 dBm	SNR: 30 dB	noise: -90 dBm	Channel: 11u
BSSID: 60:38:e0:ab:cd:ef	Capability: ESS Privacy
HT Capable:
	Chanspec: 2.4GHz channel 9 40MHz (0xd809)
	Primary channel: 11
`;
const nets = parseScanResults(scanSample);
check('scan: one entry per BSSID', nets.length === 3, String(nets.length));
check('scan: 80 MHz width and primary channel', nets[0]?.channel === 36 && nets[0]?.widthMhz === 80 && nets[0]?.band === '5', JSON.stringify(nets[0]));
check('scan: hidden SSID kept', nets[1]?.ssid === '(hidden)' && nets[1]?.widthMhz === 20 && nets[1]?.rssi === -80);
check('scan: 2.4 GHz 40 MHz', nets[2]?.channel === 11 && nets[2]?.widthMhz === 40 && nets[2]?.band === '2.4', JSON.stringify(nets[2]));
check('scan: BSSID upper-cased', nets[0]?.bssid === '80:2A:A8:55:44:33');
check('span: 2.4 GHz 20 MHz', channelSpan(6, 20).join() === '2427,2447');
check('span: 2.4 GHz 40 MHz upper', channelSpan(9, 40, 'upper').join() === '2422,2462');
check('span: 5 GHz 80 MHz block', channelSpan(44, 80).join() === '5170,5250' && channelSpan(149, 80).join() === '5735,5815');
const busy24 = [
  { ssid: 'a', bssid: 'A', channel: 1, widthMhz: 20, rssi: -45, band: '2.4' as const },
  { ssid: 'b', bssid: 'B', channel: 6, widthMhz: 20, rssi: -50, band: '2.4' as const },
];
const s24 = scoreChannels(busy24, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], { widthMhz: 20, band: '2.4' });
const best24 = s24.filter((x) => x.best).map((x) => x.channel);
check('score: free 1/6/11 channel is best on 2.4 GHz', best24.join() === '11', best24.join());
check('score: occupied channel is not best', !s24.find((x) => x.channel === 1)!.best && s24.find((x) => x.channel === 6)!.networks === 1);
const s5 = scoreChannels(nets, [36, 40, 44, 48, 52, 149], { widthMhz: 80, band: '5' });
check('score: 5 GHz prefers free non-DFS block', s5.filter((x) => x.best).map((x) => x.channel).join() === '149');
let tr = mergeScan(new Map(), nets, '5');
check('merge: tracks band only', tr.size === 1);
tr = mergeScan(tr, [], '5');
check('merge: missing network fades', tr.get('80:2A:A8:55:44:33')?.age === 1 && tr.get('80:2A:A8:55:44:33')!.rssi === -64);
tr = mergeScan(mergeScan(tr, [], '5'), [], '5');
check('merge: dropped after max age', tr.size === 0);

const secSample = `SSID: "Home"
Mode: Managed	RSSI: -50 dBm	SNR: 40 dB	noise: -90 dBm	Flags: RSSI on-channel 	Channel: 1
BSSID: 11:22:33:44:55:66	Capability: ESS Privacy ShortSlot
Supported Rates: [ 1(b) 2(b) 5.5(b) 11(b) 6 9 12 18 24 36 48 54 ]
RSN (WPA2):
	multicast cipher: AES-CCMP
	unicast ciphers(1): AES-CCMP
	AKM Suites(2): WPA2-PSK SAE
HT Capable:
	Chanspec: 2.4GHz channel 1 20MHz (0x1001)
	Primary channel: 1

SSID: "Cafe"
Mode: Managed	RSSI: -70 dBm	noise: -92 dBm	Channel: 149
BSSID: 22:33:44:55:66:77	Capability: ESS
Supported Rates: [ 6(b) 9 12(b) 18 24(b) 36 48 54 ]
HT Capable:
VHT Capable:
	Chanspec: 5GHz channel 155 80MHz (0xe09b)
	Primary channel: 149

SSID: "OldCam"
Mode: Managed	RSSI: -80 dBm	noise: -92 dBm	Channel: 6
BSSID: 33:44:55:66:77:88	Capability: ESS Privacy
Supported Rates: [ 1(b) 2(b) 5.5(b) 11(b) ]
`;
const sec = parseScanResults(secSample);
check('scan: WPA2/WPA3 mixed security', sec[0]?.security === 'WPA2/WPA3-PSK', sec[0]?.security);
check('scan: protocols b/g/n', sec[0]?.protocols?.join('/') === 'b/g/n', sec[0]?.protocols?.join('/'));
check('scan: SNR read from scan', sec[0]?.snr === 40);
check('scan: open network, a/n/ac, SNR from RSSI-noise', sec[1]?.security === 'Open' && sec[1]?.protocols?.join('/') === 'a/n/ac' && sec[1]?.snr === 22, JSON.stringify(sec[1]));
check('scan: center channel 155 for 149/80', sec[1] ? centerChannel(sec[1]) === 155 : false);
check('scan: privacy without RSN is WEP, 802.11b only', sec[2]?.security === 'WEP' && sec[2]?.protocols?.join('/') === 'b', JSON.stringify(sec[2]));
const seen1 = updateSeen(new Map(), sec, '2.4', 1000);
const seen2 = updateSeen(seen1, [], '2.4', 1000 + 11 * 60_000);
check('seen list keeps networks then expires after 10 min', seen1.size === 2 && seen2.size === 0);

const blk = scoreChannels(
  [
    { ssid: 'mesh', bssid: 'A', channel: 36, widthMhz: 80, rssi: -63, band: '5' },
    { ssid: 'printer', bssid: 'C', channel: 44, widthMhz: 20, rssi: -77, band: '5' },
  ],
  [36, 40, 44, 48],
  { widthMhz: 80, band: '5' }
);
check('score: channels in one 80 MHz block score identically (same spectrum)', new Set(blk.map((x) => x.score.toFixed(6))).size === 1);

// ---------------------------------------------------------------- MAC decoder

const mac = decodeMac('A8:23:FE:41:9B:02');
check('mac: canonical form preserved', mac.normalized === 'A8:23:FE:41:9B:02', mac.normalized);
check('mac: six octets decoded', mac.octets.length === 6 && mac.octets[0].decimal === 168 && mac.octets[5].decimal === 2);
check('mac: OUI is the first three octets', mac.oui === 'A8:23:FE' && mac.nic === '41:9B:02');
check('mac: OUI octets flagged', mac.octets.filter((o) => o.inOui).length === 3);
check('mac: first octet bits', mac.octets[0].bits === '10101000' && mac.firstOctetFlags.bits === '10101000');
check('mac: unicast + globally administered', mac.administration === 'unicast' && mac.assignment === 'oui');
check('mac: 48-bit integer is exact', mac.integer === '184872543034114', mac.integer);
check('mac: vendor from the OUI table', lookupVendor(mac.oui)?.name === 'LG Electronics', JSON.stringify(lookupVendor(mac.oui)));
check('mac: alternate notations', mac.formats.hyphen === 'A8-23-FE-41-9B-02' && mac.formats.cisco === 'A823.FE41.9B02' && mac.formats.bare === 'A823FE419B02');
check('mac: decimal octets', mac.formats.decimal === '168.35.254.65.155.2', mac.formats.decimal);

const dashed = decodeMac('b8-27-eb-00-11-22');
check('mac: hyphen input normalises', dashed.normalized === 'B8:27:EB:00:11:22');
check('mac: vendor for hyphen input', lookupVendor(dashed.oui)?.name === 'Raspberry Pi Foundation');
const cisco = decodeMac('a823.fe419b02');
check('mac: dotted input normalises', cisco.normalized === 'A8:23:FE:41:9B:02');
const bare = decodeMac('68C63A1B2C3D');
check('mac: 12 bare hex digits accepted', bare.valid && bare.oui === '68:C6:3A');

const multicast = decodeMac('01:00:5E:00:00:FB');
check('mac: multicast flag detected', multicast.administration === 'multicast' && multicast.assignment === 'multicast');
check('mac: multicast label', assignmentLabel(multicast).startsWith('Multicast'), assignmentLabel(multicast));
const local = decodeMac('02:42:AC:11:00:02');
check('mac: locally administered bit detected', local.assignment === 'local' && local.firstOctetFlags.local);
check('mac: local label', assignmentLabel(local).includes('Locally administered'), assignmentLabel(local));
const broadcast = decodeMac('FF:FF:FF:FF:FF:FF');
check('mac: broadcast detected', broadcast.administration === 'broadcast' && assignmentLabel(broadcast).includes('Broadcast'));

const badMac = decodeMac('zz:12');
check('mac: invalid input rejected', !badMac.valid && badMac.problem !== null && badMac.normalized === '—');
check('mac: empty input rejected', !decodeMac('').valid);
check('mac: invalid never reports a vendor', lookupVendor('—') === null);

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
if (failures) process.exit(1);
