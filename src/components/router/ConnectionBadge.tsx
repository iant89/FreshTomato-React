import { ui } from '../../app/ui';
import { useRouter } from '../../hooks/useRouter';
import type { ConnectionStatus } from '../../services/types';
import { Dot, type Tone } from '../common/Badge';

export function connectionTone(status: ConnectionStatus, rebooting = false): Tone {
  if (rebooting) return 'warning';
  if (status === 'connected') return 'success';
  if (status === 'connecting') return 'warning';
  return 'danger';
}

export function connectionLabel(status: ConnectionStatus, rebooting = false): string {
  if (rebooting) return 'Restarting';
  if (status === 'connected') return 'Connected';
  if (status === 'connecting') return 'Connecting…';
  return 'Offline';
}

export function ConnectionBadge() {
  const { status, rebooting } = useRouter();
  const label = connectionLabel(status, rebooting);
  return (
    <button
      type="button"
      className="connection-pill"
      onClick={() => ui.set({ statusOpen: true })}
      aria-label={`Router status: ${label}. Show connection details`}
      aria-haspopup="dialog"
    >
      <Dot tone={connectionTone(status, rebooting)} pulse={status === 'connecting' || rebooting} />
      <span className="pill-text">{label}</span>
    </button>
  );
}
