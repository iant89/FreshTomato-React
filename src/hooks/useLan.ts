import { useCallback } from 'react';
import { routerService } from '../services/routerService';
import { useLoadOnConnect, useRouterState } from './useRouter';

export function useLan() {
  const lan = useRouterState((s) => s.lan);
  const state = useRouterState((s) => s.lanState);
  const refresh = useCallback(() => routerService.refreshLan(), []);
  useLoadOnConnect(state === 'idle', refresh);
  return { lan, state, refresh, save: routerService.saveLan.bind(routerService) };
}
