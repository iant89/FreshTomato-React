import { Cable, Info } from 'lucide-react';
import { useRouterStatus } from '../../hooks/useRouterStatus';
import { Badge, Dot } from '../common/Badge';
import { Card, CardHead } from '../common/Card';

function speedText(mbps: number | null, duplex: 'full' | 'half' | null) {
  if (!mbps) return 'Not connected';
  const speed = mbps >= 1000 ? `${mbps / 1000} Gbps` : `${mbps} Mbps`;
  return duplex === 'half' ? `${speed} · half duplex` : speed;
}

/** Link state per switch port, with its role derived from VLAN settings. */
export function PortsCard() {
  const { live, portRoles } = useRouterStatus();
  if (!live || live.ports.length === 0) return null;

  return (
    <Card>
      <CardHead label="Ethernet Ports" icon={<Cable size={15} />} desc="Live link state from the router's switch." />
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        {live.ports.map((p) => {
          const role = portRoles[p.port];
          const slow = p.up && p.speedMbps !== null && p.speedMbps < 1000;
          return (
            <div
              key={p.port}
              className="card"
              style={{ padding: 14, background: 'var(--bg)', borderColor: p.up ? 'rgba(34,197,94,0.35)' : undefined }}
              aria-label={`Switch port ${p.port}${role ? `, ${role.role}` : ''}: ${speedText(p.speedMbps, p.duplex)}`}
            >
              <div className="flex items-center justify-between gap-8">
                <span style={{ fontWeight: 600 }}>Port {p.port}</span>
                {role && <Badge tone={role.role.startsWith('WAN') ? (role.active ? 'primary' : 'neutral') : 'neutral'}>{role.active ? role.role : `${role.role} (off)`}</Badge>}
              </div>
              <div className="flex items-center gap-8 mt-8" style={{ fontSize: 13, color: p.up ? 'var(--text)' : 'var(--text-2)' }}>
                <Dot tone={p.up ? (slow || p.duplex === 'half' ? 'warning' : 'success') : 'neutral'} />
                {speedText(p.speedMbps, p.duplex)}
              </div>
            </div>
          );
        })}
      </div>
      <p className="field-hint flex gap-8 mt-12">
        <Info size={14} aria-hidden style={{ flex: 'none', marginTop: 2 }} /> Switch port numbers; the labels printed on the router may be ordered differently. A link below 1 Gbps usually means a cable or device limit.
      </p>
    </Card>
  );
}
