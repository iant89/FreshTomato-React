import { ChevronRight } from 'lucide-react';
import type { ClientDevice } from '../../services/types';
import { DeviceIcon } from '../common/DeviceIcon';
import { ClientStatus, connectionText, InternetToggle } from './ClientStatus';
import { MacAddressButton } from './MacAddressInfo';

export function ClientCard({ device: d, onOpen, onOpenMac }: { device: ClientDevice; onOpen: () => void; onOpenMac: () => void }) {
  return (
    <article className={`client-card${d.blockedBy ? ' is-blocked' : ''}`}>
      <button type="button" className="client-card-top" onClick={onOpen} aria-label={`${d.name}, open details`}>
        <DeviceIcon type={d.type} blocked={Boolean(d.blockedBy)} />
        <span className="grow">
          <span className="device-name" style={{ display: 'block' }}>
            {d.name}
          </span>
          <span className="device-sub mono" style={{ display: 'block' }}>
            {d.ip || 'No IP'}
          </span>
          <span className="device-sub" style={{ display: 'block' }}>
            <MacAddressButton mac={d.mac} label={d.name} onOpen={onOpenMac} />
          </span>
          <span className="flex items-center justify-between gap-8 mt-8" style={{ display: 'flex' }}>
            <span className="muted" style={{ fontSize: 13 }}>
              {connectionText(d)}
            </span>
            <ClientStatus device={d} />
          </span>
        </span>
        <ChevronRight size={18} className="faint" aria-hidden style={{ marginTop: 10 }} />
      </button>
      <div className="client-card-bottom">
        <span style={{ fontWeight: 500 }}>Internet Access</span>
        <InternetToggle device={d} showState />
      </div>
    </article>
  );
}
