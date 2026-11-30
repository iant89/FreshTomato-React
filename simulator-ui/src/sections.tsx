import type { ReactNode } from 'react';
import type { LiveValues, SimClient, SimConfig, SimNeighbor, SimRadio, SimRule } from '../../simulator/shared/types';
import {
  Card,
  ChanceField,
  NumberField,
  Row,
  SelectField,
  SpecField,
  TextField,
  Toggle,
} from './fields';

export interface SectionProps {
  config: SimConfig;
  update: (fn: (draft: SimConfig) => void) => void;
  live: LiveValues | null;
}

function Item({ title, summary, children, onRemove }: { title: string; summary?: string; children: ReactNode; onRemove?: () => void }) {
  return (
    <details className="spec">
      <summary style={{ cursor: 'pointer', display: 'flex', gap: 10, alignItems: 'center' }}>
        <strong>{title}</strong>
        {summary && <span className="hint">{summary}</span>}
        {onRemove && (
          <button
            className="danger"
            style={{ marginLeft: 'auto', padding: '3px 10px' }}
            onClick={(e) => {
              e.preventDefault();
              onRemove();
            }}
          >
            Remove
          </button>
        )}
      </summary>
      <div style={{ marginTop: 10 }}>{children}</div>
    </details>
  );
}

// ------------------------------------------------------------------- live

