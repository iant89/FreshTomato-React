import { Globe, Wifi } from 'lucide-react';
import { ROUTES } from '../../app/router';
import { useRouterStatus } from '../../hooks/useRouterStatus';
import { StatusText } from '../common/Badge';
import { LinkCard } from '../common/Card';
import { Skeleton } from '../common/States';

export function InternetSummary() {
  const { wan, internetUp, staRadio } = useRouterStatus();
  return (
    <LinkCard to={ROUTES.internet} label="Internet details">
      <div className="card-head card-head--tight">
        <div className="card-label">
          <Globe size={15} aria-hidden /> Internet
        </div>
      </div>
      {internetUp === null ? (
        <Skeleton width={120} height={22} />
      ) : internetUp ? (
        <StatusText tone="success" size="lg">
          Connected
        </StatusText>
      ) : (
        <StatusText tone="danger" size="lg">
          No internet
        </StatusText>
      )}
      <div className="mt-16">
        <div className="stat-label">WAN IP</div>
        <div className="stat-value mono">{wan ? wan.ipaddr || 'Not assigned' : <Skeleton width={110} />}</div>
      </div>
      {staRadio && (
        <div className="muted flex items-center gap-8 mt-8" style={{ fontSize: 13 }}>
          <Wifi size={14} aria-hidden /> Connected through Wi-Fi
        </div>
      )}
    </LinkCard>
  );
}
