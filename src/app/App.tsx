import { useEffect } from 'react';
import { ROUTES, useRoute } from './router';
import { ui } from './ui';
import { AppShell } from '../components/layout/AppShell';
import { routerService } from '../services/routerService';
import { Dashboard } from '../components/dashboard/Dashboard';
import { InternetPage } from '../components/internet/InternetPage';
import { NetworkPage } from '../components/network/NetworkPage';
import { WifiPage } from '../components/wifi/WifiPage';
import { WirelessClientWizard } from '../components/wifi/WirelessClientWizard';
import { SpectrumAnalyzer } from '../components/wifi/SpectrumAnalyzer';
import { ClientsPage } from '../components/clients/ClientsPage';
import { AccessControlPage } from '../components/access/AccessControlPage';
import { SystemPage } from '../components/system/SystemPage';
import { DiagnosticsPage } from '../components/diagnostics/DiagnosticsPage';
import { ShellConsole } from '../components/diagnostics/ShellConsole';
import { EmptyState } from '../components/common/States';
import { Link } from '../components/common/Link';
import { Compass } from 'lucide-react';

/**
 * Development default: the dev server pre-fills these when it is started
 * together with the simulator (`npm run dev:sim`). Values are baked in at build
 * time from the `VITE_*` environment variables, so production builds get none.
 */
const DEV_DEFAULTS = {
  baseUrl: import.meta.env.VITE_ROUTER_URL ?? '',
  username: import.meta.env.VITE_ROUTER_USER || 'root',
  password: import.meta.env.VITE_ROUTER_PASSWORD || '',
};

const PAGES: Record<string, () => JSX.Element> = {
  [ROUTES.dashboard]: Dashboard,
  [ROUTES.internet]: InternetPage,
  [ROUTES.network]: NetworkPage,
  [ROUTES.wifi]: WifiPage,
  [ROUTES.wirelessClient]: WirelessClientWizard,
  [ROUTES.analyzer]: SpectrumAnalyzer,
  [ROUTES.clients]: ClientsPage,
  [ROUTES.access]: AccessControlPage,
  [ROUTES.system]: SystemPage,
  [ROUTES.diagnostics]: DiagnosticsPage,
  [ROUTES.shell]: ShellConsole,
};

const TITLES: Record<string, string> = {
  [ROUTES.dashboard]: 'Dashboard',
  [ROUTES.internet]: 'Internet',
  [ROUTES.network]: 'Network',
  [ROUTES.wifi]: 'Wi-Fi',
  [ROUTES.wirelessClient]: 'Wireless Client',
  [ROUTES.analyzer]: 'Spectrum Analyzer',
  [ROUTES.clients]: 'Clients',
  [ROUTES.access]: 'Access Control',
  [ROUTES.system]: 'System',
  [ROUTES.diagnostics]: 'Diagnostics',
  [ROUTES.shell]: 'Router Shell',
};

let booted = false;

export default function App() {
  const route = useRoute();
  const Page = PAGES[route];

  useEffect(() => {
    if (booted) return; // StrictMode runs effects twice in development
    booted = true;
    // `npm run dev:sim` pre-fills the simulator address and connects on its own.
    const autoConnect = DEV_DEFAULTS.password ? routerService.applyDefaults(DEV_DEFAULTS) : false;
    const s = routerService.getState().settings;
    // Otherwise reconnect silently when the password is remembered for this
    // session, and ask for the router address and credentials when it is not.
    if (autoConnect || s.password) void routerService.connect();
    else ui.set({ connectionOpen: true });
  }, []);

  useEffect(() => {
    document.title = `${TITLES[route] ?? 'Not found'} · FreshTomato-React`;
  }, [route]);

  return (
    <AppShell>
      {Page ? (
        <Page key={route} />
      ) : (
        <div className="page">
          <EmptyState icon={<Compass size={22} />} title="Page not found" action={<Link to="/">Back to dashboard</Link>} />
        </div>
      )}
    </AppShell>
  );
}
