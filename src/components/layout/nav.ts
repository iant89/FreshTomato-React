import { Activity, Globe, LayoutDashboard, Network, Settings, ShieldCheck, Wifi, MonitorSmartphone } from 'lucide-react';
import { ROUTES } from '../../app/router';

export const PRIMARY_NAV = [
  { to: ROUTES.dashboard, label: 'Dashboard', icon: LayoutDashboard },
  { to: ROUTES.internet, label: 'Internet', icon: Globe },
  { to: ROUTES.network, label: 'Network', icon: Network },
  { to: ROUTES.wifi, label: 'Wi-Fi', icon: Wifi },
  { to: ROUTES.clients, label: 'Clients', icon: MonitorSmartphone },
  { to: ROUTES.access, label: 'Access Control', icon: ShieldCheck },
  { to: ROUTES.system, label: 'System', icon: Settings },
] as const;

export const ADVANCED_NAV = [{ to: ROUTES.diagnostics, label: 'Diagnostics', icon: Activity }] as const;
