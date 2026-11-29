import { ShieldOff } from 'lucide-react';
import type { ClientDevice } from '../../services/types';
import { useAction } from '../../hooks/useRouter';
import { useDevices } from '../../hooks/useDevices';
import { StatusText } from '../common/Badge';
import { Toggle } from '../common/Toggle';
import { SignalBars } from '../common/Meter';

export function ClientStatus({ device }: { device: ClientDevice }) {
  if (device.blockedBy)
    return (
      <span className="status status--danger" role="status">
        <ShieldOff size={14} aria-hidden /> Blocked
      </span>
    );
  return device.online ? <StatusText tone="success">Online</StatusText> : <StatusText tone="neutral">Offline</StatusText>;
}

export function connectionText(d: ClientDevice) {
  if (d.connection === 'wireless') return `Wi-Fi${d.band && d.band !== 'Unknown' ? ` · ${d.band}` : ''}`;
  if (d.connection === 'wired') return 'Wired';
  return '—';
}

export function ConnectionInfo({ device }: { device: ClientDevice }) {
  return (
    <span className="flex items-center gap-8">
      {device.connection === 'wireless' && device.rssi !== undefined && <SignalBars rssi={device.rssi} />}
      <span>{connectionText(device)}</span>
    </span>
  );
}

/** Internet access switch: ON = allowed. Blocks WAN only; LAN access is unaffected. */
export function InternetToggle({ device, showState }: { device: ClientDevice; showState?: boolean }) {
  const { setInternetAccess } = useDevices();
  const [run, busy] = useAction((allow: boolean) => setInternetAccess(device, allow));
  return (
    <Toggle
      label={`Internet access for ${device.name}`}
      checked={!device.blockedBy}
      busy={busy}
      tone="success"
      showState={showState}
      onChange={(allow) => void run(allow)}
    />
  );
}
