import { CircleHelp, Cpu, Laptop, Smartphone, Tablet, Tv } from 'lucide-react';
import type { DeviceType } from '../../services/types';

const ICONS = { tv: Tv, computer: Laptop, phone: Smartphone, tablet: Tablet, iot: Cpu, unknown: CircleHelp } as const;

export function DeviceIcon({ type, blocked, large }: { type: DeviceType; blocked?: boolean; large?: boolean }) {
  const Icon = ICONS[type];
  return (
    <span className={`device-icon${blocked ? ' device-icon--blocked' : ''}${large ? ' device-icon--lg' : ''}`} aria-hidden>
      <Icon size={large ? 24 : 19} />
    </span>
  );
}
