import { useCallback, useMemo } from 'react';
import { routerService } from '../services/routerService';
import { useLoadOnConnect, useRouterState } from './useRouter';

export function useWifi() {
  const radios = useRouterState((s) => s.radios);
  const state = useRouterState((s) => s.radiosState);
  const bandSteering = useRouterState((s) => s.bandSteering);
  const refresh = useCallback(() => routerService.refreshRadios(), []);
  useLoadOnConnect(state === 'idle', refresh);

  const physical = useMemo(() => radios.filter((r) => !r.isVirtual), [radios]);
  const virtual = useMemo(() => radios.filter((r) => r.isVirtual), [radios]);
  const anyEnabled = physical.some((r) => r.enabled);
  const staRadio = physical.find((r) => r.mode === 'sta') ?? null;

  return {
    radios,
    physical,
    virtual,
    state,
    bandSteering,
    anyEnabled,
    staRadio,
    refresh,
    setAllRadios: routerService.setAllRadios.bind(routerService),
    setRadioEnabled: routerService.setRadioEnabled.bind(routerService),
    applyRadioSettings: routerService.applyRadioSettings.bind(routerService),
    setBandSteering: routerService.setBandSteering.bind(routerService),
    scanWifi: routerService.scanWifi.bind(routerService),
    configureWirelessClient: routerService.configureWirelessClient.bind(routerService),
  };
}
