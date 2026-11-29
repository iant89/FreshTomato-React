/** Generates docs/NVRAM-KEYS.md from src/lib/nvram-schema.ts.   npx tsx scripts/gen-nvram-doc.ts */
import { writeFileSync, mkdirSync } from 'node:fs';
import { HIGH_RISK_RESTORE_PATTERNS, NVRAM_SCHEMA, PROTECTED_KEY_PATTERNS } from '../src/lib/nvram-schema';

const esc = (s: string) => s.replace(/\|/g, '\\|');
const out: string[] = [];
out.push('# NVRAM keys written by this UI', '');
out.push('Generated from `src/lib/nvram-schema.ts` — do not edit by hand (`npx tsx scripts/gen-nvram-doc.ts`).', '');
out.push('Every write goes through `FreshTomatoClient.setNvram()`, which:', '');
out.push('1. refuses keys that are not listed here, and keys matching the protected patterns below;');
out.push('2. validates each value with the rule shown in **Allowed values**;');
out.push('3. sends `_commit=0` so nothing reaches flash until you press **Commit**;');
out.push('4. reads every key back with `nvram get` and fails loudly if the router stored something different.', '');
out.push('**Verified** = key name and validation confirmed against the Tomato httpd source (`router/httpd/tomato.c`, `nvset_list`, ARM tree). ' +
  '**No** = FreshTomato-era key not found in that table; written with `nvram set` over the shell and always read back. Confirm these on your firmware before relying on them.', '');
out.push('`<N>` is the radio unit: `wl0` = first radio, `wl1` = second, `wl0.1` = first virtual (guest) network on radio 0.', '');
out.push('| Key | Meaning | Allowed values | Risk | What a bad value does | Restarts | Path | Verified |');
out.push('|---|---|---|---|---|---|---|---|');
for (const s of NVRAM_SCHEMA) {
  const allowed = s.values ? Object.entries(s.values).map(([k, v]) => `\`${k}\` ${v}`).join('<br>') : s.format;
  out.push(`| \`${s.name}\`${s.secret ? ' 🔒' : ''} | **${s.label}**. ${esc(s.description)} | ${esc(allowed)} | ${s.risk} | ${esc(s.impact)} | ${s.service ?? '—'} | ${s.path} | ${s.verified ? 'Yes' : '**No**'} |`);
}
out.push('', '🔒 = secret; never shown in logs, toasts or restore previews.', '');
out.push('## Protected keys — never written', '', 'Not even by Restore. These describe hardware, bootloader and radio calibration; wrong values can stop the router from booting.', '');
out.push('| Pattern | Why |', '|---|---|');
for (const p of PROTECTED_KEY_PATTERNS) out.push(`| \`${esc(p.pattern.source)}\` | ${p.reason} |`);
out.push('', '## Restore: needs explicit opt-in', '', 'Device-specific; a mismatch usually means a lock-out fixable only with a factory reset.', '');
out.push('| Pattern | Why |', '|---|---|');
for (const p of HIGH_RISK_RESTORE_PATTERNS) out.push(`| \`${esc(p.pattern.source)}\` | ${p.reason} |`);
out.push('', '## Read-only keys used for display', '');
out.push('`wan_iface`, `wan_ifname`, `wan_gateway_get`, `wan_get_dns`, `wl<N>_ifname`, `wl<N>_nband`, `dhcp_start`, `dhcp_num`, `dhcpd_static`, `t_model_name`, `model`, `router_name`, `os_version`, `os_date`, `lan_hwaddr`, `et0macaddr`, `lan_ipaddr`, `lan_netmask`.', '');
out.push('## Other tomato.cgi parameters', '');
out.push('| Parameter | Meaning |', '|---|---|');
out.push('| `_http_id` | Anti-CSRF token, auto-detected from `/admin-access.asp` |');
out.push('| `_commit` | `1` (default) commits to flash after saving; this UI always sends `0` and commits explicitly via `nvram commit` |');
out.push('| `_service` | Service to restart after saving, e.g. `wireless-restart`, `wan-restart`, `dnsmasq-restart`, `restrict-restart`, `net-restart` |');
mkdirSync('docs', { recursive: true });
writeFileSync('docs/NVRAM-KEYS.md', out.join('\n') + '\n');
console.log(`wrote docs/NVRAM-KEYS.md (${NVRAM_SCHEMA.length} keys)`);
