import { useRouter } from '../../hooks/useRouter';
import { useRouterState } from '../../hooks/useRouter';
import { StatusText } from '../common/Badge';
import { NavList } from './NavList';
import { connectionTone, connectionLabel } from '../router/ConnectionBadge';

export function Sidebar() {
  const { status, isSimulator, rebooting } = useRouter();
  const lan = useRouterState((s) => s.lan);
  const system = useRouterState((s) => s.system);
  return (
    <aside className="sidebar">
      <NavList />
      <div className="sidebar-foot">
        <span className="label">Router</span>
        <span style={{ fontWeight: 600 }} className="truncate">
          {system?.routerName ?? 'FreshTomato'}
        </span>
        <StatusText tone={connectionTone(status, isSimulator, rebooting)}>{connectionLabel(status, isSimulator, rebooting)}</StatusText>
        <span className="muted mono">{lan?.ipaddr ?? (isSimulator ? '192.168.1.1' : '—')}</span>
      </div>
    </aside>
  );
}
