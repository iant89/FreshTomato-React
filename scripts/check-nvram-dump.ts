/**
 * Checks a router's `nvram show` output against the NVRAM registry. Uses the same parser as
 * the Diagnostics → NVRAM tool. Secret values are never printed.
 *   ssh root@router 'nvram show' > nvram.txt
 *   npx tsx scripts/check-nvram-dump.ts nvram.txt
 */
import { readFileSync } from 'node:fs';
import { parseNvramShow } from '../src/lib/nvram-inspect';
import { NVRAM_SCHEMA, displayNvramValue } from '../src/lib/nvram-schema';

const file = process.argv[2];
if (!file) {
  console.error('usage: npx tsx scripts/check-nvram-dump.ts <nvram-show.txt>');
  process.exit(2);
}
const r = parseNvramShow(readFileSync(file, 'utf8'));
const keys = [...r.byKey.keys()];

console.log(`${file}: ${r.counts.total} keys`);
console.log(`firmware: ${r.osVersion ?? '?'}   model: ${r.model ?? '?'}`);
if (r.usedBytes != null) console.log(`nvram used: ${r.usedBytes} bytes, ${r.freeBytes} free`);

console.log('\nRegistry keys (what this UI may write):');
for (const spec of NVRAM_SCHEMA) {
  const found = keys.filter((k) => spec.pattern.test(k));
  if (!found.length) {
    console.log(`  MISSING  ${spec.name.padEnd(22)} ${spec.onlyIfPresent ? '(feature absent on this build; UI hides it)' : ''}`);
    continue;
  }
  for (const k of found) {
    const e = r.byKey.get(k)!;
    console.log(`  ${e.invalid ? 'INVALID' : 'ok     '}  ${k.padEnd(22)} ${displayNvramValue(k, e.value).split('\n')[0].slice(0, 48)}${e.invalid ? `   <- ${e.invalid}` : ''}`);
  }
}

const list = (f: (e: (typeof r.entries)[number]) => boolean) => r.entries.filter(f).map((e) => e.key);
console.log(`\nProtected hardware/boot keys present (never written): ${r.counts.protected}`);
console.log(`Multi-line values (a plain 'nvram show' backup can't restore these): ${list((e) => e.multiline).join(', ') || 'none'}`);
const suspects = r.entries.filter((e) => e.suspectOf);
if (suspects.length) console.log(`Script lines that look like keys (not real keys): ${suspects.map((e) => `${e.key} (in ${e.suspectOf})`).join(', ')}`);
const typos = list((e) => e.typo);
if (typos.length) console.log(`Possible typo keys (look like wl<N>_ but are not read by the firmware): ${typos.join(', ')}`);
