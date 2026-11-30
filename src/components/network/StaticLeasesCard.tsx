import { useEffect, useState } from 'react';
import { Server } from 'lucide-react';
import type { StaticLease } from '../../lib/freshtomato-client';
import { routerService } from '../../services/routerService';
import { Card, CardHead, Row } from '../common/Card';
import { LoadingState } from '../common/States';

export function StaticLeasesCard() {
  const [leases, setLeases] = useState<StaticLease[] | null | undefined>(undefined);

  useEffect(() => {
    void routerService.getStaticLeases().then(setLeases);
  }, []);

  return (
    <Card>
      <CardHead label="Static DHCP reservations" icon={<Server size={15} />} desc="Devices that always get the same address. Read-only for now." />
      {leases === undefined ? (
        <LoadingState label="Loading reservations…" />
      ) : leases === null ? (
        <p className="muted">Couldn’t read reservations from the router.</p>
      ) : leases.length === 0 ? (
        <p className="muted">No reservations.</p>
      ) : (
        <div className="rows">
          {leases.map((l) => (
            <Row key={l.mac} label={l.name || l.mac}>
              <span className="mono">
                {l.enabled ? '' : 'Disabled · '}
                {l.ip} · {l.mac}
              </span>
            </Row>
          ))}
        </div>
      )}
    </Card>
  );
}
