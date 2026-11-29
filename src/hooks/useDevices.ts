import { useCallback, useMemo } from 'react';
import { routerService } from '../services/routerService';
import { useLoadOnConnect, useRouterState } from './useRouter';

export function useDevices() {
  const devices = useRouterState((s) => s.devices);
  const state = useRouterState((s) => s.devicesState);
  const refresh = useCallback(() => routerService.refreshDevices(), []);
  useLoadOnConnect(state === 'idle', refresh);

  const counts = useMemo(() => {
    const online = devices.filter((d) => d.online).length;
    const blocked = devices.filter((d) => d.blockedBy).length;
    const wireless = devices.filter((d) => d.connection === 'wireless').length;
    const wired = devices.filter((d) => d.connection === 'wired').length;
    return { total: devices.length, online, blocked, wireless, wired };
  }, [devices]);

  return {
    devices,
    state,
    counts,
    refresh,
    setInternetAccess: routerService.setInternetAccess.bind(routerService),
    wake: routerService.wake.bind(routerService),
    setAlias: routerService.setAlias.bind(routerService),
    addManualDevice: routerService.addManualDevice.bind(routerService),
    removeManualDevice: routerService.removeManualDevice.bind(routerService),
  };
}
