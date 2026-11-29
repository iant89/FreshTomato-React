import type { ReactNode } from 'react';
import { Clock, Cpu, MemoryStick, Router, Thermometer } from 'lucide-react';
import { useRouter } from '../../hooks/useRouter';
import { useRouterStatus } from '../../hooks/useRouterStatus';
import { formatUptime } from '../../services/format';
import { StatusText } from '../common/Badge';
import { Card } from '../common/Card';
import { Meter } from '../common/Meter';
import { Skeleton } from '../common/States';
import { connectionLabel, connectionTone } from './ConnectionBadge';

/** Large router status card: identity, uptime and health meters. */
export function RouterOverview() {
  const { status, isSimulator, rebooting } = useRouter();
  const { system } = useRouterStatus();
  const radioTemp = system?.radioTemps.length ? system.radioTemps.reduce((a, b) => (b.celsius > a.celsius ? b : a)) : null;
  const temp = system?.temperatureC ?? radioTemp?.celsius ?? null;
  const hasCpu = system?.temperatureC != null;
  const tempLabel = hasCpu ? 'CPU temp' : !radioTemp ? 'Temperature' : system!.radioTemps.length > 1 ? 'Radio temp (max)' : `${radioTemp.band} radio`;
  const tempDetail =
    system && system.radioTemps.length > 0 && (hasCpu || system.radioTemps.length > 1)
      ? system.radioTemps.map((r) => `${r.band.replace(' GHz', 'G')} ${r.celsius}°`).join(' · ')
      : null;

  return (
    <Card elevated>
      <div className="card-head">
        <div className="card-label">
          <Router size={15} aria-hidden /> Router Status
        </div>
        <StatusText tone={connectionTone(status, isSimulator, rebooting)} pulse={status === 'connecting'}>
          {connectionLabel(status, isSimulator, rebooting)}
        </StatusText>
      </div>
      <div className="flex wrap gap-12 items-center justify-between">
        <div>
          <div className="big-value">{system ? system.model : <Skeleton width={180} height={28} />}</div>
          <div className="muted flex items-center gap-8 mt-4">
            <Clock size={14} aria-hidden />
            {system ? <span>Uptime: {formatUptime(system.uptimeSeconds)}</span> : <Skeleton width={140} />}
          </div>
        </div>
        {system?.firmware && <span className="badge mono">FreshTomato {system.firmware.split(' ')[0]}</span>}
      </div>
      <div className="health-grid mt-16" style={{ marginTop: 22 }}>
        <HealthItem icon={<Cpu size={14} />} label="CPU" value={system?.cpuPercent ?? null} text={system?.cpuPercent != null ? `${Math.round(system.cpuPercent)}%` : '—'} />
        <HealthItem icon={<MemoryStick size={14} />} label="Memory" value={system?.memoryPercent ?? null} text={system ? `${Math.round(system.memoryPercent)}%` : '—'} />
        <HealthItem
          icon={<Thermometer size={14} />}
          label={tempLabel}
          value={temp != null ? Math.min(100, (temp / 95) * 100) : null}
          warnAt={(75 / 95) * 100}
          dangerAt={(85 / 95) * 100}
          text={temp != null ? `${Math.round(temp)}°C` : 'n/a'}
          detail={tempDetail}
        />
      </div>
    </Card>
  );
}

function HealthItem({
  icon,
  label,
  value,
  text,
  warnAt,
  dangerAt,
  detail,
}: {
  icon: ReactNode;
  label: string;
  value: number | null;
  text: string;
  warnAt?: number;
  dangerAt?: number;
  detail?: string | null;
}) {
  return (
    <div className="health-item">
      <div className="health-item-top">
        <span className="stat-label">
          {icon}
          {label}
        </span>
        <span className="stat-value">{text}</span>
      </div>
      <Meter value={value} label={`${label} ${text}`} warnAt={warnAt} dangerAt={dangerAt} />
      {detail && (
        <span className="faint num" style={{ fontSize: 12 }}>
          {detail}
        </span>
      )}
    </div>
  );
}
