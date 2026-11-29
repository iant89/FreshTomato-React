import { useRouter } from '../../hooks/useRouter';
import { useRouterStatus } from '../../hooks/useRouterStatus';
import { greeting } from '../../services/format';
import { RouterOverview } from '../router/RouterOverview';
import { ClientSummary } from './ClientSummary';
import { InternetSummary } from './InternetSummary';
import { SystemHealthCard } from './SystemHealthCard';
import { TrafficCard } from './TrafficCard';
import { WifiSummary } from './WifiSummary';

export function Dashboard() {
  const { status, rebooting, isSimulator } = useRouter();
  const { internetUp } = useRouterStatus();

  let line = 'Router is running normally.';
  if (rebooting) line = 'Router is restarting…';
  else if (status === 'connecting') line = 'Connecting to your router…';
  else if (status === 'error' || status === 'idle') line = 'Not connected to the router.';
  else if (internetUp === false) line = 'Router is online, but the internet is unreachable.';

  return (
    <div className="page stack">
      <header className="page-header" style={{ marginBottom: 6 }}>
        <div>
          <h1 className="page-title">{greeting()}</h1>
          <p className="page-desc">
            {line}
            {isSimulator && status === 'connected' ? ' (simulated data)' : ''}
          </p>
        </div>
      </header>
      <SystemHealthCard />
      <RouterOverview />
      <div className="grid grid-3">
        <InternetSummary />
        <ClientSummary />
        <WifiSummary />
      </div>
      <TrafficCard />
    </div>
  );
}
