/**
 * Dynamic DNS client values, built the same way the router's basic-ddns page builds them
 * (freshtomato-arm release/src-rt-7.x.main/src/router/www/basic-ddns.asp, 2024.3):
 *
 *   provider<user:password<hostname<wildcard<mx<backupmx<custom-url-or-token
 *
 * Every slot is always present, empty when the provider does not use it. The provider
 * flags decide which fields the form shows:
 *   u/p  username + password     h  hostname     t  domain (top-level host)
 *   w    wildcard (0/1)          m  MX           b  backup MX (0/1)
 *   c    custom update URL       n  token
 *
 * Only providers whose fields are plain user/password/host/token are offered. Cloudflare
 * (needs a zone ID) and OpenDNS (needs network selection) are left out on purpose.
 */

export interface DdnsProvider {
  code: string;
  label: string;
  flags: string;
  userLabel?: string;
  hostLabel?: string;
  tokenLabel?: string;
}

export const DDNS_PROVIDERS: DdnsProvider[] = [
  { code: 'dyndns', label: 'DynDNS (https) - Dynamic', flags: 'uhwmbs', hostLabel: 'Hostname' },
  { code: 'dyndns-static', label: 'DynDNS (https) - Static', flags: 'uhwmbs', hostLabel: 'Hostname' },
  { code: 'noip', label: 'No-IP.com (https)', flags: 'uh', userLabel: 'Email address', hostLabel: 'Hostname / group' },
  { code: 'duckdns', label: 'Duck DNS (https)', flags: 'tn', hostLabel: 'Domain', tokenLabel: 'Token' },
  { code: 'afraid', label: 'FreeDNS (https)', flags: 'n', tokenLabel: 'DDNS key' },
  { code: 'namecheap', label: 'namecheap (https)', flags: 'ut', userLabel: 'Host name', hostLabel: 'Domain' },
  { code: 'easydns', label: 'easyDNS (https)', flags: 'uhwm', hostLabel: 'Hostname' },
  { code: 'changeip', label: 'ChangeIP (https)', flags: 'uh', userLabel: 'Email address', hostLabel: 'Hostname' },
  { code: 'zoneedit', label: 'ZoneEdit (https)', flags: 'uh', hostLabel: 'Hostname' },
  { code: 'custom', label: 'Custom URL', flags: 'c' },
];

export interface DdnsFields {
  provider: string;
  username: string;
  password: string;
  host: string;
  wildcard: boolean;
  mx: string;
  backupMx: boolean;
  custom: string;
  token: string;
}

export const EMPTY_DDNS: DdnsFields = {
  provider: '',
  username: '',
  password: '',
  host: '',
  wildcard: false,
  mx: '',
  backupMx: false,
  custom: '',
  token: '',
};

export function ddnsProvider(code: string): DdnsProvider | undefined {
  return DDNS_PROVIDERS.find((p) => p.code === code);
}

/** Which fields a provider uses. */
export function ddnsFieldsFor(code: string) {
  const flags = ddnsProvider(code)?.flags ?? '';
  return {
    auth: flags.includes('u') || flags.includes('p'),
    host: flags.includes('h') || flags.includes('t'),
    wildcard: flags.includes('w'),
    mx: flags.includes('m'),
    backupMx: flags.includes('b'),
    custom: flags.includes('c'),
    token: flags.includes('n'),
  };
}

/** Rejects characters that would break the "<" / ":" delimited format. */
export function ddnsFieldError(value: string): string | null {
  if (/[<>\r\n]/.test(value)) return 'must not contain <, > or line breaks';
  return null;
}

/** Builds the NVRAM value for ddnsxN. An empty provider disables the client. */
export function buildDdnsValue(f: DdnsFields): string {
  if (!f.provider) return '';
  const use = ddnsFieldsFor(f.provider);
  const userPass = use.auth ? `${f.username}:${f.password}` : '';
  const host = use.host ? f.host : '';
  const wild = use.wildcard ? (f.wildcard ? '1' : '0') : '';
  const mx = use.mx ? f.mx : '';
  const bmx = use.backupMx ? (f.backupMx ? '1' : '0') : '';
  const last = use.custom ? f.custom : use.token ? f.token : '';
  return [f.provider, userPass, host, wild, mx, bmx, last].join('<');
}

/** Reads a stored ddnsxN value back into form fields. Unknown providers still round-trip. */
export function parseDdnsValue(raw: string): DdnsFields {
  if (!raw) return { ...EMPTY_DDNS };
  const [provider = '', userPass = '', host = '', wild = '', mx = '', bmx = '', last = ''] = raw.split('<');
  const sep = userPass.indexOf(':');
  const use = ddnsFieldsFor(provider);
  return {
    provider,
    username: sep >= 0 ? userPass.slice(0, sep) : userPass,
    password: sep >= 0 ? userPass.slice(sep + 1) : '',
    host,
    wildcard: wild === '1',
    mx,
    backupMx: bmx === '1',
    custom: use.custom ? last : '',
    token: use.token ? last : '',
  };
}
