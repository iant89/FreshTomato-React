import type { ReactNode } from 'react';

export type Tone = 'success' | 'warning' | 'danger' | 'primary' | 'neutral';

export function Badge({ tone = 'neutral', children, icon }: { tone?: Tone; children: ReactNode; icon?: ReactNode }) {
  return (
    <span className={`badge${tone !== 'neutral' ? ` badge--${tone}` : ''}`}>
      {icon}
      {children}
    </span>
  );
}

export function Dot({ tone = 'neutral', pulse }: { tone?: Tone; pulse?: boolean }) {
  return <span className={`dot${tone !== 'neutral' ? ` dot--${tone}` : ''}${pulse ? ' dot--pulse' : ''}`} aria-hidden />;
}

/** Status indicator that never relies on color alone: dot + text. */
export function StatusText({
  tone,
  children,
  size = 'md',
  pulse,
}: {
  tone: Tone;
  children: ReactNode;
  size?: 'md' | 'lg';
  pulse?: boolean;
}) {
  return (
    <span className={`status status--${tone}${size === 'lg' ? ' status--lg' : ''}`} role="status">
      <Dot tone={tone} pulse={pulse} />
      {children}
    </span>
  );
}
