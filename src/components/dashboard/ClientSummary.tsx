import { MonitorSmartphone, ShieldOff } from 'lucide-react';
import { ROUTES } from '../../app/router';
import { useDevices } from '../../hooks/useDevices';
import { LinkCard } from '../common/Card';
import { Skeleton } from '../common/States';

export function ClientSummary() {
  const { counts, state } = useDevices();
  const loading = state !== 'ready' && counts.total === 0;
  return (
    <LinkCard to={ROUTES.clients} label="Connected devices">
      <div className="card-head card-head--tight">
        <div className="card-label">
          <MonitorSmartphone size={15} aria-hidden /> Devices
        </div>
      </div>
      {loading ? (
        <Skeleton width={110} height={22} />
      ) : (
        <div className="status status--lg">
          <span className="num">{counts.online}</span>
          <span style={{ fontWeight: 500 }}>Connected</span>
        </div>
      )}
      <div className="mt-16 flex gap-12 wrap">
        <div>
          <div className="stat-label">Blocked</div>
          <div className="stat-value flex items-center gap-8" style={{ color: counts.blocked ? 'var(--danger)' : undefined }}>
            {counts.blocked > 0 && <ShieldOff size={14} aria-hidden />}
            {loading ? '—' : counts.blocked}
          </div>
        </div>
        <div>
          <div className="stat-label">Wireless</div>
          <div className="stat-value">{loading ? '—' : counts.wireless}</div>
        </div>
        <div>
          <div className="stat-label">Wired</div>
          <div className="stat-value">{loading ? '—' : counts.wired}</div>
        </div>
      </div>
    </LinkCard>
  );
}
