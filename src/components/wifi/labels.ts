import type { RadioInfo, WirelessMode, WirelessSecurityMode } from '../../lib/freshtomato-client';

export const MODE_LABELS: Record<WirelessMode, string> = {
  ap: 'Access Point',
  sta: 'Wireless Client',
  wet: 'Wireless Ethernet Bridge',
  psta: 'Media Bridge',
  wds: 'WDS',
};

export const SECURITY_LABELS: Record<WirelessSecurityMode, string> = {
  wpa2_personal: 'WPA2 Personal',
  wpaX_personal: 'WPA / WPA2 Personal',
  wpa_personal: 'WPA Personal',
  disabled: 'Open (no password)',
};

export function modeLabel(mode: string) {
  return MODE_LABELS[mode as WirelessMode] ?? mode.toUpperCase();
}

export function securityLabel(sec?: string) {
  return SECURITY_LABELS[(sec ?? 'disabled') as WirelessSecurityMode] ?? sec ?? 'Unknown';
}

export function channelLabel(ch?: string) {
  return !ch || ch === '0' ? 'Auto' : ch;
}

const CH_24 = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'];
const CH_5 = ['36', '40', '44', '48', '52', '56', '60', '64', '100', '104', '108', '112', '116', '120', '124', '128', '132', '136', '140', '144', '149', '153', '157', '161', '165'];

export function channelsFor(radio: RadioInfo): { value: string; label: string }[] {
  const list = radio.band === '5 GHz' ? CH_5 : radio.band === '2.4 GHz' ? CH_24 : [...CH_24, ...CH_5];
  const current = radio.channel && radio.channel !== '0' && !list.includes(radio.channel) ? [radio.channel] : [];
  return [{ value: '0', label: 'Auto' }, ...[...list, ...current].map((c) => ({ value: c, label: `Channel ${c}` }))];
}

export function radioTitle(r: RadioInfo) {
  return r.isVirtual ? r.ssid || r.nvramPrefix : r.band === 'Unknown' ? r.nvramPrefix.toUpperCase() : r.band;
}

/** Hand-off from the scanner to the Wireless Client wizard. */
export const scanSelection: { current: { ssid: string; radioPrefix: string; open: boolean } | null } = { current: null };
