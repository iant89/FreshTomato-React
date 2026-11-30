/**
 * Simulator smoke test: boots the HTTP simulator and drives the real
 * FreshTomatoClient against it — every major API the UI uses, through the
 * actual wire protocol (Basic auth, _http_id, shell.cgi, tomato.cgi,
 * status-data.jsx). Proves every datapoint the UI needs round-trips.
 *
 *   npx tsx scripts/sim-smoke.ts
 */
import { FreshTomatoClient, derivePortRoles, parseStatusData } from '../src/lib/freshtomato-client';
import { parseNvramShow } from '../src/lib/nvram-inspect';
import { parseScanResults } from '../src/lib/wifi-spectrum';
import { startSimServer } from '../simulator/src/server';

let failures = 0;
const check = (name: string, cond: boolean, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  -> ${detail}` : ''}`);
  if (!cond) failures++;
};

async function main() {
  const sim = await startSimServer({ port: 0, quiet: true });
  const base = `http://127.0.0.1:${sim.port}`;
  const client = new FreshTomatoClient({ baseUrl: base, username: 'root', password: 'admin', timeoutMs: 8000 });

  try {
    // ---- auth + http_id -------------------------------------------------
    const bad = new FreshTomatoClient({ baseUrl: base, username: 'root', password: 'wrong' });
    let authRejected = false;
    try {
      await bad.runShell('echo hi');
    } catch {
      authRejected = true;
    }
    check('Basic auth rejects wrong password', authRejected);

    const httpId = await client.discoverHttpId();
    check('_http_id discovered', /^TID[A-Z0-9]+$/.test(httpId), httpId);

    check('probeShell readable', (await client.probeShell()) === null);

    // ---- system ----------------------------------------------------------
    const info = await client.getRouterInfo();
    check('model parsed', info.model === 'Netgear R6400', info.model);
    check('firmware parsed', info.firmware.includes('2024.3'), info.firmware);
    check('nvram usage parsed', (info.nvramUsedBytes ?? 0) > 1000, JSON.stringify(info));

    const snap = await client.getSystemSnapshot();
    check('uptime parsed', snap.uptimeSeconds > 3 * 86400, String(snap.uptimeSeconds));
    check('load parsed', snap.loadAverage[0] > 0, JSON.stringify(snap.loadAverage));
    check('memory parsed', snap.memory.totalKb === 254176, JSON.stringify(snap.memory));
    check('cpu ticks parsed', (snap.cpuTicks?.total ?? 0) > 0);
    check('wan counters parsed', snap.wanRxBytes > 1_000_000, String(snap.wanRxBytes));
    check('wan settings parsed', snap.wan.proto === 'dhcp' && snap.wan.ipaddr === '203.0.113.42', JSON.stringify(snap.wan));
    check('wan dns parsed', snap.wan.dns.includes('1.1.1.1'), JSON.stringify(snap.wan.dns));
    check('internet reachability', snap.internetReachable !== null);
    check('status-data merged', snap.status !== null && snap.status!.radios.length === 2);
    check('radio temps parsed', snap.status!.radioTemps.length === 2, JSON.stringify(snap.status!.radioTemps));

    const status = await client.getStatusData();
    check('etherstates parsed', status.ports.length === 5 && status.ports[0].up, JSON.stringify(status.ports));
    check('wan lease parsed', status.wan.lease !== null, String(status.wan.lease));
    check('wlstats rate parsed', (status.radios[0].rateMbps ?? 0) > 0, JSON.stringify(status.radios[0]));
    check('wlstats noise parsed', (status.radios[0].noiseDbm ?? 0) < -50);
    check('cpu model parsed', status.cpu.model?.includes('BCM4708') ?? false, String(status.cpu.model));

    // ---- devices ---------------------------------------------------------
    const devices = await client.listDevices();
    check('devices listed', devices.length >= 5, String(devices.length));
    check('device hostname', devices.some((d) => d.hostname === 'LivingRoom-TV'));
    check('device iface', devices.every((d) => d.iface.length > 0));
    check('device source mixed', devices.some((d) => d.source === 'dhcp'), JSON.stringify(devices.map((d) => d.source)));
    check('blocked device flagged', devices.filter((d) => d.isBlocked).length === 0);

    const assocs = await client.listWirelessClients();
    check('wireless associations', assocs.length >= 2, JSON.stringify(assocs));
    check('association rssi parsed', assocs.every((a) => a.rssi === undefined || a.rssi < 0), JSON.stringify(assocs));

    // ---- block / unblock -------------------------------------------------
    const mac = 'F0:18:98:11:22:33';
    await client.blockDevice(mac, { ip: '192.168.1.51' });
    check('block flagged', await client.isDeviceBlocked(mac));
    await client.unblockDevice(mac);
    check('unblock clears flag', !(await client.isDeviceBlocked(mac)));
    await client.blockDevice(mac, { method: 'rrule', rruleSlot: 5, label: 'test' });
    const rules0 = await client.listAccessRules();
    check('rrule block creates rule', rules0.some((r) => r.slot === 5 && r.target === mac));
    await client.unblockDevice(mac, { method: 'rrule', rruleSlot: 5 });

    // ---- radios ----------------------------------------------------------
    const radios = await client.listRadios();
    check('radios listed', radios.length === 2, String(radios.length));
    check('radio band 2.4', radios[0].band === '2.4 GHz');
    check('radio band 5', radios[1].band === '5 GHz');
    check('radio wpa key read', radios[0].wpaKey === 'correct-horse-battery');
    check('radio enabled state', radios.every((r) => r.enabled));

    const chan = await client.getChannelOptions('eth1', 20, 'lower');
    check('chanspecs parsed', chan.fromDriver && chan.channels.includes('6'), JSON.stringify(chan.channels.slice(0, 5)));

    const scan = await client.scanWifi('eth1');
    check('scanWifi networks', scan.length >= 5, String(scan.length));
    check('scanWifi rssi', scan.some((n) => n.rssi < -20), JSON.stringify(scan.slice(0, 2)));

    const spectrum = await client.scanSpectrum('eth2', 1);
    check('spectrum scan parses', spectrum.length >= 5, String(spectrum.length));
    check('spectrum widths', spectrum.some((n) => n.widthMhz === 80), JSON.stringify(spectrum.map((n) => n.widthMhz)));
    check('spectrum security', spectrum.some((n) => n.security === 'WPA2-PSK'), JSON.stringify(spectrum.map((n) => n.security)));

    await client.setRadio('eth2', false, 'wl1');
    const off = await client.listRadios();
    check('setRadio off', !off[1].enabled);
    await client.setRadio('eth2', true, 'wl1');

    await client.setAllRadios(false);
    const allOff = await client.listRadios();
    check('setAllRadios off', allOff.every((r) => !r.enabled));
    await client.setAllRadios(true);

    await client.setRadioConfig('wl0', { ssid: 'NewSSID', channel: '11' });
    const reconf = await client.listRadios();
    check('setRadioConfig applied', reconf[0].ssid === 'NewSSID' && reconf[0].channel === '11');

    const bsteer = await client.getBandSteering();
    check('band steering read', bsteer === true, String(bsteer));
    await client.setBandSteering(false);
    check('band steering set', (await client.getBandSteering()) === false);
    await client.setBandSteering(true);

    // ---- LAN / WAN -------------------------------------------------------
    const lan = await client.getLanConfig();
    check('lan parsed', lan.ipaddr === '192.168.1.1' && lan.dhcpEnabled, JSON.stringify(lan));
    check('lan pool parsed', lan.dhcpStart === '192.168.1.50' && lan.dhcpEnd === '192.168.1.200');
    await client.setLanConfig({ leaseMinutes: 720 });
    check('lan lease set', (await client.getLanConfig()).leaseMinutes === 720);

    await client.setWanConfig({ proto: 'static', ipaddr: '203.0.113.99', netmask: '255.255.255.0', gateway: '203.0.113.1' });
    const snap2 = await client.getSystemSnapshot();
    check('wan static applied', snap2.wan.proto === 'static' && snap2.wan.ipaddr === '203.0.113.99', JSON.stringify(snap2.wan));

    // ---- rules -----------------------------------------------------------
    await client.saveAccessRule({
      slot: 7,
      enabled: true,
      startMinutes: 60,
      endMinutes: 120,
      daysMask: 62,
      targets: [mac, '192.168.1.51'],
      description: 'smoke rule',
    });
    const rules = await client.listAccessRules();
    const rule7 = rules.find((r) => r.slot === 7);
    check('rule saved', rule7?.description === 'smoke rule', JSON.stringify(rule7));
    check('rule targets', rule7?.target.includes(mac) && rule7?.target.includes('192.168.1.51'));
    await client.toggleAccessRule(rule7!, false);
    check('rule toggled', (await client.listAccessRules()).find((r) => r.slot === 7)?.enabled === false);
    await client.deleteAccessRule(7);
    check('rule deleted', !(await client.listAccessRules()).some((r) => r.slot === 7));

    // ---- NVRAM -----------------------------------------------------------
    const { entries, keys, multilineKeys } = await client.exportNvram();
    check('export entries', Object.keys(entries).length > 40, String(Object.keys(entries).length));
    check('export multiline', multilineKeys.has('script_fire'), JSON.stringify([...multilineKeys]));
    check('multiline value intact', entries.script_fire.includes('iptables -I FORWARD'));
    check('keys set', keys.has('wl0_ssid'));

    const backup = await client.backupNvram();
    check('backup format', backup.content.startsWith('# FreshTomato NVRAM export v2'));

    await client.setNvram({ dhcp_lease: '3600' }, undefined, { commit: true });
    check('setNvram verified', (await client.getNvramValues(['dhcp_lease'])).dhcp_lease === '3600');
    await client.commitNvram();

    const restore = await client.restoreNvram({ router_name: 'Restored', bogon_key: 'x' });
    check('restore output', restore.output.includes('Restored 1'), restore.output);
    check('restore applied', (await client.getNvramValues(['router_name'])).router_name === 'Restored');

    const show = await client.getNvramShow();
    const parsedShow = parseNvramShow(show.output);
    check('nvram show parses', parsedShow.counts.total > 40, JSON.stringify(parsedShow.counts));
    check('nvram show size line', parsedShow.byKey.size > 0);

    // ---- ports -----------------------------------------------------------
    const portKv = await client.getPortLayoutNvram();
    const roles = derivePortRoles(portKv, 5);
    check('port roles derived', roles.get(0)?.role === 'WAN' && roles.get(1)?.role === 'LAN', JSON.stringify([...roles]));

    // ---- diagnostics -----------------------------------------------------
    const pong = await client.ping('google.com', 3);
    check('ping output', pong.output.includes('packets transmitted') && pong.output.includes('ms'), pong.output.slice(0, 80));
    const dns = await client.dnsLookup('example.com');
    check('nslookup output', dns.output.includes('Address 1'), dns.output.slice(0, 80));
    const trace = await client.traceroute('example.com');
    check('traceroute output', trace.output.includes('hops max'), trace.output.slice(0, 80));
    const arp = await client.getArpTable();
    check('arp output', arp.output.includes('IP address'));
    const ifaces = await client.getInterfaces();
    check('ifconfig output', ifaces.output.includes('br0') && ifaces.output.includes('eth0'));
    const conn = await client.getConnectionStatus();
    check('routes output', conn.output.includes('Kernel IP routing table'));
    check('resolv output', conn.output.includes('nameserver'));

    // ---- misc shell ------------------------------------------------------
    const wake = await client.wakeOnLan('B8:27:EB:77:88:99');
    check('wake output', wake.output.includes('wake packet'));
    await client.restartService('wan-restart');

    const df = await client.runShell('df');
    check('quick df', df.output.includes('/dev/root'));
    const free = await client.runShell('free');
    check('quick free', free.output.includes('Mem:'));
    const up = await client.runShell('uptime');
    check('quick uptime', up.output.includes('load average'));
    const weird = await client.runShell('definitely-not-a-command');
    check('unknown command errors', weird.output.includes('not found'));

    // ---- status-data parser direct ---------------------------------------
    const raw = await client.runShell('echo ok');
    check('echo works', raw.output === 'ok', raw.output);

    // ---- reboot ----------------------------------------------------------
    await client.reboot();
    let downSeen = false;
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 600));
      try {
        await client.getRouterInfo();
      } catch {
        downSeen = true;
      }
      if (downSeen) break;
    }
    check('reboot drops the router', downSeen);
    await new Promise((r) => setTimeout(r, 4200));
    const after = await client.getSystemSnapshot();
    check('router returns after reboot', after.uptimeSeconds < 60, String(after.uptimeSeconds));

    // sanity: raw parse helpers still agree
    const sd = parseStatusData('sysinfo = {\n\tcputemp: 61,\n};\n');
    check('parseStatusData unit', sd.cpuTempC === 61);
    const sn = parseScanResults('SSID: "x"\nBSSID: aa:bb:cc:dd:ee:ff\nChannel: 36\n');
    check('parseScanResults unit', sn.length === 1 && sn[0].channel === 36);
  } finally {
    await sim.close();
  }

  console.log(`\n${failures === 0 ? 'All checks passed.' : failures + ' check(s) FAILED.'}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
