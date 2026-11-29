import { useRouterState } from './useRouter';

export function useRouterStatus() {
  const system = useRouterState((s) => s.system);
  const wan = useRouterState((s) => s.wan);
  const internetUp = useRouterState((s) => s.internetUp);
  const traffic = useRouterState((s) => s.traffic);
  const live = useRouterState((s) => s.live);
  const portRoles = useRouterState((s) => s.portRoles);
  const radios = useRouterState((s) => s.radios);
  const staRadio = radios.find((r) => r.mode === 'sta' && !r.isVirtual) ?? null;
  return { system, wan, internetUp, traffic, staRadio, live, portRoles };
}
