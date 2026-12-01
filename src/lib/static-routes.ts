/**
 * Static routes, stored in NVRAM `routes_static` (freshtomato-arm 2024.3,
 * release/src-rt-7.x.main/src/router/www/advanced-routing.asp and rc/network.c
 * do_static_routes):
 *
 *   destination<gateway<netmask<metric<interface<description, joined by ">"
 */

export const ROUTE_INTERFACES = [
  'LAN',
  'LAN1',
  'LAN2',
  'LAN3',
  'WAN',
  'WAN2',
  'WAN3',
  'WAN4',
  'MAN',
  'MAN2',
  'MAN3',
  'MAN4',
] as const;

export interface StaticRoute {
  destination: string;
  gateway: string;
  netmask: string;
  metric: string;
  iface: string;
  description: string;
}

export function parseStaticRoutes(raw: string): StaticRoute[] {
  return raw
    .split('>')
    .filter((entry) => entry.trim() !== '')
    .map((entry) => {
      const [destination = '', gateway = '', netmask = '', metric = '0', iface = 'LAN', description = ''] = entry.split('<');
      return { destination, gateway, netmask, metric, iface, description };
    });
}

export function serializeStaticRoutes(routes: StaticRoute[]): string {
  return routes
    .map((r) => [r.destination, r.gateway, r.netmask, r.metric, r.iface, r.description].join('<'))
    .join('>');
}
