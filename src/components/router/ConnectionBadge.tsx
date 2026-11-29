import { ui } from '../../app/ui';
import { useRouter } from '../../hooks/useRouter';
import type { ConnectionStatus } from '../../services/types';
import { Dot, type Tone } from '../common/Badge';

export function connectionTone(status: ConnectionStatus, sim: boolean, rebooting = false): Tone {
  if (rebooting) return 'warning';
  if (status === 'connected') return sim ? 'primary' : 'success';
  if (status === 'connecting') return 'warning';
  return 'danger';
}

export function connectionLabel(status: ConnectionStatus, sim: boolean, rebooting = false): string {
  if (rebooting) return 'Restarting';
  if (status === 'connected') return sim ? 'Simulator' : 'Connected';
  if (status === 'connecting') return 'Connecting…';
  return 'Offline';
}

export function ConnectionBadge() {
  const { status, isSimulator, rebooting } = useRouter();
  const label = connectionLabel(status, isSimulator, rebooting);
  return (
    <button
      type="button"
      className="connection-pill"
      onClick={() => ui.set({ statusOpen: true })}
      aria-label={`Router status: ${label}. Show connection details`}
      aria-haspopup="dialog"
    >
      <Dot tone={connectionTone(status, isSimulator, rebooting)} pulse={status === 'connecting' || rebooting} />
      <span className="pill-text">{label}</span>
    </button>
  );
}
