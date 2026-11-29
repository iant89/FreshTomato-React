interface ToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  busy?: boolean;
  /** Show ON/OFF text next to the switch */
  showState?: boolean;
  tone?: 'primary' | 'success';
}

/** Accessible switch with a 44px touch target. */
export function Toggle({ checked, onChange, label, disabled, busy, showState, tone = 'primary' }: ToggleProps) {
  return (
    <span className="toggle-wrap">
      {showState && (
        <span className="toggle-label" aria-hidden>
          {checked ? 'ON' : 'OFF'}
        </span>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-busy={busy || undefined}
        disabled={disabled || busy}
        className={`toggle${tone === 'success' ? ' toggle--success' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          onChange(!checked);
        }}
      />
    </span>
  );
}
