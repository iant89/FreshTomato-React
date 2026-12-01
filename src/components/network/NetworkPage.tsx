import { useEffect, useMemo, useState } from 'react';
import { Info, Network, Server, Shield } from 'lucide-react';
import { isValidIpv4 } from '../../lib/freshtomato-client';
import { useUi } from '../../app/ui';
import { useLan } from '../../hooks/useLan';
import { useRouterState } from '../../hooks/useRouter';
import { formatLease } from '../../services/format';
import { Button } from '../common/Button';
import { Callout, Card, CardHead, PageHeader, Row } from '../common/Card';
import { SelectField, TextField } from '../common/Field';
import { ErrorState, LoadingState } from '../common/States';
import { Toggle } from '../common/Toggle';
import { PortsCard } from './PortsCard';
import { PortForwardCard } from './PortForwardCard';
import { StaticLeasesCard } from './StaticLeasesCard';
import { StaticRoutesCard } from './StaticRoutesCard';
import { LanAddressCard } from './LanAddressCard';
import { FirewallCard } from './FirewallCard';

type DnsMode = 'isp' | 'cloudflare' | 'google' | 'quad9' | 'custom';

const DNS_PRESETS: Record<Exclude<DnsMode, 'isp' | 'custom'>, string[]> = {
  cloudflare: ['1.1.1.1', '1.0.0.1'],
  google: ['8.8.8.8', '8.8.4.4'],
  quad9: ['9.9.9.9', '149.112.112.112'],
};

function detectDnsMode(servers: string[]): DnsMode {
  if (!servers.length) return 'isp';
  const key = servers.join(' ');
  for (const [mode, list] of Object.entries(DNS_PRESETS)) if (list.join(' ') === key) return mode as DnsMode;
  return 'custom';
}

const LEASES = [60, 240, 720, 1440, 2880, 10080];

function sameSubnet(a: string, b: string, mask: string) {
  const n = (ip: string) => ip.split('.').map(Number);
  const m = n(mask);
  return n(a).every((v, i) => (v & m[i]) === (n(b)[i] & m[i]));
}

