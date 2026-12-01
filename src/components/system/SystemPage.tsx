import { useEffect, useState, type ReactNode } from 'react';
import { Activity, ArrowRight, Cpu, Database, HardDrive, Power, RefreshCw, Router, Settings2 } from 'lucide-react';
import { ROUTES } from '../../app/router';
import { ui } from '../../app/ui';
import { useRouter } from '../../hooks/useRouter';
import { useRouterStatus } from '../../hooks/useRouterStatus';
import { displayRouterAddress } from '../../lib/router-url';
import { formatBytes, formatTemp, formatUptime } from '../../services/format';
import { Button } from '../common/Button';
import { Card, CardHead, PageHeader, Row } from '../common/Card';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { Link } from '../common/Link';
import { Meter } from '../common/Meter';
import { Skeleton } from '../common/States';
import { Toggle } from '../common/Toggle';
import { BackupPanel } from './BackupPanel';
import { SystemLogCard } from './SystemLogCard';
import { useUi } from '../../app/ui';
import { FirmwareCard } from './FirmwareCard';
import { AdminPortsCard } from './AdminPortsCard';
import { FactoryResetCard } from './FactoryResetCard';

export function SystemPage() {
  const { service, settings, rebooting, status } = useRouter();
  const { system, live } = useRouterStatus();
  const [confirmReboot, setConfirmReboot] = useState(false);
  const advanced = useUi((s) => s.advanced);

  useEffect(() => {
    if (status === 'connected') void service.refreshRouterInfo();
  }, [status, service]);

  const nvTotal = system?.nvramUsedBytes != null && system.nvramFreeBytes != null ? system.nvramUsedBytes + system.nvramFreeBytes : null;
  const nvPct = nvTotal ? (system!.nvramUsedBytes! / nvTotal) * 100 : null;
  const v = (x: ReactNode) => (system ? x : <Skeleton width={120} />);

  return (
    <div className="page stack">
      <PageHeader title="System" desc="Router information, configuration and maintenance." />

      <div className="grid grid-2">
        <Card>
          <CardHead label="Router Information" icon={<Router size={15} />} />
          <div className="rows">
            <Row label="Model">{v(system?.model)}</Row>
            <Row label="Name">{v(system?.routerName)}</Row>
            <Row label="Uptime">{v(system && formatUptime(system.uptimeSeconds))}</Row>
            {live?.cpu.model && <Row label="Processor">{`${live.cpu.model}${live.cpu.clock ? ` · ${live.cpu.clock}` : ''}`}</Row>}
            <Row label="CPU">{v(system?.cpuPercent != null ? `${Math.round(system.cpuPercent)}% · load ${system.loadAverage[0].toFixed(2)}` : '—')}</Row>
            <Row label="Memory">{v(system && `${Math.round(system.memoryPercent)}% of ${formatBytes(system.memoryTotalKb * 1024)}`)}</Row>
            <Row label="CPU temperature">{v(system?.temperatureC != null ? formatTemp(system.temperatureC) : 'Not reported by this firmware')}</Row>
            {system?.radioTemps.map((r) => (
              <Row key={r.ifname} label={`${r.band} radio temperature`}>
                {formatTemp(r.celsius)}
              </Row>
            ))}
          </div>
        </Card>

        <div className="stack">
          <Card>
            <CardHead label="Firmware" icon={<HardDrive size={15} />} />
            <div className="rows">
              <Row label="Firmware Version">{v(<span className="mono">{system?.firmware || '—'}</span>)}</Row>
              <Row label="Build date">{v(system?.firmwareDate || '—')}</Row>
              {live?.cfeVersion && <Row label="Bootloader (CFE)">{live.cfeVersion}</Row>}
            </div>
          </Card>
          {advanced && <FirmwareCard />}
          <Card>
            <CardHead label="NVRAM" icon={<Database size={15} />} />
            {nvTotal ? (
              <>
                <div className="flex justify-between">
                  <span className="muted">Used</span>
                  <span className="num">
                    {formatBytes(system!.nvramUsedBytes!)} of {formatBytes(nvTotal)}
                  </span>
                </div>
                <div className="mt-8">
                  <Meter value={nvPct} label="NVRAM used" warnAt={80} dangerAt={92} />
                </div>
              </>
            ) : (
              <p className="muted">{system ? 'Usage not reported by this firmware.' : <Skeleton width={160} />}</p>
            )}
          </Card>
        </div>
      </div>

      {advanced && <SystemLogCard />}

      <Card>
        <CardHead label="Configuration" icon={<Settings2 size={15} />} />
        <BackupPanel />
      </Card>

      <Card>
        <CardHead label="Interface preferences" icon={<Cpu size={15} />} />
        <div className="rows">
          <div className="row">
            <div className="row-label">
              <span>Block internet using access rules</span>
              <span className="row-hint">
                {settings.blockMethod === 'rrule'
                  ? 'Blocks are saved as access rules and survive reboots (after commit).'
                  : 'Blocks use an instant firewall rule that is cleared when the router restarts.'}
              </span>
            </div>
            <Toggle label="Block internet using access rules" checked={settings.blockMethod === 'rrule'} onChange={(on) => service.updatePreferences({ blockMethod: on ? 'rrule' : 'iptables' })} />
          </div>
          <div className="row">
            <div className="row-label">
              <span>Auto refresh</span>
              <span className="row-hint">Keep status and clients up to date while this page is open.</span>
            </div>
            <Toggle label="Auto refresh" checked={settings.autoPoll} onChange={(on) => service.updatePreferences({ autoPoll: on })} />
          </div>
          <div className="row">
            <div className="row-label">
              <span>Router connection</span>
              <span className="row-hint">{`Router at ${displayRouterAddress(settings.baseUrl)}`}</span>
            </div>
            <Button size="sm" onClick={() => ui.set({ connectionOpen: true })}>
              Change
            </Button>
          </div>
        </div>
      </Card>

      {advanced && <AdminPortsCard />}
      {advanced && <FactoryResetCard />}

      <div className="grid grid-2">
        <Card>
          <CardHead label="Advanced" icon={<Activity size={15} />} desc="Ping, traceroute, interfaces and the router shell." />
          <Link to={ROUTES.diagnostics} className="btn btn--sm">
            Open Diagnostics <ArrowRight size={15} aria-hidden />
          </Link>
        </Card>
        <Card danger>
          <CardHead label="Reboot" icon={<Power size={15} />} desc="Restart the router. Uncommitted changes will be lost." />
          <Button variant="danger" icon={rebooting ? <RefreshCw size={16} className="spin" /> : <Power size={16} />} disabled={rebooting || status !== 'connected'} onClick={() => setConfirmReboot(true)}>
            {rebooting ? 'Restarting…' : 'Reboot Router'}
          </Button>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmReboot}
        title="Reboot the router?"
        tone="danger"
        confirmLabel="Reboot"
        busyLabel="Rebooting…"
        onClose={() => setConfirmReboot(false)}
        onConfirm={() => service.reboot()}
      >
        Internet and Wi-Fi will be unavailable for about a minute. Changes that haven’t been committed will be lost.
      </ConfirmDialog>
    </div>
  );
}
