import { useEffect, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import type { PortForwardRule } from '../../lib/freshtomato-client';
import { routerService } from '../../services/routerService';
import { Card, CardHead, Row } from '../common/Card';
import { LoadingState } from '../common/States';

const PROTOCOLS: Record<string, string> = { '1': 'TCP', '2': 'UDP', '3': 'TCP + UDP' };

export function PortForwardCard() {
  const [rules, setRules] = useState<PortForwardRule[] | null | undefined>(undefined);

  useEffect(() => {
    void routerService.getPortForwards().then(setRules);
  }, []);

  return (
    <Card>
      <CardHead label="Port forwarding" icon={<ArrowLeftRight size={15} />} desc="Sends traffic arriving on a port to a device on your network. Read-only for now." />
      {rules === undefined ? (
        <LoadingState label="Loading port forwarding rules…" />
      ) : rules === null ? (
        <p className="muted">Couldn’t read port forwarding rules from the router.</p>
      ) : rules.length === 0 ? (
        <p className="muted">No port forwarding rules.</p>
      ) : (
        <div className="rows">
          {rules.map((r, i) => (
            <Row key={i} label={r.description || `Port ${r.externalPort}`}>
              <span className="mono">
                {r.enabled ? '' : 'Disabled · '}
                {PROTOCOLS[r.protocol] ?? `Protocol ${r.protocol}`} {r.externalPort}
                {r.internalPort !== r.externalPort ? `→${r.internalPort}` : ''} → {r.internalIp}
              </span>
            </Row>
          ))}
        </div>
      )}
    </Card>
  );
}