export function NetworkPage() {
  const { lan, state, refresh, save } = useLan();
  const advanced = useUi((s) => s.advanced);
  const system = useRouterState((s) => s.system);

  const [dhcp, setDhcp] = useState({ enabled: true, start: '', end: '', lease: 1440 });
  const [dnsMode, setDnsMode] = useState<DnsMode>('isp');
  const [customDns, setCustomDns] = useState('');
  const [savingDhcp, setSavingDhcp] = useState(false);
  const [savingDns, setSavingDns] = useState(false);

  useEffect(() => {
    if (!lan) return;
    setDhcp({ enabled: lan.dhcpEnabled, start: lan.dhcpStart, end: lan.dhcpEnd, lease: lan.leaseMinutes });
    const mode = detectDnsMode(lan.dnsServers);
    setDnsMode(mode);
    setCustomDns(mode === 'custom' ? lan.dnsServers.join(' ') : '');
  }, [lan]);

  const dhcpErrors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!lan) return e;
    if (!isValidIpv4(dhcp.start)) e.start = 'Enter a valid IPv4 address';
    else if (!sameSubnet(dhcp.start, lan.ipaddr, lan.netmask)) e.start = `Must be inside ${lan.ipaddr}/${lan.netmask}`;
    if (!isValidIpv4(dhcp.end)) e.end = 'Enter a valid IPv4 address';
    else if (!sameSubnet(dhcp.end, lan.ipaddr, lan.netmask)) e.end = `Must be inside ${lan.ipaddr}/${lan.netmask}`;
    if (!e.start && !e.end && Number(dhcp.end.split('.')[3]) < Number(dhcp.start.split('.')[3])) e.end = 'Must be after the starting address';
    return e;
  }, [dhcp, lan]);

  const dnsServers = dnsMode === 'isp' ? [] : dnsMode === 'custom' ? customDns.split(/[\s,]+/).filter(Boolean) : DNS_PRESETS[dnsMode];
  const dnsError = dnsMode === 'custom' && (dnsServers.length === 0 ? 'Enter at least one DNS server' : dnsServers.find((d) => !isValidIpv4(d)) ? 'Enter valid IPv4 addresses' : null);

  if (state === 'error' && !lan) {
    return (
      <div className="page">
        <PageHeader title="Network" desc="Local network, DHCP and DNS." />
        <ErrorState title="Couldn’t load network settings" onRetry={refresh} />
      </div>
    );
  }
  if (!lan) {
    return (
      <div className="page">
        <PageHeader title="Network" desc="Local network, DHCP and DNS." />
        <LoadingState label="Loading network settings…" />
      </div>
    );
  }

  const dhcpDirty = dhcp.enabled !== lan.dhcpEnabled || dhcp.start !== lan.dhcpStart || dhcp.end !== lan.dhcpEnd || dhcp.lease !== lan.leaseMinutes;
  const dnsDirty = dnsServers.join(' ') !== lan.dnsServers.join(' ');
  const poolSize = isValidIpv4(dhcp.start) && isValidIpv4(dhcp.end) ? Number(dhcp.end.split('.')[3]) - Number(dhcp.start.split('.')[3]) + 1 : null;

  return (
    <div className="page stack">
      <PageHeader title="Network" desc="Local network, DHCP and DNS." />

      <PortsCard />

      {advanced && <PortForwardCard />}
      {advanced && <StaticLeasesCard />}
      {advanced && <LanAddressCard />}
      {advanced && <StaticRoutesCard />}
      {advanced && <FirewallCard />}

      <div className="grid grid-2">
        <Card>
          <CardHead label="LAN" icon={<Network size={15} />} />
          <div className="rows">
            <Row label="IP Address">
              <span className="mono">{lan.ipaddr}</span>
            </Row>
            <Row label="Subnet Mask">
              <span className="mono">{lan.netmask}</span>
            </Row>
            {system?.lanMac && (
              <Row label="MAC Address">
                <span className="mono">{system.lanMac}</span>
              </Row>
            )}
          </div>
          <p className="field-hint mt-12">The router’s own address. Change it in FreshTomato’s classic interface (Basic › Network) to avoid locking yourself out.</p>
        </Card>

        <Card>
          <CardHead label="DNS" icon={<Shield size={15} />} desc="Servers the router uses to look up names for every device." />
          <div className="stack">
            <SelectField
              label="DNS provider"
              value={dnsMode}
              onChange={(e) => setDnsMode(e.target.value as DnsMode)}
              options={[
                { value: 'isp', label: 'Router DNS (from ISP)' },
                { value: 'cloudflare', label: 'Cloudflare (1.1.1.1)' },
                { value: 'google', label: 'Google (8.8.8.8)' },
                { value: 'quad9', label: 'Quad9 (9.9.9.9)' },
                { value: 'custom', label: 'Pi-hole / Custom DNS' },
              ]}
            />
            {dnsMode === 'isp' && lan.storedDnsServers && lan.storedDnsServers.length > 0 && (
              <p className="field-hint">
                Saved but not in use: <span className="mono">{lan.storedDnsServers.join(' ')}</span> (ignored while ISP DNS is selected).
              </p>
            )}
            {dnsMode === 'custom' && (
              <TextField
                label="DNS servers"
                value={customDns}
                onChange={(e) => setCustomDns(e.target.value)}
                placeholder="192.168.1.2"
                hint="Enter your Pi-hole’s IP, or several servers separated by spaces."
                error={dnsError || null}
                inputMode="decimal"
              />
            )}
          </div>
          <div className="card-foot">
            <Button
              variant="primary"
              disabled={!dnsDirty || Boolean(dnsError)}
              loading={savingDns}
              loadingText="Applying…"
              onClick={async () => {
                setSavingDns(true);
                await save({ dnsServers }, 'DNS servers');
                setSavingDns(false);
              }}
            >
              Apply
            </Button>
          </div>
        </Card>
      </div>

      <Card>
        <CardHead label="DHCP Server" icon={<Server size={15} />} desc="Automatically gives devices an IP address when they join your network." />
        <div className="rows">
          <div className="row">
            <div className="row-label">
              <span id="dhcp-label">DHCP Server</span>
              <span className="row-hint">{dhcp.enabled ? 'Handing out addresses' : 'Devices need a static IP'}</span>
            </div>
            <Toggle label="DHCP Server" checked={dhcp.enabled} onChange={(v) => setDhcp((d) => ({ ...d, enabled: v }))} showState />
          </div>
        </div>
        {dhcp.enabled && advanced && (
          <div className="form-grid mt-12">
            <TextField label="Starting Address" value={dhcp.start} onChange={(e) => setDhcp((d) => ({ ...d, start: e.target.value }))} error={dhcpErrors.start} inputMode="decimal" />
            <TextField label="Ending Address" value={dhcp.end} onChange={(e) => setDhcp((d) => ({ ...d, end: e.target.value }))} error={dhcpErrors.end} inputMode="decimal" />
            <SelectField
              label="Lease Time"
              value={String(dhcp.lease)}
              onChange={(e) => setDhcp((d) => ({ ...d, lease: Number(e.target.value) }))}
              options={Array.from(new Set([...LEASES, dhcp.lease]))
                .sort((a, b) => a - b)
                .map((m) => ({ value: String(m), label: formatLease(m) }))}
            />
            <div className="field" style={{ justifyContent: 'flex-end' }}>
              <span className="field-hint">{poolSize && poolSize > 0 ? `Address pool: ${poolSize} addresses` : ''}</span>
            </div>
          </div>
        )}
        {!dhcp.enabled && lan.dhcpEnabled && (
          <div className="mt-12">
            <Callout tone="warning" icon={<Info size={16} />}>
              New devices won’t get an address automatically. Only turn this off if another device (like a Pi-hole) runs DHCP.
            </Callout>
          </div>
        )}
        <div className="card-foot">
          <Button
            variant="primary"
            disabled={!dhcpDirty || (dhcp.enabled && Object.keys(dhcpErrors).length > 0)}
            loading={savingDhcp}
            loadingText="Applying…"
            onClick={async () => {
              setSavingDhcp(true);
              await save(
                dhcp.enabled ? { dhcpEnabled: true, dhcpStart: dhcp.start, dhcpEnd: dhcp.end, leaseMinutes: dhcp.lease } : { dhcpEnabled: false },
                'DHCP server'
              );
              setSavingDhcp(false);
            }}
          >
            Apply
          </Button>
        </div>
      </Card>
    </div>
  );
}
