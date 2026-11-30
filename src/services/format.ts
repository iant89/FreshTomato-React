import type { AccessRule } from '../lib/freshtomato-client';
import type { DeviceType, FriendlyError } from './types';

export function inferDeviceType(hostname: string): DeviceType {
  const h = hostname.toLowerCase();
  if (/(tv|bravia|roku|appletv|apple-tv|firetv|chromecast|shield|vizio|webos)/.test(h)) return 'tv';
  if (/(iphone|pixel|galaxy-s|android|oneplus|phone|motorola|moto-)/.test(h)) return 'phone';
  if (/(ipad|tablet|tab-|kindle|firehd|galaxy-tab)/.test(h)) return 'tablet';
  if (/(macbook|imac|mac-mini|desktop|pc|laptop|thinkpad|workstation|windows|ubuntu|linux|dell|hp-|lenovo|surface)/.test(h)) return 'computer';
  if (/(esp|tasmota|shelly|sonoff|nest|ring|echo|alexa|hue|wemo|tuya|sensor|camera|cam-|plug|bulb|printer|hp[0-9]|epson|brother)/.test(h)) return 'iot';
  return 'unknown';
}

export const DEVICE_TYPE_LABELS: Record<DeviceType, string> = {
  tv: 'TV',
  computer: 'Computer',
  phone: 'Phone',
  tablet: 'Tablet',
  iot: 'Smart device',
  unknown: 'Unknown',
};

export function formatUptime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} day${d === 1 ? '' : 's'} ${h} hour${h === 1 ? '' : 's'}`;
  if (h > 0) return `${h} hour${h === 1 ? '' : 's'} ${m} min`;
  return `${m} min`;
}

/** bytes/second → human rate */
export function formatRate(bytesPerSec: number): string {
  const bps = bytesPerSec * 8;
  if (bps >= 1_000_000_000) return `${(bps / 1e9).toFixed(2)} Gbps`;
  if (bps >= 1_000_000) return `${(bps / 1e6).toFixed(1)} Mbps`;
  if (bps >= 1_000) return `${(bps / 1e3).toFixed(0)} Kbps`;
  return `${Math.round(bps)} bps`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${Math.round(bytes)} B`;
}

export function formatByteRate(bytesPerSec: number): string {
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatLease(minutes: number): string {
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? '' : 's'}`;
  return `${minutes} min`;
}

export function rssiToBars(rssi: number): number {
  if (rssi >= -55) return 4;
  if (rssi >= -65) return 3;
  if (rssi >= -75) return 2;
  return 1;
}

export function rssiLabel(rssi: number): string {
  return ['Weak', 'Fair', 'Good', 'Excellent'][rssiToBars(rssi) - 1];
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function minutesToTime(min: number): string {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function timeToMinutes(value: string): number {
  const [h, m] = value.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function describeDays(mask: number): string {
  const m = mask & 127;
  if (m === 127) return 'Every day';
  if (m === 62) return 'Weekdays';
  if (m === 65) return 'Weekends';
  return DAY_NAMES.filter((_, i) => m & (1 << i)).join(', ') || 'Never';
}

export function isAlwaysRule(rule: Pick<AccessRule, 'startMinutes' | 'endMinutes' | 'daysMask'>): boolean {
  return rule.startMinutes < 0 && (rule.daysMask & 127) === 127;
}

export function describeSchedule(rule: Pick<AccessRule, 'startMinutes' | 'endMinutes' | 'daysMask'>): string {
  if (isAlwaysRule(rule)) return 'Always';
  const days = describeDays(rule.daysMask);
  if (rule.startMinutes < 0) return `${days}, all day`;
  return `${days} · ${minutesToTime(rule.startMinutes)}–${minutesToTime(rule.endMinutes)}`;
}

export const DAY_LETTERS = DAY_NAMES;

export function ruleTargets(rule: Pick<AccessRule, 'target'>): string[] {
  return rule.target.split('>').map((t) => t.trim()).filter(Boolean);
}

export function prettifyRuleName(description: string, slot: number): string {
  const d = description.replace(/_/g, ' ').trim();
  return d || `Rule ${slot + 1}`;
}

export function greeting(date = new Date()): string {
  const h = date.getHours();
  if (h < 5) return 'Good evening';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function toFriendlyError(err: unknown, timeoutMs: number, fallbackTitle = 'Something went wrong'): FriendlyError {
  const technical = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;

  if (err instanceof Error && err.name === 'ShellOutputError') {
    return {
      title: 'Router output not recognised',
      message: 'The router runs commands, but this UI can’t read their output. Open technical details to see the raw reply.',
      technical: msg,
    };
  }
  if (err instanceof Error && err.name === 'NvramValidationError') {
    const issues = (err as unknown as { issues: { key: string; message: string }[] }).issues ?? [];
    return {
      title: 'Change blocked for safety',
      message: issues.length ? issues.map((i) => i.message).join('. ') + '.' : 'A setting failed validation.',
      technical,
    };
  }
  if (err instanceof Error && err.name === 'NvramVerifyError') {
    return {
      title: 'Router didn\u2019t save the setting',
      message: 'The value read back from the router differs from what was sent. Nothing was committed; check the setting in FreshTomato\u2019s classic interface.',
      technical,
    };
  }
  if (err instanceof DOMException && err.name === 'AbortError') {
    return { title: 'Unable to connect', message: `The router did not respond within ${Math.round(timeoutMs / 1000)} seconds.`, technical };
  }
  if (status === 401 || status === 403) {
    return { title: 'Sign-in rejected', message: 'The router did not accept the username or password.', technical };
  }
  if (status === 404) {
    return { title: 'Router page not found', message: 'The router address may be wrong, or this FreshTomato build is missing the expected endpoint.', technical };
  }
  if (status && status >= 500) {
    return { title: 'Router error', message: 'The router reported an internal error. Try again in a moment.', technical };
  }
  if (status === 502 || status === 504) {
    return {
      title: 'Router not reachable',
      message: 'The address answered, but nothing is serving the FreshTomato interface there. Check the IP address, the port (the default is 80), and that the router is on and reachable from this computer.',
      technical,
    };
  }
  if (err instanceof TypeError && /fetch|network|load failed/i.test(msg)) {
    return {
      title: 'Unable to reach router',
      message: 'Check the router address, that the router is on, and that this interface is allowed to reach it.',
      technical,
    };
  }
  if (/_http_id/.test(msg)) {
    return { title: 'Session token not found', message: 'Could not detect the router’s HTTP ID. Enter it manually in Router Connection.', technical };
  }
  if (/^Invalid /.test(msg)) {
    return { title: 'Check your input', message: msg, technical };
  }
  return { title: fallbackTitle, message: 'The router did not complete the request.', technical };
}

/** Commands that change or destroy state and should be confirmed before running. */
export function isDangerousCommand(cmd: string): boolean {
  return /(^|[;&|\s(])(rm|reboot|halt|poweroff|mtd(-write|-erase)?|erase|dd|mkfs\S*|kill(all)?|init|flash|service|ifconfig\s+\S+\s+down|ip\s+link\s+set\s+\S+\s+down|iptables\s+-(F|X|P|D)|nvram\s+(set|unset|erase|commit|restore))\b/i.test(cmd);
}

/** "43°C / 109°F", as FreshTomato's status page shows temperatures */
export function formatTemp(celsius: number): string {
  return `${Math.round(celsius)}°C / ${Math.round((celsius * 9) / 5 + 32)}°F`;
}
