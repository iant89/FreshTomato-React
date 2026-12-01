import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { Globe, Info, RefreshCw, TriangleAlert, Wifi } from 'lucide-react';
import { ROUTES } from '../../app/router';
import { isValidIpv4 } from '../../lib/freshtomato-client';
import { useAction, useRouter } from '../../hooks/useRouter';
import { useRouterStatus } from '../../hooks/useRouterStatus';
import { useWifi } from '../../hooks/useWifi';
import { useUi } from '../../app/ui';
import { Button } from '../common/Button';
import { StatusText } from '../common/Badge';
import { Callout, Card, CardHead, PageHeader } from '../common/Card';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { PasswordField, Segmented, TextField } from '../common/Field';
import { DdnsCard } from './DdnsCard';
import { Link } from '../common/Link';
import { LoadingState } from '../common/States';

type ConnType = 'dhcp' | 'static' | 'pppoe' | 'sta';

const TYPE_LABEL: Record<string, string> = {
  dhcp: 'DHCP',
  static: 'Static IP',
  pppoe: 'PPPoE',
  sta: 'Wireless Client',
  pptp: 'PPTP',
  l2tp: 'L2TP',
  lte: '3G / LTE',
  disabled: 'Disabled',
};

export function InternetPage() {
  const { service, status } = useRouter();
  const { wan, internetUp, live } = useRouterStatus();
  const { staRadio } = useWifi();
  const advanced = useUi((s) => s.advanced);
  const [reconnect, reconnecting] = useAction(() => service.reconnectWan());

  const current: ConnType = staRadio ? 'sta' : ((wan?.proto as ConnType) ?? 'dhcp');
  const [type, setType] = useState<ConnType>(current);
  useEffect(() => setType(current), [current]);

  const [form, setForm] = useState({ ipaddr: '', netmask: '255.255.255.0', gateway: '', dns: '', pppUser: '', pppPass: '' });
  useEffect(() => {
    if (wan) {
      setForm((f) => ({
        ...f,
        ipaddr: wan.proto === 'static' ? wan.ipaddr : f.ipaddr,
        netmask: wan.netmask || f.netmask,
        gateway: wan.proto === 'static' ? wan.gateway : f.gateway,
        dns: wan.dns?.length ? wan.dns.join(' ') : f.dns,
      }));
    }
  }, [wan?.proto]);

  const [confirm, setConfirm] = useState(false);

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    if (type === 'static') {
      if (!isValidIpv4(form.ipaddr)) e.ipaddr = 'Enter a valid IPv4 address';
      if (!isValidIpv4(form.netmask)) e.netmask = 'Enter a valid subnet mask';
      if (!isValidIpv4(form.gateway)) e.gateway = 'Enter a valid gateway';
    }
    if (form.dns.trim()) {
      const bad = form.dns.split(/[\s,]+/).filter(Boolean).find((d) => !isValidIpv4(d));
      if (bad) e.dns = `"${bad}" is not a valid IPv4 address`;
    }
    if (type === 'pppoe' && !form.pppUser.trim()) e.pppUser = 'Username is required';
    return e;
  }, [type, form]);

  if (!wan && status !== 'error') {
    return (
      <div className="page">
        <PageHeader title="Internet" desc="Manage your router's connection to the internet." />
        <LoadingState label="Loading internet status…" />
      </div>
    );
  }

  const set = (k: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const dirty =
    type !== current ||
    (type === 'static' && (form.ipaddr !== (wan?.ipaddr || '') || form.netmask !== (wan?.netmask || '255.255.255.0') || form.gateway !== (wan?.gateway || ''))) ||
    (type === 'pppoe' && Boolean(form.pppUser.trim() || form.pppPass)) ||
    Boolean(form.dns.trim());
  const canApply = type !== 'sta' && Object.keys(errors).length === 0 && dirty;

  return (
    <div className="page stack">
      <PageHeader title="Internet" desc="Manage your router's connection to the internet." />

      <Card elevated>
        <CardHead label="Internet Status" icon={<Globe size={15} />} />
        {internetUp ? (
          <StatusText tone="success" size="lg">
            Connected
          </StatusText>
        ) : (
          <StatusText tone="danger" size="lg">
            {internetUp === false ? 'Not connected' : 'Unknown'}
          </StatusText>
        )}
        {staRadio && (
          <div className="muted flex items-center gap-8 mt-8">
            <Wifi size={15} aria-hidden />
            Connected through Wi-Fi to <strong style={{ color: 'var(--text)' }}>{staRadio.ssid}</strong> ({staRadio.band})
          </div>
        )}
        <div className="rows mt-16">
          <div className="row">
            <span className="muted">Connection Type</span>
            <span className="row-value">{TYPE_LABEL[current] ?? current.toUpperCase()}</span>
          </div>
          <div className="row">
            <span className="muted">WAN IP</span>
            <span className="row-value mono">{wan?.ipaddr || '—'}</span>
          </div>
          <div className="row">
            <span className="muted">Gateway</span>
            <span className="row-value mono">{wan?.gateway || '—'}</span>
          </div>
          <div className="row">
            <span className="muted">DNS in use</span>
            <span className="row-value mono">{live?.wan.dns.length ? live.wan.dns.join(', ') : wan?.dns.length ? wan.dns.join(', ') : '—'}</span>
          </div>
          {live?.wan.uptime && (
            <div className="row">
              <span className="muted">Connected for</span>
              <span className="row-value">{live.wan.uptime}</span>
            </div>
          )}
          {live?.wan.lease && wan?.proto === 'dhcp' && (
            <div className="row">
              <span className="muted">DHCP lease remaining</span>
              <span className="row-value">{live.wan.lease}</span>
            </div>
          )}
        </div>
        <div className="card-foot" style={{ justifyContent: 'center' }}>
          <Button icon={<RefreshCw size={16} />} loading={reconnecting} loadingText="Reconnecting…" onClick={() => void reconnect()} disabled={status !== 'connected'}>
            Reconnect
          </Button>
        </div>
      </Card>

      <Card>
        <CardHead title="Connection Type" desc="How the router gets its internet address from your ISP or upstream network." />
        <Segmented<ConnType>
          label="Connection type"
          value={type}
          onChange={setType}
          options={[
            { value: 'dhcp', label: 'DHCP' },
            ...(advanced || current === 'static' ? [{ value: 'static' as ConnType, label: 'Static' }] : []),
            { value: 'pppoe', label: 'PPPoE' },
            { value: 'sta', label: 'Wireless Client' },
          ]}
        />

        <div className="stack mt-16" style={{ marginTop: 20 }}>
          {type === 'dhcp' && <p className="muted">The router gets its address automatically from your modem or ISP. This works for most cable and fiber connections.</p>}

          {type === 'static' && (
            <div className="form-grid">
              <TextField label="IP Address" value={form.ipaddr} onChange={set('ipaddr')} error={errors.ipaddr} inputMode="decimal" placeholder="203.0.113.10" />
              <TextField label="Subnet Mask" value={form.netmask} onChange={set('netmask')} error={errors.netmask} inputMode="decimal" />
              <TextField label="Gateway" value={form.gateway} onChange={set('gateway')} error={errors.gateway} inputMode="decimal" placeholder="203.0.113.1" />
            </div>
          )}

          {type === 'pppoe' && (
            <div className="form-grid">
              <TextField label="Username" value={form.pppUser} onChange={set('pppUser')} error={errors.pppUser} autoComplete="off" />
              <PasswordField label="Password" value={form.pppPass} onChange={set('pppPass')} hint="Leave empty to keep the current password." />
            </div>
          )}

          {type === 'sta' && (
            <Callout tone="info" icon={<Wifi size={16} />}>
              {staRadio ? (
                <>
                  Using the <strong>{staRadio.band}</strong> radio to connect to <strong>{staRadio.ssid}</strong>.{' '}
                </>
              ) : (
                <>Use another Wi-Fi network as this router’s internet connection. </>
              )}
              <Link to={ROUTES.wirelessClient}>{staRadio ? 'Change Wireless Client setup' : 'Set up Wireless Client'}</Link>
            </Callout>
          )}

          {type !== 'sta' && (
            <TextField
              label="DNS Servers (optional)"
              value={form.dns}
              onChange={set('dns')}
              error={errors.dns}
              placeholder="Use ISP-provided DNS"
              hint="Separate multiple servers with a space or comma."
            />
          )}

          {type !== 'sta' && current === 'sta' && (
            <Callout tone="warning" icon={<TriangleAlert size={16} />}>
              A radio is currently in Wireless Client mode. Switch it back to Access Point on the Wi-Fi page to use a wired connection.
            </Callout>
          )}
        </div>

        {type !== 'sta' && (
          <div className="card-foot">
            <Button variant="primary" disabled={!canApply} onClick={() => setConfirm(true)}>
              Apply
            </Button>
          </div>
        )}
      </Card>

      <DdnsCard />

      <Callout tone="info" icon={<Info size={16} />}>
        PPTP, L2TP and 3G/LTE connections are still available in FreshTomato’s classic web interface.
      </Callout>

      <ConfirmDialog
        open={confirm}
        title="Apply internet settings?"
        confirmLabel="Apply"
        busyLabel="Applying…"
        onClose={() => setConfirm(false)}
        onConfirm={() =>
          service.saveWan({
            proto: type as 'dhcp' | 'static' | 'pppoe',
            ...(type === 'static' ? { ipaddr: form.ipaddr, netmask: form.netmask, gateway: form.gateway } : {}),
            ...(type === 'pppoe' ? { pppUsername: form.pppUser, ...(form.pppPass ? { pppPassword: form.pppPass } : {}) } : {}),
            ...(form.dns.trim() ? { dns: form.dns.split(/[\s,]+/).filter(Boolean) } : {}),
          })
        }
      >
        The internet connection will drop for a few seconds while the router reconnects as <strong>{TYPE_LABEL[type]}</strong>.
      </ConfirmDialog>
    </div>
  );
}