export function LiveSection({ live }: { live: LiveValues | null }) {
  if (!live) return <Card title="Live values">Waiting for the simulator…</Card>;
  const tile = (k: string, v: string, s?: string) => (
    <div className="live-tile" key={k}>
      <div className="k">{k}</div>
      <div className="v">{v}</div>
      {s && <div className="s">{s}</div>}
    </div>
  );
  const upH = Math.floor(live.uptimeSec / 3600);
  const upM = Math.floor((live.uptimeSec % 3600) / 60);
  return (
    <Card title="Live values" desc="Exactly what the router reports right now — the same numbers the FreshTomato UI sees.">
      <div className="live-grid">
        {tile('CPU', `${live.cpuPercent.toFixed(1)} %`)}
        {tile('Memory', `${live.memUsedPercent.toFixed(1)} %`)}
        {tile('Temperature', `${live.tempC.toFixed(1)} °C`)}
        {tile('Load', live.load.map((l) => l.toFixed(2)).join(' · '))}
        {tile('Uptime', `${upH}h ${upM}m`)}
        {tile('WAN', live.wan.up ? 'Up' : 'Down', `rx ${live.wan.rxKbps.toFixed(0)} / tx ${live.wan.txKbps.toFixed(0)} kbps`)}
        {tile('WAN lease', `${Math.floor(live.wan.leaseRemainingSec / 3600)}h ${Math.floor((live.wan.leaseRemainingSec % 3600) / 60)}m`)}
        {tile('WAN uptime', `${Math.floor(live.wan.uptimeSec / 60)} min`)}
        {live.radios.map((r) =>
          tile(
            r.nvramPrefix,
            `${r.rateMbps.toFixed(0)} Mbps`,
            `noise ${r.noiseDbm.toFixed(0)} dBm · util ${(r.utilization * 100).toFixed(0)}% · ${r.tempC.toFixed(0)} °C`
          )
        )}
      </div>
      <h3 style={{ margin: '18px 0 8px', fontSize: 13 }}>Clients</h3>
      <table>
        <thead>
          <tr>
            <th>ID</th>
            <th>Status</th>
            <th>RSSI</th>
            <th>rx kbps</th>
            <th>tx kbps</th>
          </tr>
        </thead>
        <tbody>
          {live.clients.map((c) => (
            <tr key={c.id}>
              <td className="mono">{c.id}</td>
              <td>
                <span className={`pill ${c.online ? 'ok' : 'bad'}`}>{c.online ? 'online' : 'offline'}</span>
              </td>
              <td>{c.online ? `${c.rssi.toFixed(0)} dBm` : '—'}</td>
              <td>{c.rxKbps.toFixed(0)}</td>
              <td>{c.txKbps.toFixed(0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

// ----------------------------------------------------------------- system

export function SystemSection({ config, update, live }: SectionProps) {
  const s = config.system;
  return (
    <>
      <Card title="Router identity" desc="What the UI shows on the Dashboard and System pages.">
        <Row label="Model">
          <TextField label="Model" value={s.model} onChange={(v) => update((d) => void (d.system.model = v))} />
          <TextField label="Router name" value={s.routerName} onChange={(v) => update((d) => void (d.system.routerName = v))} />
        </Row>
        <Row label="Firmware">
          <TextField label="Version" value={s.firmware} onChange={(v) => update((d) => void (d.system.firmware = v))} mono />
          <TextField label="Date" value={s.firmwareDate} onChange={(v) => update((d) => void (d.system.firmwareDate = v))} mono />
        </Row>
        <Row label="Hardware">
          <TextField label="LAN MAC" value={s.lanMac} onChange={(v) => update((d) => void (d.system.lanMac = v))} mono />
          <TextField label="CFE version" value={s.cfeVersion} onChange={(v) => update((d) => void (d.system.cfeVersion = v))} mono />
          <TextField label="CPU" value={s.cpuModel} onChange={(v) => update((d) => void (d.system.cpuModel = v))} />
          <TextField label="CPU clock" value={s.cpuClock} onChange={(v) => update((d) => void (d.system.cpuClock = v))} mono />
        </Row>
        <Row label="Memory & NVRAM">
          <NumberField label="RAM total (KB)" value={s.memTotalKb} onChange={(v) => update((d) => void (d.system.memTotalKb = v))} />
          <NumberField label="NVRAM size (bytes)" value={s.nvramSizeBytes} onChange={(v) => update((d) => void (d.system.nvramSizeBytes = v))} />
          <NumberField
            label="Initial uptime (s)"
            value={s.initialUptimeSec}
            onChange={(v) => update((d) => void (d.system.initialUptimeSec = v))}
          />
          <NumberField label="Load base" value={s.loadBase} onChange={(v) => update((d) => void (d.system.loadBase = v))} step={0.01} />
        </Row>
      </Card>

      <Card title="System metrics" desc="Fluctuating readings — the sparkline previews the next values the router will report.">
        <SpecField label="CPU usage" unit="%" config={config} spec={s.cpuPercent} onChange={(v) => update((d) => void (d.system.cpuPercent = v))} />
        <SpecField label="Memory used" unit="%" config={config} spec={s.memUsedPercent} onChange={(v) => update((d) => void (d.system.memUsedPercent = v))} />
        <SpecField label="CPU temperature" unit="°C" config={config} spec={s.tempC} onChange={(v) => update((d) => void (d.system.tempC = v))} />
        {live && (
          <p className="hint">
            Now: CPU {live.cpuPercent.toFixed(1)}% · mem {live.memUsedPercent.toFixed(1)}% · temp {live.tempC.toFixed(1)} °C
          </p>
        )}
      </Card>

      <Card title="Global fluctuation" desc="Master seed and speed apply to every metric.">
        <Row label="Noise seed">
          <NumberField label="Seed" value={config.fluctuation.seed} onChange={(v) => update((d) => void (d.fluctuation.seed = v))} />
        </Row>
        <Row label="Speed multiplier" hint="2 = everything wanders twice as fast">
          <NumberField label="×" value={config.fluctuation.speed} onChange={(v) => update((d) => void (d.fluctuation.speed = v || 1))} step={0.1} min={0.1} />
        </Row>
      </Card>
    </>
  );
}

// -------------------------------------------------------------------- WAN

export function WanSection({ config, update, live }: SectionProps) {
  const w = config.wan;
  return (
    <>
      <Card title="Internet (WAN)" desc="Connection type, addressing and DNS — as the Internet page reads them.">
        <Row label="Protocol">
          <SelectField
            label="Type"
            value={w.proto}
            onChange={(v) => update((d) => void (d.wan.proto = v))}
            options={['dhcp', 'static', 'pppoe', 'pptp', 'l2tp', 'lte', 'disabled'].map((v) => ({ value: v, label: v }))}
          />
          <TextField label="WAN IP" value={w.ipaddr} onChange={(v) => update((d) => void (d.wan.ipaddr = v))} mono />
          <TextField label="Netmask" value={w.netmask} onChange={(v) => update((d) => void (d.wan.netmask = v))} mono />
          <TextField label="Gateway" value={w.gateway} onChange={(v) => update((d) => void (d.wan.gateway = v))} mono />
        </Row>
        <Row label="DNS servers" hint="space separated">
          <TextField label="DNS" value={w.dns.join(' ')} onChange={(v) => update((d) => void (d.wan.dns = v.split(/\s+/).filter(Boolean)))} mono />
          <Toggle label="wan_dns_auto" checked={w.dnsAuto} onChange={(v) => update((d) => void (d.wan.dnsAuto = v))} />
        </Row>
        <Row label="PPPoE credentials">
          <TextField label="Username" value={w.pppUsername} onChange={(v) => update((d) => void (d.wan.pppUsername = v))} />
          <TextField label="Password" value={w.pppPassword} onChange={(v) => update((d) => void (d.wan.pppPassword = v))} />
        </Row>
        <Row label="Interfaces">
          <TextField label="WAN ifname" value={w.ifname} onChange={(v) => update((d) => void (d.wan.ifname = v))} mono />
          <TextField label="STA ifname" value={w.staIfname} onChange={(v) => update((d) => void (d.wan.staIfname = v))} mono />
          <NumberField label="Lease (s)" value={w.leaseSec} onChange={(v) => update((d) => void (d.wan.leaseSec = v))} />
        </Row>
      </Card>

      <Card title="WAN fluctuation" desc="Link stability and throughput. Availability 0.995 = rare short outages.">
        <ChanceField label="WAN link" spec={w.up} onChange={(v) => update((d) => void (d.wan.up = v))} />
        <SpecField label="Download" unit="kbps" config={config} spec={w.rxKbps} onChange={(v) => update((d) => void (d.wan.rxKbps = v))} />
        <SpecField label="Upload" unit="kbps" config={config} spec={w.txKbps} onChange={(v) => update((d) => void (d.wan.txKbps = v))} />
        {live && (
          <p className="hint">
            Now: {live.wan.up ? 'up' : 'down'} · rx {live.wan.rxKbps.toFixed(0)} / tx {live.wan.txKbps.toFixed(0)} kbps
          </p>
        )}
      </Card>
    </>
  );
}

// -------------------------------------------------------------------- LAN

export function LanSection({ config, update }: SectionProps) {
  const l = config.lan;
  return (
    <Card title="LAN & DHCP" desc="Router address, DHCP pool and lease time.">
      <Row label="Router address">
        <TextField label="IP" value={l.ipaddr} onChange={(v) => update((d) => void (d.lan.ipaddr = v))} mono />
        <TextField label="Netmask" value={l.netmask} onChange={(v) => update((d) => void (d.lan.netmask = v))} mono />
      </Row>
      <Row label="DHCP server">
        <Toggle label="Enabled" checked={l.dhcpEnabled} onChange={(v) => update((d) => void (d.lan.dhcpEnabled = v))} />
        <TextField label="Pool start" value={l.dhcpStart} onChange={(v) => update((d) => void (d.lan.dhcpStart = v))} mono />
        <TextField label="Pool end" value={l.dhcpEnd} onChange={(v) => update((d) => void (d.lan.dhcpEnd = v))} mono />
        <NumberField label="Lease (min)" value={l.leaseMinutes} onChange={(v) => update((d) => void (d.lan.leaseMinutes = v))} />
      </Row>
    </Card>
  );
}

// ------------------------------------------------------------------ radios

export function RadiosSection({ config, update, live }: SectionProps) {
  const patch = (prefix: string, fn: (r: SimRadio) => void) =>
    update((d) => {
      const r = d.radios.find((x) => x.nvramPrefix === prefix);
      if (r) fn(r);
    });
  return (
    <>
      <Card
        title="Wi-Fi radios"
        desc="Physical and virtual radios. These become wlX_… NVRAM keys and wlstats entries."
      >
        {config.radios.map((r) => {
          const lv = live?.radios.find((x) => x.nvramPrefix === r.nvramPrefix);
          return (
            <Item
              key={r.nvramPrefix}
              title={`${r.nvramPrefix} · ${r.band} GHz · "${r.ssid}"`}
              summary={`${r.mode} · ch ${r.channel} · ${r.securityMode}${lv ? ` · ${lv.rateMbps.toFixed(0)} Mbps` : ''}`}
              onRemove={undefined}
            >
              <Row label="Identity">
                <TextField label="Prefix" value={r.nvramPrefix} onChange={(v) => patch(r.nvramPrefix, (x) => void (x.nvramPrefix = v))} mono />
                <TextField label="ifname" value={r.ifname} onChange={(v) => patch(r.nvramPrefix, (x) => void (x.ifname = v))} mono />
                <SelectField
                  label="Band"
                  value={r.band}
                  options={[
                    { value: '2.4', label: '2.4 GHz' },
                    { value: '5', label: '5 GHz' },
                  ]}
                  onChange={(v) => patch(r.nvramPrefix, (x) => void (x.band = v))}
                />
                <Toggle label="Virtual (guest)" checked={r.isVirtual} onChange={(v) => patch(r.nvramPrefix, (x) => void (x.isVirtual = v))} />
                <Toggle label="Enabled" checked={r.enabled} onChange={(v) => patch(r.nvramPrefix, (x) => void (x.enabled = v))} />
              </Row>
              <Row label="Settings">
                <TextField label="SSID" value={r.ssid} onChange={(v) => patch(r.nvramPrefix, (x) => void (x.ssid = v))} />
                <SelectField
                  label="Mode"
                  value={r.mode}
                  options={['ap', 'sta', 'wet', 'psta', 'wds'].map((v) => ({ value: v, label: v }))}
                  onChange={(v) => patch(r.nvramPrefix, (x) => void (x.mode = v))}
                />
                <TextField label="Channel" value={r.channel} onChange={(v) => patch(r.nvramPrefix, (x) => void (x.channel = v))} mono />
                <SelectField
                  label="Security"
                  value={r.securityMode}
                  options={['disabled', 'wpa2_personal', 'wpa_personal', 'wpaX_personal'].map((v) => ({ value: v, label: v }))}
                  onChange={(v) => patch(r.nvramPrefix, (x) => void (x.securityMode = v))}
                />
                <TextField label="WPA key" value={r.wpaPsk} onChange={(v) => patch(r.nvramPrefix, (x) => void (x.wpaPsk = v))} mono />
              </Row>
              <Row label="Width">
                <SelectField
                  label="nbw_cap"
                  value={r.nbwCap}
                  options={[
                    { value: '0', label: '20 MHz' },
                    { value: '1', label: '40 MHz' },
                    { value: '3', label: '80 MHz' },
                  ]}
                  onChange={(v) => patch(r.nvramPrefix, (x) => void (x.nbwCap = v))}
                />
                <SelectField
                  label="Sideband"
                  value={r.nctrlsb}
                  options={[
                    { value: 'lower', label: 'lower' },
                    { value: 'upper', label: 'upper' },
                  ]}
                  onChange={(v) => patch(r.nvramPrefix, (x) => void (x.nctrlsb = v))}
                />
              </Row>
              <SpecField label="PHY rate" unit="Mbps" config={config} spec={r.rateMbps} onChange={(v) => patch(r.nvramPrefix, (x) => void (x.rateMbps = v))} />
              <SpecField label="Noise" unit="dBm" config={config} spec={r.noiseDbm} onChange={(v) => patch(r.nvramPrefix, (x) => void (x.noiseDbm = v))} />
              <SpecField label="Utilisation" unit="0–1" config={config} spec={r.utilization} onChange={(v) => patch(r.nvramPrefix, (x) => void (x.utilization = v))} />
              <SpecField label="Radio temperature" unit="°C" config={config} spec={r.tempC} onChange={(v) => patch(r.nvramPrefix, (x) => void (x.tempC = v))} />
            </Item>
          );
        })}
      </Card>

      <Card title="Band steering" desc={'Set to "absent" to model builds without wl_bsteering (R6400 SDK6).'}>
        <Row label="wl_bsteering">
          <SelectField
            label="State"
            value={config.bandSteering === null ? 'absent' : config.bandSteering ? 'on' : 'off'}
            options={[
              { value: 'on', label: 'Enabled' },
              { value: 'off', label: 'Disabled' },
              { value: 'absent', label: 'Key absent (no band steering)' },
            ]}
            onChange={(v) => update((d) => void (d.bandSteering = v === 'absent' ? null : v === 'on'))}
          />
        </Row>
      </Card>
    </>
  );
}

// -------------------------------------------------------------- neighbours

export function NeighborsSection({ config, update }: SectionProps) {
  const patch = (bssid: string, fn: (n: SimNeighbor) => void) =>
    update((d) => {
      const n = d.neighbors.find((x) => x.bssid === bssid);
      if (n) fn(n);
    });
  return (
    <Card
      title="Neighbourhood scan"
      desc="Nearby networks returned by wl scanresults — feeds the Wi-Fi scanner and the Spectrum Analyzer."
    >
      {config.neighbors.map((n) => (
        <Item
          key={n.bssid}
          title={n.ssid || '(hidden)'}
          summary={`${n.bssid} · ch ${n.channel} · ${n.widthMhz} MHz · ${n.security}`}
          onRemove={() => update((d) => void (d.neighbors = d.neighbors.filter((x) => x.bssid !== n.bssid)))}
        >
          <Row label="Network">
            <TextField label="SSID (empty = hidden)" value={n.ssid} onChange={(v) => patch(n.bssid, (x) => void (x.ssid = v))} />
            <TextField label="BSSID" value={n.bssid} onChange={(v) => patch(n.bssid, (x) => void (x.bssid = v))} mono />
            <NumberField label="Channel" value={n.channel} onChange={(v) => patch(n.bssid, (x) => void (x.channel = v))} />
            <SelectField
              label="Width"
              value={String(n.widthMhz)}
              options={['20', '40', '80'].map((v) => ({ value: v, label: `${v} MHz` }))}
              onChange={(v) => patch(n.bssid, (x) => void (x.widthMhz = Number(v)))}
            />
            <SelectField
              label="Security"
              value={n.security}
              options={['Open', 'WEP', 'WPA-PSK', 'WPA2-PSK', 'WPA2/WPA3-SAE', 'WPA3-SAE'].map((v) => ({ value: v, label: v }))}
              onChange={(v) => patch(n.bssid, (x) => void (x.security = v))}
            />
          </Row>
          <SpecField label="Signal" unit="dBm" config={config} spec={n.rssi} onChange={(v) => patch(n.bssid, (x) => void (x.rssi = v))} />
        </Item>
      ))}
      <button
        onClick={() =>
          update((d) =>
            void d.neighbors.push({
              ssid: 'NewNetwork',
              bssid: `AA:BB:CC:${String(d.neighbors.length).padStart(2, '0')}:00:01`,
              channel: d.neighbors.some((n) => n.channel <= 14) ? 11 : 153,
              widthMhz: 20,
              security: 'WPA2-PSK',
              protocols: ['g', 'n'],
              rssi: { base: -65, min: -85, max: -45, mode: 'walk', amplitude: 5, periodSec: 90, jitter: 1, seed: 900 + d.neighbors.length },
            })
          )
        }
      >
        + Add network
      </button>
    </Card>
  );
}

// ----------------------------------------------------------------- clients

export function ClientsSection({ config, update, live }: SectionProps) {
  const patch = (id: string, fn: (c: SimClient) => void) =>
    update((d) => {
      const c = d.clients.find((x) => x.id === id);
      if (c) fn(c);
    });
  return (
    <Card
      title="LAN clients"
      desc="Devices in the ARP/lease tables, assoclist and iptables — every chip on the Clients page."
    >
      {config.clients.map((c) => {
        const lv = live?.clients.find((x) => x.id === c.id);
        return (
          <Item
            key={c.id}
            title={c.name}
            summary={`${c.mac} · ${c.ip} · ${c.wireless ? `wireless ${c.radioPrefix ?? ''}` : 'wired'}${lv ? ` · ${lv.online ? 'online' : 'offline'}` : ''}`}
            onRemove={() => update((d) => void (d.clients = d.clients.filter((x) => x.id !== c.id)))}
          >
            <Row label="Identity">
              <TextField label="Name" value={c.name} onChange={(v) => patch(c.id, (x) => void (x.name = v))} />
              <TextField label="MAC" value={c.mac} onChange={(v) => patch(c.id, (x) => void (x.mac = v))} mono />
              <TextField label="IP" value={c.ip} onChange={(v) => patch(c.id, (x) => void (x.ip = v))} mono />
              <SelectField
                label="Type"
                value={c.type}
                options={(['phone', 'laptop', 'desktop', 'tv', 'tablet', 'console', 'iot', 'printer'] as const).map((v) => ({ value: v, label: v }))}
                onChange={(v) => patch(c.id, (x) => void (x.type = v))}
              />
            </Row>
            <Row label="Connection">
              <Toggle label="Wireless" checked={c.wireless} onChange={(v) => patch(c.id, (x) => void (x.wireless = v))} />
              <SelectField
                label="Radio"
                value={c.radioPrefix ?? ''}
                options={[
                  { value: '', label: '(auto)' },
                  ...config.radios.map((r) => ({ value: r.nvramPrefix, label: r.nvramPrefix })),
                ]}
                onChange={(v) => patch(c.id, (x) => void (x.radioPrefix = v || undefined))}
              />
              <Toggle label="DHCP reservation" checked={c.reserved} onChange={(v) => patch(c.id, (x) => void (x.reserved = v))} />
              <Toggle label="Starts blocked" checked={c.blocked} onChange={(v) => patch(c.id, (x) => void (x.blocked = v))} />
            </Row>
            <ChanceField label="Online" spec={c.online} onChange={(v) => patch(c.id, (x) => void (x.online = v))} />
            <SpecField label="Signal" unit="dBm" config={config} spec={c.rssi} onChange={(v) => patch(c.id, (x) => void (x.rssi = v))} />
            <SpecField label="Download" unit="kbps" config={config} spec={c.rxKbps} onChange={(v) => patch(c.id, (x) => void (x.rxKbps = v))} />
            <SpecField label="Upload" unit="kbps" config={config} spec={c.txKbps} onChange={(v) => patch(c.id, (x) => void (x.txKbps = v))} />
          </Item>
        );
      })}
      <button
        onClick={() =>
          update((d) => {
            const n = d.clients.length + 1;
            d.clients.push({
              id: `c${n}`,
              name: `Device-${n}`,
              mac: `AA:BB:CC:DD:${String(n).padStart(2, '0')}:10`,
              ip: `192.168.1.${60 + n}`,
              type: 'phone',
              iface: 'br0',
              wireless: true,
              radioPrefix: d.radios[0]?.nvramPrefix,
              reserved: false,
              blocked: false,
              online: { availability: 0.9, slotSec: 240, seed: 1000 + n },
              rssi: { base: -55, min: -80, max: -35, mode: 'walk', amplitude: 6, periodSec: 120, jitter: 2, seed: 1100 + n },
              rxKbps: { base: 300, min: 2, max: 3000, mode: 'walk', amplitude: 300, periodSec: 45, jitter: 40, seed: 1200 + n },
              txKbps: { base: 100, min: 1, max: 1200, mode: 'walk', amplitude: 120, periodSec: 50, jitter: 20, seed: 1300 + n },
            });
          })
        }
      >
        + Add client
      </button>
    </Card>
  );
}

// ------------------------------------------------------------------- rules

export function RulesSection({ config, update }: SectionProps) {
  const patch = (slot: number, fn: (r: SimRule) => void) =>
    update((d) => {
      const r = d.rules.find((x) => x.slot === slot);
      if (r) fn(r);
    });
  return (
    <Card title="Access restrictions" desc="rruleN NVRAM entries — the Access Control page reads these.">
      {config.rules.map((r) => (
        <Item
          key={r.slot}
          title={`rrule${r.slot} · ${r.description || '(no name)'}`}
          summary={`${r.enabled ? 'on' : 'off'} · ${r.daysMask === 127 ? 'every day' : `mask ${r.daysMask}`} · ${r.targets.join(', ')}`}
          onRemove={() => update((d) => void (d.rules = d.rules.filter((x) => x.slot !== r.slot)))}
        >
          <Row label="Rule">
            <NumberField label="Slot" value={r.slot} onChange={(v) => patch(r.slot, (x) => void (x.slot = v))} min={0} max={99} />
            <TextField label="Description" value={r.description} onChange={(v) => patch(r.slot, (x) => void (x.description = v))} />
            <Toggle label="Enabled" checked={r.enabled} onChange={(v) => patch(r.slot, (x) => void (x.enabled = v))} />
          </Row>
          <Row label="Schedule">
            <NumberField label="Start (min)" value={r.startMinutes} onChange={(v) => patch(r.slot, (x) => void (x.startMinutes = v))} />
            <NumberField label="End (min)" value={r.endMinutes} onChange={(v) => patch(r.slot, (x) => void (x.endMinutes = v))} />
            <NumberField label="Days mask" value={r.daysMask} onChange={(v) => patch(r.slot, (x) => void (x.daysMask = v))} min={0} max={127} />
          </Row>
          <Row label="Targets" hint="MACs / IPs, > separated">
            <TextField
              label="Targets"
              value={r.targets.join('>')}
              onChange={(v) => patch(r.slot, (x) => void (x.targets = v.split('>').filter(Boolean)))}
              mono
            />
          </Row>
        </Item>
      ))}
      <button
        onClick={() =>
          update((d) =>
            void d.rules.push({
              slot: Math.max(0, ...d.rules.map((r) => r.slot)) + 1,
              enabled: true,
              startMinutes: -1,
              endMinutes: -1,
              daysMask: 127,
              targets: [],
              description: `Rule ${d.rules.length + 1}`,
              http: '',
              proto: '',
              exts: '0',
            })
          )
        }
      >
        + Add rule
      </button>
    </Card>
  );
}

// ------------------------------------------------------------------ quirks

export function QuirksSection({ config, update }: SectionProps) {
  const q = config.quirks;
  return (
    <>
      <Card title="Hardware quirks" desc="Emulate real firmware behaviour, including the R6400's rough edges.">
        <Row label="Shell command limit" hint="0 = unlimited; R6400 returns empty above 280 chars">
          <NumberField label="max chars" value={q.maxShellLength} onChange={(v) => update((d) => void (d.quirks.maxShellLength = v))} />
        </Row>
        <Row label="HTTP behaviour">
          <Toggle label="Require _http_id" checked={q.requireHttpId} onChange={(v) => update((d) => void (d.quirks.requireHttpId = v))} />
          <NumberField label="Latency (ms)" value={q.latencyMs} onChange={(v) => update((d) => void (d.quirks.latencyMs = v))} min={0} />
        </Row>
        <Row label="Sensors">
          <Toggle label="No CPU temperature (R6400)" checked={q.noCpuTemp} onChange={(v) => update((d) => void (d.quirks.noCpuTemp = v))} />
          <Toggle label="No band steering key" checked={q.noBandSteering} onChange={(v) => update((d) => void (d.quirks.noBandSteering = v))} />
        </Row>
        <Row label="wl rssi output" hint="'wordy' reproduces Broadcom's real format (the UI's parser drops it)">
          <SelectField
            label="Style"
            value={q.wlRssiStyle}
            options={[
              { value: 'plain', label: 'plain ("-45 dBm")' },
              { value: 'wordy', label: 'real ("rssi is -45 dBm")' },
            ]}
            onChange={(v) => update((d) => void (d.quirks.wlRssiStyle = v))}
          />
        </Row>
        <Row label="Scan pause scale" hint="real firmware pauses 2–3 s per wl scan">
          <NumberField label="×" value={q.scanDelayScale} onChange={(v) => update((d) => void (d.quirks.scanDelayScale = v))} step={0.05} min={0} />
        </Row>
      </Card>

      <Card title="Switch ports" desc="etherstates values shown on the Network page's Ports card.">
        {config.ports.map((p) => (
          <Row key={p.port} label={`Port ${p.port} (${p.role})`}>
            <SelectField
              label="State"
              value={p.state}
              options={['1000FD', '100FD', '100HD', 'DOWN'].map((v) => ({ value: v, label: v }))}
              onChange={(v) =>
                update((d) => {
                  const dp = d.ports.find((x) => x.port === p.port);
                  if (dp) dp.state = v;
                })
              }
            />
            <TextField
              label="Role"
              value={p.role}
              onChange={(v) =>
                update((d) => {
                  const dp = d.ports.find((x) => x.port === p.port);
                  if (dp) dp.role = v;
                })
              }
            />
          </Row>
        ))}
      </Card>
    </>
  );
}
