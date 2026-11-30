/**
 * Deterministic fluctuation engine — shared by the simulator server and the
 * config UI previews. Every value is a pure function of (config, spec, wall
 * time) with seeded integer noise — no live randomness — so the server's
 * readings and the UI's preview graphs always agree exactly.
 */
import type { ChanceSpec, FluctSpec, SimConfig } from './types';

/** Integer hash → [0, 1). Stable across platforms (no Math.random anywhere). */
export function hash01(seed: number, n: number): number {
  let t = (Math.trunc(seed) + Math.trunc(n) * 0x9e3779b9) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Signed hash noise in [-1, 1) */
function noise(seed: number, n: number): number {
  return hash01(seed, n) * 2 - 1;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Effective simulation time: global speed multiplier applied to wall time. */
export function simTime(config: SimConfig, wallMs: number): number {
  return (wallMs / 1000) * (config.fluctuation.speed || 1);
}

/** Per-metric seed mixed with the config's master seed. */
function metricSeed(config: SimConfig, spec: FluctSpec | ChanceSpec): number {
  return (Math.trunc(spec.seed) ^ Math.imul(Math.trunc(config.fluctuation.seed) | 1, 0x45d9f3b)) >>> 0;
}

/** Value of a fluctuating metric at simulation time tSec. */
export function valueAt(config: SimConfig, spec: FluctSpec, tSec: number): number {
  const seed = metricSeed(config, spec);
  const p = Math.max(1, spec.periodSec);
  let v = spec.base;
  switch (spec.mode) {
    case 'constant':
      break;
    case 'sine': {
      const phase = hash01(seed, 7) * Math.PI * 2;
      v += spec.amplitude * Math.sin((2 * Math.PI * tSec) / p + phase);
      break;
    }
    case 'random': {
      // Piecewise-constant steps: a new draw every period
      v += spec.amplitude * noise(seed, Math.floor(tSec / p));
      break;
    }
    case 'uniform': {
      // Random between min and max, redrawn every period
      v = spec.min + hash01(seed, Math.floor(tSec / p) + 17) * (spec.max - spec.min);
      break;
    }
    case 'sequence': {
      // Slowly move through the value array, then repeat. Smooth interpolation
      // between consecutive elements (and from the last back to the first).
      const values = spec.values ?? [];
      if (values.length === 0) break;
      if (values.length === 1) {
        v = values[0];
        break;
      }
      const pos = tSec / p;
      const i0 = ((Math.floor(pos) % values.length) + values.length) % values.length;
      const i1 = (i0 + 1) % values.length;
      const f = pos - Math.floor(pos);
      const eased = f * f * (3 - 2 * f); // smoothstep — "slowly moves" between elements
      v = values[i0] + (values[i1] - values[i0]) * eased;
      break;
    }
    case 'walk': {
      // Mean-reverting random walk (Ornstein-Uhlenbeck-ish) in closed form so it
      // stays a pure function of t. Stationary spread ≈ amplitude.
      const step = Math.max(1, p / 8);
      const decay = Math.exp(-step / p);
      const k = Math.floor(tSec / step);
      const gain = spec.amplitude * Math.sqrt(1 - decay * decay);
      let acc = 0;
      let d = 1;
      for (let i = 0; i < 64; i++) {
        acc += d * noise(seed, k - i);
        d *= decay;
        if (d < 1e-4) break;
      }
      v += gain * acc;
      break;
    }
  }
  // Fast jitter: new draw 3× per second
  if (spec.jitter) v += spec.jitter * noise(seed ^ 0x5bf03635, Math.floor(tSec * 3));
  return clamp(v, spec.min, spec.max);
}

/** Metric value at wall-clock time (applies the global speed multiplier). */
export function metricAt(config: SimConfig, spec: FluctSpec, wallMs: number): number {
  return valueAt(config, spec, simTime(config, wallMs));
}

/** Two-state (up/down) signal at simulation time tSec. */
export function isUpAt(config: SimConfig, spec: ChanceSpec, tSec: number): boolean {
  const slot = Math.max(1, spec.slotSec);
  return hash01(metricSeed(config, spec), Math.floor(tSec / slot)) < spec.availability;
}

/** State at wall-clock time. */
export function chanceAt(config: SimConfig, spec: ChanceSpec, wallMs: number): boolean {
  return isUpAt(config, spec, simTime(config, wallMs));
}

/** Seconds since the signal was last "down" (used for WAN uptime text). */
export function secondsSinceDown(config: SimConfig, spec: ChanceSpec, wallMs: number): number {
  const tSec = simTime(config, wallMs);
  const slot = Math.max(1, spec.slotSec);
  const k = Math.floor(tSec / slot);
  for (let i = 0; i < 4096; i++) {
    if (k - i <= 0) return tSec;
    if (!isUpAt(config, spec, (k - i) * slot)) return tSec - (k - i + 1) * slot;
  }
  return tSec;
}

/** A sample series for previews: count points at dtSec spacing ending now. */
export function seriesAt(
  config: SimConfig,
  spec: FluctSpec,
  wallMs: number,
  dtSec: number,
  count: number
): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(metricAt(config, spec, wallMs - (count - 1 - i) * dtSec * 1000));
  return out;
}
