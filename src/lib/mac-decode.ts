/**
 * MAC address decoding for the Clients view.
 *
 * A MAC address is not just an identifier: the first three octets are the OUI
 * (the vendor block the IEEE assigned), and individual octets carry flag bits —
 * I/G (multicast) and U/L (locally administered) in the first octet, plus the
 * functional address bits in the second octet of Token Ring style addresses,
 * which older Wi-Fi drivers still report.
 */

export type MacAdmin = 'unicast' | 'multicast' | 'broadcast';
export type MacAssignment = 'oui' | 'local' | 'multicast' | 'broadcast';

export interface MacOctet {
  /** Position 1–6 */
  index: number;
  /** "A8" */
  hex: string;
  /** 0–255 */
  decimal: number;
  /** 8 bits, left to right */
  bits: string;
  /** This octet's bytes in the OUI (first three octets) */
  inOui: boolean;
}

export interface DecodedMac {
  /** Normalised `AA:BB:CC:DD:EE:FF` (or `—` when the input is unusable) */
  normalized: string;
  /** Input with non-hex characters removed, uppercase */
  hex: string;
  octets: MacOctet[];
  valid: boolean;
  /** Why the address could not be decoded, when `valid` is false */
  problem: string | null;
  /** "A8:23:FE" */
  oui: string;
  /** Last three octets: "41:9B:02" */
  nic: string;
  administration: MacAdmin;
  assignment: MacAssignment;
  /** Which vendor registry was used, when the OUI is known */
  vendor: { name: string; registry: 'oui' | 'oui36' } | null;
  /** Bits of the first octet, individually labelled */
  firstOctetFlags: {
    multicast: boolean;
    local: boolean;
    /** The stored (transmitted) bit pattern, MSB first */
    bits: string;
  };
  /** Colon, dash, dotted (Cisco) and bare forms */
  formats: {
    canonical: string;
    hyphen: string;
    cisco: string;
    bare: string;
    binary: string;
    decimal: string;
  };
  /** 48-bit integer as a decimal string (exact; MACs exceed 2^32) */
  integer: string;
}

/** Bits in the first octet, in transmission order, for a MAC address. */
function firstOctetFlags(first: number) {
  return {
    multicast: (first & 0x01) === 1,
    local: (first & 0x02) === 2,
    bits: first.toString(2).padStart(8, '0'),
  };
}

const HEX_PAIRS = /^[0-9A-Fa-f]{12}$/;

/**
 * Accepts `A8:23:FE:41:9B:02`, `a8-23-fe-41-9b-02`, `a823.fe419b02`,
 * `A823FE419B02` and anything with the same 12 hex digits plus separators.
 */
export function decodeMac(input: string): DecodedMac {
  const hex = (input ?? '').replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  const valid = HEX_PAIRS.test(hex);
  const octets: MacOctet[] = [];

  for (let i = 0; valid && i < 6; i++) {
    const pair = hex.slice(i * 2, i * 2 + 2);
    const decimal = parseInt(pair, 16);
    octets.push({ index: i + 1, hex: pair, decimal, bits: decimal.toString(2).padStart(8, '0'), inOui: i < 3 });
  }

  const normalized = valid ? octets.map((o) => o.hex).join(':') : '—';
  const oui = valid ? octets.slice(0, 3).map((o) => o.hex).join(':') : '—';
  const nic = valid ? octets.slice(3).map((o) => o.hex).join(':') : '—';
  const first = valid ? octets[0].decimal : 0;
  const flags = firstOctetFlags(first);
  const broadcast = valid && hex === 'FFFFFFFFFFFF';

  const administration: MacAdmin = broadcast ? 'broadcast' : flags.multicast ? 'multicast' : 'unicast';
  const assignment: MacAssignment = broadcast ? 'broadcast' : flags.multicast ? 'multicast' : flags.local ? 'local' : 'oui';

  return {
    normalized,
    hex,
    octets,
    valid,
    problem: valid
      ? null
      : !hex
        ? 'There is nothing to decode in this value.'
        : `A MAC address needs 12 hex digits (6 octets); this has ${hex.length}.`,
    oui,
    nic,
    administration,
    assignment,
    // Vendor lookup is filled in by the caller: the OUI table is large and only
    // needed when the dialog opens.
    vendor: null,
    firstOctetFlags: flags,
    formats: {
      canonical: normalized,
      hyphen: valid ? octets.map((o) => o.hex).join('-') : '—',
      cisco: valid ? `${octets.slice(0, 2).map((o) => o.hex).join('')}.${octets.slice(2, 4).map((o) => o.hex).join('')}.${octets.slice(4).map((o) => o.hex).join('')}` : '—',
      bare: valid ? hex : '—',
      binary: valid ? octets.map((o) => o.bits).join(' ') : '—',
      decimal: valid ? octets.map((o) => String(o.decimal)).join('.') : '—',
    },
    integer: valid ? BigInt(`0x${hex}`).toString(10) : '—',
  };
}

