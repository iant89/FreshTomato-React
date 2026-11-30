import { useEffect, useState } from 'react';
import { Shield } from 'lucide-react';
import type { FirewallSettings } from '../../lib/freshtomato-client';
import { routerService } from '../../services/routerService';
import { Card, CardHead, Row } from '../common/Card';
import { LoadingState } from '../common/States';

const MAC_MODE: Record<string, string> = { disabled: 'Off', allow: 'Allow listed devices only', deny: 'Block listed devices' };

export function FirewallCard() {
  const [fw, setFw] = useState<FirewallSettings | null | undefined>(undefined);

  useEffect(() => {
    void routerService.getFirewallSettings().then(setFw);
  }, []);

  return (
    <Card>
      <CardHead label="Firewall and MAC filtering" icon={<Shield size={15} />} desc="Read-only for now." />
      {fw === undefined ? (
        <LoadingState label="Loading firewall settings…" />
      ) : fw === null ? (
        <p className="muted">Couldn’t read firewall settings from the router.</p>
      ) : (
        <div className="rows">
          <Row label="DMZ host">{fw.dmzEnabled ? <span className="mono">{fw.dmzHost}</span> : 'Off'}</Row>
          <Row label="Block WAN requests">{fw.blockWan ? 'On' : 'Off'}</Row>
          {fw.macModes.map((m, i) => (
            <Row key={i} label={`Wireless MAC filter, radio ${i + 1}`}>
              {MAC_MODE[m] ?? m}
            </Row>
          ))}
        </div>
      )}
    </Card>
  );
}
