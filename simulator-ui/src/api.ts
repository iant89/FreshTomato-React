import type { LiveValues, SimConfig } from '../../simulator/shared/types';

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

export const getConfig = () => json<SimConfig>('/__sim__/api/config');
export const saveConfig = (config: SimConfig) =>
  json<{ ok: boolean }>('/__sim__/api/config', { method: 'PUT', body: JSON.stringify(config) });
export const getLive = () => json<LiveValues>('/__sim__/api/state');
export const getPresets = () => json<{ id: string; label: string }[]>('/__sim__/api/presets');
export const loadPreset = (id: string) =>
  json<{ ok: boolean }>('/__sim__/api/preset', { method: 'POST', body: JSON.stringify({ id }) });
export const rebootSim = () => json<{ ok: boolean }>('/__sim__/api/reboot', { method: 'POST' });
export const resetSim = () => json<{ ok: boolean }>('/__sim__/api/reset', { method: 'POST' });