/** Human wording for the address type, e.g. "Unicast · OUI (vendor assigned)". */
export function assignmentLabel(d: Pick<DecodedMac, 'administration' | 'assignment' | 'vendor'>): string {
  if (d.assignment === 'broadcast') return 'Broadcast (all stations)';
  if (d.assignment === 'multicast') return 'Multicast (group address)';
  if (d.assignment === 'local') return 'Unicast · Locally administered';
  return d.vendor ? 'Unicast · Vendor assigned (OUI)' : 'Unicast · Globally unique (OUI range)';
}

/**
 * A small slice of the IEEE OUI registry for the hardware a home router
 * usually sees. Unknown prefixes are reported as "unknown" rather than guessed.
 */
const OUI: Record<string, string> = {
  '000C29': 'VMware',
  '001132': 'Synology',
  '00163E': 'Xensource',
  '001A79': 'TP-Link',
  '001CC0': 'Intel',
  '001E58': 'D-Link',
  '00248C': 'ASUSTek',
  '0026B9': 'Dell',
  '0026F2': 'Netgear',
  '005056': 'VMware',
  '00E04C': 'Realtek',
  '080027': 'Oracle VirtualBox',
  '18B430': 'Nest Labs',
  '18FE34': 'Espressif (ESP8266)',
  '1C1AC0': 'Apple',
  '3C5A37': 'Samsung',
  '3C71BF': 'Espressif',
  '3CA070': 'Zebra',
  '44D9E7': 'Ubiquiti',
  '4C1744': 'Amazon Technologies',
  '50C7BF': 'TP-Link',
  '54E43A': 'Apple',
  '5CAAFD': 'Sonos',
  '6002B4': 'Amazon Technologies',
  '60A4D0': 'Samsung',
  '641666': 'Nest Labs',
  '68C63A': 'Espressif (ESP32)',
  '6C40C6': 'Cisco-Linksys',
  '70B3D5': 'IEEE Registration Authority',
  '74DA38': 'Edimax',
  '78DD08': 'Hon Hai (Foxconn)',
  '7CDFA1': 'Espressif',
  '826B31': 'Unknown (locally administered)',
  '84F3EB': 'Espressif',
  '8C8590': 'Apple',
  '9C5CF9': 'Sony',
  'A020A6': 'Espressif',
  'A4C138': 'Telink (smart home)',
  'A823FE': 'LG Electronics',
  'AC63BE': 'Amazon Technologies',
  'B07FB9': 'Netgear',
  'B827EB': 'Raspberry Pi Foundation',
  'B8AEED': 'Elitegroup',
  'C0562D': 'Amazon Technologies',
  'C82B96': 'Espressif',
  'D850E6': 'TP-Link',
  'DC4F22': 'Espressif',
  'E0B94D': 'Xiaomi',
  'E45F01': 'Raspberry Pi Trading',
  'E4F042': 'Google',
  'ECFA5C': 'Huawei',
  'F01898': 'Apple',
  '3C22FB': 'Apple',
  '44070B': 'Samsung',
  '002564': 'Dell',
  'F0EE7B': 'Apple',
  'F4F5D8': 'Google',
  'FCECDA': 'Ubiquiti',
};

/** Vendor for a decoded address, using the 24-bit OUI of its first three octets. */
export function lookupVendor(oui: string): { name: string; registry: 'oui' | 'oui36' } | null {
  const key = oui.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
  if (key.length !== 6) return null;
  const name = OUI[key];
  return name ? { name, registry: 'oui' } : null;
}
