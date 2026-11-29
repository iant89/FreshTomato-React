import type { ReactNode } from 'react';
import { ChevronRight, ShieldOff, TriangleAlert, WifiOff, Globe } from 'lucide-react';
import { ui } from '../../app/ui';
import { ROUTES } from '../../app/router';
import { useDevices } from '../../hooks/useDevices';
import { useRouter } from '../../hooks/useRouter';
import { useRouterStatus } from '../../hooks/useRouterStatus';
import { useWifi } from '../../hooks/useWifi';
import { Card } from '../common/Card';
import { Link } from '../common/Link';

/**
 * "Needs attention" list — surfaces anything a user should act on
 * (no internet, uncommitted changes, blocked devices, radios off).
 */
export function SystemHealthCard() {
  const { pending, status } = useRouter();
  const { internetUp } = useRouterStatus();
  const { counts } = useDevices();
  const { anyEnabled, physical, state: wifiState } = useWifi();

  const items: { icon: ReactNode; tone: string; text: string; to?: string; onClick?: () => void }[] = [];
  if (status === 'connected' && internetUp === false) items.push({ icon: <Globe size={16} />, tone: 'var(--danger)', text: 'The router can’t reach the internet', to: ROUTES.internet });
  if (pending.length) items.push({ icon: <TriangleAlert size={16} />, tone: 'var(--warning)', text: `${pending.length} change${pending.length === 1 ? '' : 's'} waiting to be committed`, onClick: () => ui.set({ pendingOpen: true }) });
  if (counts.blocked) items.push({ icon: <ShieldOff size={16} />, tone: 'var(--danger)', text: `${counts.blocked} device${counts.blocked === 1 ? ' has' : 's have'} internet access blocked`, to: `${ROUTES.clients}` });
  if (wifiState === 'ready' && physical.length > 0 && !anyEnabled) items.push({ icon: <WifiOff size={16} />, tone: 'var(--text-2)', text: 'All Wi-Fi radios are off', to: ROUTES.wifi });

  if (!items.length) return null;
  return (
    <Card flush aria-label="Needs attention">
      <ul className="list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {items.map((it) => {
          const inner = (
            <>
              <span style={{ color: it.tone, display: 'flex' }} aria-hidden>
                {it.icon}
              </span>
              <span className="list-item-main">{it.text}</span>
              <ChevronRight size={16} className="faint" aria-hidden />
            </>
          );
          return (
            <li key={it.text}>
              {it.to ? (
                <Link to={it.to} className="list-item" style={{ color: 'inherit' }}>
                  {inner}
                </Link>
              ) : (
                <button type="button" className="list-item" onClick={it.onClick}>
                  {inner}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
