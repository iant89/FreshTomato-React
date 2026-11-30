import type { CaptureRecording, LiveValues, SimConfig } from '../../simulator/shared/types';

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(String(body.error ?? `${res.status} ${res.statusText}`));
  return body as T;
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

// -------------------------------------------------------------- capture API

export interface CaptureStatus {
  running: boolean;
  error: string | null;
  samples: number;
  elapsedSec: number;
  source: { baseUrl: string; username: string } | null;
  model: string | null;
  radios: number;
  pages: number;
  nvramKeys: number;
  ledKeys: number;
  hasMotd: boolean;
  lastSample: Record<string, unknown> | null;
}

export const startCapture = (args: {
  baseUrl: string;
  username: string;
  password: string;
  intervalSec: number;
  scanEverySec: number;
}) => json<{ ok: boolean }>('/__sim__/api/capture/start', { method: 'POST', body: JSON.stringify(args) });
export const stopCapture = () => json<{ ok: boolean }>('/__sim__/api/capture/stop', { method: 'POST' });
export const captureStatus = () => json<CaptureStatus>('/__sim__/api/capture/status');
export const importCapture = (recording: CaptureRecording, mode: 'sequence' | 'fit') =>
  json<{ ok: boolean; problems: string[]; samples: number }>('/__sim__/api/capture/import', {
    method: 'POST',
    body: JSON.stringify({ recording, mode }),
  });
