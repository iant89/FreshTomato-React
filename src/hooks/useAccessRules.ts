import { useCallback } from 'react';
import { routerService } from '../services/routerService';
import { useLoadOnConnect, useRouterState } from './useRouter';

export function useAccessRules() {
  const rules = useRouterState((s) => s.rules);
  const state = useRouterState((s) => s.rulesState);
  const refresh = useCallback(() => routerService.refreshRules(), []);
  useLoadOnConnect(state === 'idle', refresh);
  return {
    rules,
    state,
    refresh,
    toggle: routerService.toggleRule.bind(routerService),
    remove: routerService.deleteRule.bind(routerService),
    save: routerService.saveRule.bind(routerService),
    freeSlot: () => routerService.getFreeRuleSlot(),
  };
}
