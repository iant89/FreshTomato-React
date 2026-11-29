import { Wifi } from 'lucide-react';
import { ROUTES } from '../../app/router';
import { useWifi } from '../../hooks/useWifi';
import { Dot, StatusText } from '../common/Badge';
import { LinkCard } from '../common/Card';
import { Skeleton } from '../common/States';

export function WifiSummary() {
  const { physical, anyEnabled, state } = useWifi();
  const loading = state !== 'ready' && physical.length === 0;
  return (
    <LinkCard to={ROUTES.wifi} label="Wi-Fi settings">
      <div className="card-head card-head--tight">
        <div className="card-label">
          <Wifi size={15} aria-hidden /> Wi-Fi
        </div>
      </div>
      {loading ? (
        <Skeleton width={100} height={22} />
      ) : physical.length === 0 ? (
        <StatusText tone="warning" size="lg">
          Unknown
        </StatusText>
      ) : (
        <StatusText tone={anyEnabled ? 'success' : 'neutral'} size="lg">
          {anyEnabled ? 'Enabled' : 'Off'}
        </StatusText>
      )}
      <ul className="mt-12" style={{ listStyle: 'none', padding: 0, margin: '12px 0 0', display: 'flex', flexDirection: 'column', gap: 6 }}>
        {physical.map((r) => (
          <li key={r.nvramPrefix} className="flex items-center justify-between gap-8">
            <span className="muted">{r.band}</span>
            <span className="flex items-center gap-8">
              <span className="truncate" style={{ maxWidth: 140, fontSize: 13 }}>
                {r.mode === 'sta' ? 'Client' : r.enabled ? r.ssid : 'Off'}
              </span>
              <Dot tone={r.enabled ? 'success' : 'neutral'} />
              <span className="sr-only">{r.enabled ? 'on' : 'off'}</span>
            </span>
          </li>
        ))}
      </ul>
    </LinkCard>
  );
}
