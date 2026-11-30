import { useId, type ReactNode } from 'react';
import { seriesAt } from '../../simulator/shared/fluctuation';
import type { ChanceSpec, FluctSpec, SimConfig } from '../../simulator/shared/types';

// ------------------------------------------------------------------ layout

export function Card({ title, desc, children }: { title: string; desc?: string; children: ReactNode }) {
  return (
    <section className="card">
      <header className="card-head">
        <h2>{title}</h2>
        {desc && <p>{desc}</p>}
      </header>
      <div className="card-body">{children}</div>
    </section>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="row">
      <div className="row-label">
        <span>{label}</span>
        {hint && <small>{hint}</small>}
      </div>
      <div className="row-fields">{children}</div>
    </div>
  );
}

// ------------------------------------------------------------------ inputs

export function TextField({
  label,
  value,
  onChange,
  mono,
  placeholder,
  type,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  mono?: boolean;
  placeholder?: string;
  type?: string;
}) {
  const id = useId();
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      <input
        id={id}
        type={type ?? 'text'}
        className={mono ? 'mono' : undefined}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  step,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step?: number | 'any';
  min?: number;
  max?: number;
}) {
  const id = useId();
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      <input
        id={id}
        type="number"
        value={Number.isFinite(value) ? value : ''}
        step={step}
        min={min}
        max={max}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <label className="toggle" htmlFor={id}>
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

// ----------------------------------------------------------------- sparkline

export function Sparkline({
  config,
  spec,
  width = 220,
  height = 40,
}: {
  config: SimConfig;
  spec: FluctSpec;
  width?: number;
  height?: number;
}) {
  const count = 60;
  const dt = 2; // seconds between samples → 2-minute window
  const values = seriesAt(config, spec, Date.now(), dt, count);
  const lo = Math.min(spec.min, ...values);
  const hi = Math.max(spec.max, ...values);
  const span = hi - lo || 1;
  const pts = values
    .map((v, i) => `${(i / (count - 1)) * width},${height - ((v - lo) / span) * (height - 4) - 2}`)
    .join(' ');
  return (
    <svg className="spark" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden>
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

// ------------------------------------------------------------- fluct editors

const MODES = [
  { value: 'constant' as const, label: 'Constant' },
  { value: 'sine' as const, label: 'Sine wave' },
  { value: 'random' as const, label: 'Random steps' },
  { value: 'uniform' as const, label: 'Random min–max' },
  { value: 'sequence' as const, label: 'Value sequence' },
  { value: 'walk' as const, label: 'Random walk' },
];

function parseValues(text: string): number[] {
  return text
    .split(/[\s,]+/)
    .map((s) => Number(s))
    .filter((n) => Number.isFinite(n));
}

export function SpecField({
  label,
  unit,
  config,
  spec,
  onChange,
}: {
  label: string;
  unit?: string;
  config: SimConfig;
  spec: FluctSpec;
  onChange: (s: FluctSpec) => void;
}) {
  const patch = (p: Partial<FluctSpec>) => onChange({ ...spec, ...p });
  const values = spec.values ?? [];
  return (
    <div className="spec">
      <div className="spec-top">
        <strong>
          {label} {unit && <em>{unit}</em>}
        </strong>
        <Sparkline config={config} spec={spec} />
      </div>
      <div className="spec-grid">
        <NumberField label="Base" value={spec.base} onChange={(v) => patch({ base: v })} step="any" />
        <SelectField label="Mode" value={spec.mode} options={MODES} onChange={(v) => patch({ mode: v })} />
        {spec.mode === 'uniform' || spec.mode === 'sequence' ? (
          <NumberField
            label={spec.mode === 'uniform' ? 'Hold (s)' : 'Sec / value'}
            value={spec.periodSec}
            onChange={(v) => patch({ periodSec: v })}
            step="any"
          />
        ) : (
          <>
            <NumberField label="Amplitude" value={spec.amplitude} onChange={(v) => patch({ amplitude: v })} step="any" />
            <NumberField
              label={spec.mode === 'random' ? 'Hold (s)' : 'Period (s)'}
              value={spec.periodSec}
              onChange={(v) => patch({ periodSec: v })}
            />
            <NumberField label="Jitter" value={spec.jitter} onChange={(v) => patch({ jitter: v })} step="any" />
          </>
        )}
        <NumberField label="Min" value={spec.min} onChange={(v) => patch({ min: v })} step="any" />
        <NumberField label="Max" value={spec.max} onChange={(v) => patch({ max: v })} step="any" />
      </div>
      {spec.mode === 'sequence' && (
        <div className="spec-seq">
          <label className="field">
            <span>
              Values <em>({values.length} — slowly moves through, then repeats)</em>
            </span>
            <textarea
              rows={3}
              defaultValue={values.join(', ')}
              onBlur={(e) => {
                const next = parseValues(e.target.value);
                patch({ values: next, min: Math.min(...next, spec.min), max: Math.max(...next, spec.max) });
              }}
            />
          </label>
        </div>
      )}
    </div>
  );
}

export function ChanceField({
  label,
  spec,
  onChange,
}: {
  label: string;
  spec: ChanceSpec;
  onChange: (s: ChanceSpec) => void;
}) {
  const patch = (p: Partial<ChanceSpec>) => onChange({ ...spec, ...p });
  return (
    <div className="spec">
      <div className="spec-top">
        <strong>{label}</strong>
        <span className="hint">on/off state wanders over time</span>
      </div>
      <div className="spec-grid">
        <NumberField
          label="Availability"
          value={spec.availability}
          onChange={(v) => patch({ availability: Math.min(1, Math.max(0, v)) })}
          step={0.01}
          min={0}
          max={1}
        />
        <NumberField label="Slot (s)" value={spec.slotSec} onChange={(v) => patch({ slotSec: v })} />
      </div>
    </div>
  );
}
