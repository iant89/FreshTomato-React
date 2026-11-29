/**
 * Parser for raw `nvram show` output.
 *
 * `nvram show` prints one `key=value` per line, but values can span several lines
 * (scripts, certificates, radio calibration). Continuation lines are printed as-is, so a
 * script line such as `STATUS=$?` is indistinguishable from a real key by text alone.
 * This parser reconstructs multi-line values and flags anything ambiguous instead of
 * guessing silently. `size: N bytes (M left)` (stderr when 2>&1 is used) is extracted.
 */
import { findNvramSpec, highRiskReason, isSecretKey, protectedReason, type NvramKeySpec } from './nvram-schema';

const KEY_LINE = /^([A-Za-z0-9_.:/-]+)=(.*)$/;
const SIZE_LINE = /^size:\s*(\d+)\s*bytes\s*\((\d+)\s*left\)/i;

export type NvramEntryFlag = 'registry' | 'invalid' | 'protected' | 'highRisk' | 'multiline' | 'secret' | 'typo' | 'suspect';

export interface NvramEntry {
  key: string;
  value: string;
  /** Registry spec when the UI is allowed to write this key */
  spec?: NvramKeySpec;
  /** Validator message when a registry key holds a value the UI would refuse */
  invalid?: string;
  protectedReason?: string;
  highRiskReason?: string;
  multiline: boolean;
  secret: boolean;
  /** Looks like a mistyped wl<N>_ key (e.g. "w10_mode") */
  typo: boolean;
  /**
   * Shown as a key but probably a line inside the previous key's multi-line value
   * (e.g. "STATUS=$?" inside a script). Its text is also included in `parent`'s value.
   */
  suspectOf?: string;
  flags: NvramEntryFlag[];
}

export interface NvramShowResult {
  entries: NvramEntry[];
  byKey: Map<string, NvramEntry>;
  usedBytes: number | null;
  freeBytes: number | null;
  counts: Record<NvramEntryFlag | 'total', number>;
  osVersion: string | null;
  model: string | null;
}

/**
 * Inside a multi-line value, a key-looking line is treated as script text when all its letters
 * are upper case (shell variables like STATUS=$?). FreshTomato keys are lower or mixed case
 * (e.g. NC_Verbosity, DSCP_fix_enable). A lower-case shell assignment inside a script cannot be
 * told apart from a real key by text alone; use `nvram get <key>` to confirm such cases.
 */
function looksLikeScriptLine(key: string): boolean {
  const letters = key.replace(/[^A-Za-z]/g, '');
  return letters.length > 0 && letters === letters.toUpperCase();
}

export function parseNvramShow(output: string): NvramShowResult {
  const lines = output.replace(/\s+$/, '').split(/\r?\n/);
  const raw: { key: string; value: string; multiline: boolean; suspectOf?: string }[] = [];
  let usedBytes: number | null = null;
  let freeBytes: number | null = null;
  let current: (typeof raw)[number] | null = null;

  for (const line of lines) {
    const size = line.match(SIZE_LINE);
    if (size) {
      usedBytes = Number(size[1]);
      freeBytes = Number(size[2]);
      continue;
    }
    const m = line.match(KEY_LINE);
    const insideMultiline = current?.multiline ?? false;
    if (m && !(insideMultiline && looksLikeScriptLine(m[1]))) {
      current = { key: m[1], value: m[2], multiline: false };
      raw.push(current);
      continue;
    }
    if (!current) continue; // text before the first key
    // Continuation of the previous value
    current.value += `\n${line}`;
    current.multiline = true;
    if (m) raw.push({ key: m[1], value: m[2], multiline: false, suspectOf: current.key });
  }

  const entries: NvramEntry[] = [];
  const byKey = new Map<string, NvramEntry>();
  const counts: NvramShowResult['counts'] = {
    total: 0,
    registry: 0,
    invalid: 0,
    protected: 0,
    highRisk: 0,
    multiline: 0,
    secret: 0,
    typo: 0,
    suspect: 0,
  };

  for (const r of raw) {
    const spec = r.suspectOf ? undefined : findNvramSpec(r.key);
    const invalid = spec && r.value !== '' ? spec.validate(r.value) ?? undefined : undefined;
    const prot = r.suspectOf ? null : protectedReason(r.key);
    const high = r.suspectOf ? null : highRiskReason(r.key);
    const e: NvramEntry = {
      key: r.key,
      value: r.value,
      spec,
      invalid,
      protectedReason: prot ?? undefined,
      highRiskReason: high ?? undefined,
      multiline: r.multiline,
      secret: isSecretKey(r.key),
      typo: !r.suspectOf && /^w\d+_/.test(r.key),
      suspectOf: r.suspectOf,
      flags: [],
    };
    if (e.spec) e.flags.push('registry');
    if (e.invalid) e.flags.push('invalid');
    if (e.protectedReason) e.flags.push('protected');
    if (e.highRiskReason) e.flags.push('highRisk');
    if (e.multiline) e.flags.push('multiline');
    if (e.secret) e.flags.push('secret');
    if (e.typo) e.flags.push('typo');
    if (e.suspectOf) e.flags.push('suspect');
    for (const f of e.flags) counts[f]++;
    if (!e.suspectOf) counts.total++;
    entries.push(e);
    if (!e.suspectOf) byKey.set(e.key, e);
  }

  entries.sort((a, b) => a.key.localeCompare(b.key));
  return {
    entries,
    byKey,
    usedBytes,
    freeBytes,
    counts,
    osVersion: byKey.get('os_version')?.value ?? null,
    model: byKey.get('t_model_name')?.value ?? byKey.get('model')?.value ?? null,
  };
}

/** Raw console text with secret values replaced, for display. */
export function maskNvramShow(output: string): string {
  const result = parseNvramShow(output);
  const secretKeys = new Set(result.entries.filter((e) => e.secret && !e.suspectOf && e.value).map((e) => e.key));
  return output
    .split(/\r?\n/)
    .map((line) => {
      const m = line.match(KEY_LINE);
      return m && secretKeys.has(m[1]) ? `${m[1]}=••••••••` : line;
    })
    .join('\n');
}
