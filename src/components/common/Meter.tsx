export function Meter({ value, label, warnAt = 70, dangerAt = 90 }: { value: number | null; label: string; warnAt?: number; dangerAt?: number }) {
  const v = value ?? 0;
  const tone = v >= dangerAt ? 'danger' : v >= warnAt ? 'warning' : 'primary';
  return (
    <div
      className={`meter${tone !== 'primary' ? ` meter--${tone}` : ''}`}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v)}
    >
      <span style={{ width: `${Math.min(100, Math.max(0, v))}%` }} />
    </div>
  );
}

export function SignalBars({ rssi }: { rssi: number }) {
  const bars = rssi >= -55 ? 4 : rssi >= -65 ? 3 : rssi >= -75 ? 2 : 1;
  return (
    <span className={`bars${bars <= 2 ? ' bars--weak' : ''}`} role="img" aria-label={`Signal ${bars} of 4 (${rssi} dBm)`}>
      {[1, 2, 3, 4].map((i) => (
        <span key={i} className={i <= bars ? 'on' : ''} />
      ))}
    </span>
  );
}
