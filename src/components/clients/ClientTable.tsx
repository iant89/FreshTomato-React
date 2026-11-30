import type { ClientDevice } from '../../services/types';
import { DEVICE_TYPE_LABELS } from '../../services/format';
import { DeviceIcon } from '../common/DeviceIcon';
import { ClientStatus, ConnectionInfo, InternetToggle } from './ClientStatus';
import { MacAddressButton } from './MacAddressInfo';

export function ClientTable({
  devices,
  onOpen,
  onOpenMac,
}: {
  devices: ClientDevice[];
  onOpen: (d: ClientDevice) => void;
  onOpenMac: (d: ClientDevice) => void;
}) {
  return (
    <div className="card card--flush">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Device</th>
              <th scope="col">Address</th>
              <th scope="col">Connection</th>
              <th scope="col">Status</th>
              <th scope="col" style={{ textAlign: 'right' }}>
                Internet Access
              </th>
            </tr>
          </thead>
          <tbody>
            {devices.map((d) => (
              <tr
                key={d.mac}
                className={`clickable${d.blockedBy ? ' is-blocked' : ''}`}
                onClick={() => onOpen(d)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpen(d);
                  }
                }}
                tabIndex={0}
                aria-label={`${d.name}, open details`}
              >
                <td>
                  <div className="device-cell">
                    <DeviceIcon type={d.type} blocked={Boolean(d.blockedBy)} />
                    <div style={{ minWidth: 0 }}>
                      <div className="device-name" style={{ maxWidth: 260 }}>
                        {d.name}
                      </div>
                      <div className="device-sub">{DEVICE_TYPE_LABELS[d.type]}</div>
                    </div>
                  </div>
                </td>
                <td>
                  <div className="mono">{d.ip || '—'}</div>
                  <div className="device-sub">
                    <MacAddressButton mac={d.mac} label={d.name} onOpen={() => onOpenMac(d)} />
                  </div>
                </td>
                <td className="muted">
                  <ConnectionInfo device={d} />
                </td>
                <td>
                  <ClientStatus device={d} />
                </td>
                <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  <InternetToggle device={d} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
