/**
 * FreshTomato `/shell.cgi` command interpreter.
 *
 * The live client runs real router commands (nvram, wl, iptables, /proc reads,
 * busybox coreutils). This evaluator recognises those command shapes — compound
 * `;` / `&&` / `||` chains, `for` / `while` loops, `$(...)` substitution,
 * `$var` expansion, pipelines with grep/cut/awk/sed and redirections — and
 * produces the same output the hardware would, with fluctuating values.
 */
import {
  chanspecsText,
  dfText,
  dnsmasqLeases,
  dmuTemperature,
  freeText,
  ifconfigText,
  iptablesS,
  lsText,
  nslookupText,
  nvramShowText,
  phyTempSense,
  pingText,
  procArp,
  procLoadavg,
  procMeminfo,
  procNetDev,
  procStat,
  procUptime,
  psText,
  resolvConf,
  routeText,
  scanResultsText,
  thermalZone,
  tracerouteText,
  uptimeText,
  wlRssiText,
} from './format';
import type { ShellResult, SimState } from './state';

const VERBOSE = process.env.FTSIM_VERBOSE === '1';

function log(...args: unknown[]): void {
  if (VERBOSE) console.log('[shell]', ...args);
}

// --------------------------------------------------------------- tokenizer

/**
 * Walk the string, tracking quote / $() / paren state and a `for|while|if`
 * keyword depth. `onSep(i, sep)` is called for every top-level separator
 * occurrence; returning true consumes it as a split point.
 */
function walk(
  s: string,
  seps: string[],
  onSep: (index: number, sep: string) => boolean
): void {
  let quote: string | null = null;
  let paren = 0;
  let loop = 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (quote) {
      if (c === quote && s[i - 1] !== '\\') quote = null;
      i++;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      i++;
      continue;
    }
    if (c === '(') {
      paren++;
      i++;
      continue;
    }
    if (c === ')') {
      paren = Math.max(0, paren - 1);
      i++;
      continue;
    }
    if (paren === 0) {
      const kw = s.slice(i).match(/^(for|while|until|if)\b/);
      if (kw) loop++;
      if (/^(done|fi)\b/.test(s.slice(i))) loop = Math.max(0, loop - 1);
      for (const sep of seps) {
        if (s.startsWith(sep, i)) {
          // Don't split the `;` separators inside `for …; do …; done` bodies
          if (sep === ';' && (/^;\s*do\b/.test(s.slice(i)) || /^;\s*done\b/.test(s.slice(i)))) continue;
          if (loop > 0 && sep === ';') continue;
          if (onSep(i, sep)) {
            i += sep.length;
            break;
          }
        }
      }
    }
    i++;
  }
}

/** Split a shell command on top-level separators, respecting quotes/parens/loops. */
function splitTop(s: string, seps: string[]): string[] {
  const parts: string[] = [];
  let start = 0;
  walk(s, seps, (i, sep) => {
    parts.push(s.slice(start, i).trim());
    start = i + sep.length;
    return true;
  });
  parts.push(s.slice(start).trim());
  return parts.filter((p) => p.length > 0);
}

/** Split an && / || chain, recording the operator before each part. */
function splitChain(s: string): { text: string; op: '&&' | '||' | null }[] {
  const parts: { text: string; op: '&&' | '||' | null }[] = [];
  let start = 0;
  let lastOp: '&&' | '||' | null = null;
  walk(s, ['&&', '||'], (i, sep) => {
    parts.push({ text: s.slice(start, i).trim(), op: lastOp });
    lastOp = sep as '&&' | '||';
    start = i + sep.length;
    return true;
  });
  parts.push({ text: s.slice(start).trim(), op: lastOp });
  return parts.filter((p) => p.text.length > 0);
}

/** What a command's redirections ask for: hide the output, or store it in a /tmp file. */
interface Redirect {
  /** `cmd > /dev/null` — stdout is discarded */
  discard: boolean;
  /** `cmd > /tmp/name` (or `>>`) — stdout is written to that virtual file */
  file: string | null;
  append: boolean;
  /** `2>&1` — this evaluator has one stream, so stderr simply stays with stdout */
  mergeStderr: boolean;
}

/**
 * Split redirections (`2>/dev/null`, `>/dev/null`, `2>&1`, `> /tmp/file`, `>>`)
 * off a command, outside quotes, so the command itself can be evaluated and the
 * redirection still honoured — `echo hi > /dev/null` must print nothing.
 */
function parseRedir(s: string): { command: string } & Redirect {
  let out = '';
  let quote: string | null = null;
  let discard = false;
  let file: string | null = null;
  let append = false;
  let mergeStderr = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      out += c;
      if (c === quote && s[i - 1] !== '\\') quote = null;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      out += c;
      continue;
    }
    const cut = s.slice(i).match(/^(\d)?(>>?)\s*(\/dev\/null|\/tmp\/[\w./-]+|&\d)\s*/);
    if (cut) {
      const fd = cut[1] ?? '1';
      const target = cut[3];
      // `2>` / `2>&1` move stderr; this evaluator has no stderr stream, so they do
      // nothing. Only stdout (fd 1, the default) can be hidden or written to a file.
      if (target === '&1') {
        // `2>&1`: stderr is redirected to stdout, and both share one stream here
        mergeStderr = true;
      } else if (fd === '1') {
        if (target === '/dev/null') discard = true;
        else if (target.startsWith('/tmp/')) file = target;
        if (cut[2] === '>>') append = true;
      }
      i += cut[0].length - 1;
      continue;
    }
    out += c;
  }
  return { command: out.trim(), discard, file, append, mergeStderr };
}

/** Strip redirections (`2>/dev/null`, `>/dev/null`, `2>&1`, …) outside quotes. */
function stripRedir(s: string): string {
  return parseRedir(s).command;
}

/** Replace `$var` (not `$(…)`) outside single quotes using env. */
function substVars(s: string, env: Record<string, string>): string {
  let out = '';
  let quote: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote === "'") {
      out += c;
      if (c === "'") quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      out += c;
      continue;
    }
    if (c === '$' && s[i + 1] !== '(') {
      const m = s.slice(i).match(/^\$(\w+)/);
      if (m) {
        out += env[m[1]] ?? m[0];
        i += m[0].length - 1;
        continue;
      }
    }
    out += c;
  }
  return out;
}

function findQuoteEnd(s: string, start: number): number {
  const q = s[start];
  for (let i = start + 1; i < s.length; i++) {
    if (s[i] === q && s[i - 1] !== '\\') return i;
  }
  return s.length - 1;
}

function findParenEnd(s: string, start: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') quote = c;
    else if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return s.length - 1;
}

/** Expand quoted/unquoted word: quotes removed, $VAR and $(…) resolved. */
function expandWord(state: SimState, token: string, env: Record<string, string>): string {
  let out = '';
  let i = 0;
  while (i < token.length) {
    const c = token[i];
    if (c === "'") {
      const end = token.indexOf("'", i + 1);
      out += token.slice(i + 1, end < 0 ? token.length : end);
      i = end < 0 ? token.length : end + 1;
      continue;
    }
    if (c === '"') {
      const end = findQuoteEnd(token, i);
      out += expandWord(state, token.slice(i + 1, end), env);
      i = end + 1;
      continue;
    }
    if (c === '$' && token[i + 1] === '(') {
      const end = findParenEnd(token, i + 1);
      out += evalCommand(state, token.slice(i + 2, end), env).output.trim();
      i = end + 1;
      continue;
    }
    if (c === '$') {
      const m = token.slice(i).match(/^\$(\w+)/);
      if (m) {
        out += env[m[1]] ?? '';
        i += m[0].length;
        continue;
      }
    }
    // Backslashes are preserved (with the character they escape): `echo -e`,
    // `echo` and `printf` decode their own escapes, as busybox does.
    if (c === '\\') {
      if (i + 1 < token.length) out += token.slice(i, i + 2);
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

// ------------------------------------------------------------ pipe filters

/** POSIX BRE (what busybox grep uses by default) → JavaScript RegExp source */
function breToJs(pat: string): string {
  return pat.replace(/\\([+?|(){}])/g, '$1');
}

function applyFilter(state: SimState, input: string, filter: string, env: Record<string, string>): string {
  let m: RegExpMatchArray | null;
  if ((m = filter.match(/^grep\s+(-oE|-E|-i)?\s*(?:(['"])([\s\S]*)\2|(\S+))$/))) {
    const flags = m[1];
    const rawPat = m[3] ?? m[4] ?? '';
    const jsPat = flags === '-oE' || flags === '-E' ? rawPat : breToJs(rawPat);
    if (flags === '-oE') {
      return input
        .split(/\r?\n/)
        .map((line) => (line.match(new RegExp(jsPat, 'g')) ?? []).join('\n'))
        .filter(Boolean)
        .join('\n');
    }
    return input
      .split(/\r?\n/)
      .filter((line) => new RegExp(jsPat).test(line))
      .join('\n');
  }
  if ((m = filter.match(/^cut\s+-d\s*(?:'(.)'|"(.)"|(\S))\s+-f\s*([\d,-]+)$/))) {
    const delim = m[1] ?? m[2] ?? m[3];
    const fields = m[4]
      .split(',')
      .map((part) => part.split('-'))
      .map(([a, b]) => [Number(a) - 1, b === undefined ? Number(a) - 1 : b === '' ? Infinity : Number(b) - 1] as const);
    return input
      .split(/\r?\n/)
      .map((line) =>
        fields
          .flatMap(([from, to]) => line.split(delim).slice(from, to === Infinity ? undefined : to + 1))
          .join(delim)
      )
      .join('\n');
  }
  if ((m = filter.match(/^awk\s+'\{print\s+\$(\d+)\}'$/))) {
    const f = Number(m[1]);
    return input
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/)[f - 1] ?? '')
      .join('\n');
  }
  if ((m = filter.match(/^sed\s+'s\/(.*)\/(.*)\/'$/))) {
    return input.replace(new RegExp(m[1]), m[2]);
  }
  if ((m = filter.match(/^head\s+-n\s+(\d+)$/))) {
    return input.split(/\r?\n/).slice(0, Number(m[1])).join('\n');
  }
  if (/^tail\b/.test(filter)) {
    return input.split(/\r?\n/).slice(-20).join('\n');
  }
  if (/^while\s+read\b/.test(filter)) {
    return evalWhileRead(state, input, filter, env).output;
  }
  return input;
}

// --------------------------------------------------------------- evaluator

function evalPipeline(state: SimState, text: string, env: Record<string, string>): ShellResult {
  // `cat /etc/resolv.conf 2>/dev/null | grep x > /tmp/y`: the redirection belongs to
  // the pipeline as a whole, so it is taken off the line before the stages run.
  const redir = parseRedir(text);
  const stages = splitTop(redir.command, ['|']);
  // `… | while read line; do … ; done` — the loop body may contain its own pipes,
  // so everything from `while` on is passed to the loop as one filter.
  const loopAt = stages.findIndex((st) => /^while\s+read\b/.test(st));
  if (loopAt > 0) {
    const input = runStages(state, stages.slice(0, loopAt), env);
    const filter = stages.slice(loopAt).join(' | ');
    return applyRedir(state, redir, evalWhileRead(state, input.output, filter, env));
  }
  return applyRedir(state, redir, runStages(state, stages, env));
}

function runStages(state: SimState, stages: string[], env: Record<string, string>): ShellResult {
  let result = evalSimpleCommand(state, stripRedir(stages[0]), env);
  for (let i = 1; i < stages.length; i++) {
    const out = applyFilter(state, result.output, stripRedir(stages[i]), env);
    result = { output: out, code: result.code };
  }
  return result;
}

function evalChain(state: SimState, text: string, env: Record<string, string>): ShellResult {
  const parts = splitChain(text);
  if (parts.length === 1) return evalPipeline(state, text, env);
  // Strict left-to-right, same precedence — exactly like a POSIX shell
  let result = evalPipeline(state, parts[0].text, env);
  for (let i = 1; i < parts.length; i++) {
    const { text: t, op } = parts[i];
    if (op === '&&') {
      if (result.code === 0) result = evalPipeline(state, t, env);
    } else {
      if (result.code !== 0) result = evalPipeline(state, t, env);
    }
  }
  return result;
}

function evalStatement(state: SimState, raw: string, env: Record<string, string>): ShellResult {
  // Variables are expanded here; redirections are left in place so the command
  // that runs can honour them (`echo x > /dev/null` prints nothing).
  const t = substVars(raw.trim(), env);
  if (!t) return { output: '', code: 0 };
  return evalChain(state, t, env);
}

/** Store or hide a command's output as its redirections ask. */
function applyRedir(state: SimState, redir: Redirect, result: ShellResult): ShellResult {
  // `nvram show 2>&1 >/dev/null`: stderr was sent to the terminal already, so the
  // size line FreshTomato prints on stderr still reaches the caller.
  if (redir.discard && redir.mergeStderr) {
    const sizeLine = result.output.split(/\r?\n/).find((l) => /^size:\s/.test(l));
    return { output: sizeLine ?? '', code: result.code };
  }
  if (redir.file) {
    if (redir.file === '/tmp/.ftreact_nv') {
      state.tmpFile = redir.append ? state.tmpFile + result.output : result.output;
    } else {
      state.virtualFiles[redir.file] = redir.append ? (state.virtualFiles[redir.file] ?? '') + result.output : result.output;
    }
  }
  return { output: redir.discard || redir.file ? '' : result.output, code: result.code };
}

function evalSimple(state: SimState, text: string, env: Record<string, string>): ShellResult {
  const redir = parseRedir(text);
  return applyRedir(state, redir, evalSimpleCommand(state, redir.command, env));
}

function evalSimpleCommand(state: SimState, text: string, env: Record<string, string>): ShellResult {
  let t = stripRedir(text);
  log('exec:', t);
  if (!t) return { output: '', code: 0 };

  // Unwrap balanced outer parens: ( cmd ) / ( cmd && cmd ) — the inner may be a chain
  while (t.startsWith('(') && findParenEnd(t, 0) === t.length - 1) {
    t = t.slice(1, -1).trim();
  }
  if (/^\S/.test(t) && splitChain(t).length > 1) {
    return evalChain(state, t, env);
  }

  // ---- loops and compound forms -------------------------------------------
  const forLoop = t.match(/^for\s+(\w+)\s+in\s+(.+?);\s*do\s+([\s\S]+?);\s*done$/);
  if (forLoop) {
    const [, v, words, body] = forLoop;
    const list = expandWord(state, words, env).trim().split(/\s+/).filter(Boolean);
    const outs: string[] = [];
    for (const w of list) {
      const r = evalStatement(state, body, { ...env, [v]: w });
      if (r.output) outs.push(r.output);
    }
    return { output: outs.join(''), code: 0 };
  }
  const whileRead = t.match(/^([\s\S]*\S)\s*\|\s*while\s+read\s+(\w+);\s*do\s+([\s\S]+?);\s*done$/);
  if (whileRead) {
    const input = evalPipeline(state, whileRead[1], env).output;
    return evalWhileRead(state, input, `while read ${whileRead[2]}; do ${whileRead[3]}; done`, env);
  }
  if (/^while\s+\/sbin\/iptables\s+-C/.test(t)) {
    // while iptables -C …; do iptables -D …; done  →  clear all matching rules
    const mac = t.match(/--mac-source\s+([0-9A-Fa-f:]{17})/)?.[1]?.toUpperCase();
    if (mac) state.blockedMacs.delete(mac);
    return { output: '', code: 0 };
  }
  const toggle = t.match(
    /^\[\s*\$\(wl\s+-i\s+(\S+)\s+radio[\s\S]*\)\s*-eq\s+1\s*\]\s*&&\s*wl\s+-i\s+\S+\s+radio\s+on\s*\|\|\s*wl\s+-i\s+\S+\s+radio\s+off$/
  );
  if (toggle) {
    const r = evalSimple(state, `wl -i ${toggle[1]} radio`, env);
    return evalSimple(state, `wl -i ${toggle[1]} radio ${r.output.trim() === '1' ? 'on' : 'off'}`, env);
  }
  if (/^\(sleep\s+\d+;\s*reboot\)/.test(t)) {
    state.reboot();
    return { output: '', code: 0 };
  }

  // ---- keyword builtins ----------------------------------------------------
  if (t === 'true') return { output: '', code: 0 };
  if (t === 'false') return { output: '', code: 1 };
  // `:` is the shell's nil command; `: > /tmp/.ftreact_nv` empties the scratch file
  if (t === ':') return { output: '', code: 0 };
  // `echo` with no arguments is valid too — it prints an empty line, never "not found"
  if (/^(?:\/bin\/)?echo$/.test(t)) return { output: '\n', code: 0 };
  const echo = t.match(/^(?:\/bin\/)?echo\s+([\s\S]*)$/);
  if (echo) return evalEcho(state, echo[1], env);
  const printf = t.match(/^(?:\/usr\/bin\/|\/bin\/)?printf\s+([\s\S]+)$/);
  if (printf) return evalPrintf(state, printf[1], env);
  if (/^:\s*>\s*\/tmp\/\.ftreact_nv$/.test(t)) {
    state.tmpFile = '';
    return { output: '', code: 0 };
  }
  if (/^rm\s+-f\s+\/tmp\/\.ftreact_nv$/.test(t)) {
    state.tmpFile = '';
    return { output: '', code: 0 };
  }
  if (/^sleep\s+[\d.]+$/.test(t)) return { output: '', code: 0 };

  // ---- nvram ---------------------------------------------------------------
  const nv = t.match(/^nvram\s+(\S+)(?:\s+([\s\S]*))?$/);
  if (nv) return evalNvram(state, nv[1], nv[2] ?? '', env);

  // ---- cat / head on virtual files -----------------------------------------
  const cat = t.match(/^cat\s+(\S+)/);
  if (cat) {
    const content = readFile(state, cat[1]);
    return { output: content, code: content ? 0 : 1 };
  }
  const head = t.match(/^head\s+-n\s+(\d+)\s+(\S+)/);
  if (head) {
    const content = readFile(state, head[2]);
    return { output: content.split(/\r?\n/).slice(0, Number(head[1])).join('\n'), code: 0 };
  }
  const grepFile = t.match(/^grep\s+(?:(-oE|-E|-i)\s+)?(?:(['"])([\s\S]*)\2|(\S+))\s+(\S+)$/);
  if (grepFile) {
    const content = readFile(state, grepFile[5]);
    const flags = grepFile[1] ?? '';
    const pat = grepFile[3] ?? grepFile[4] ?? '';
    const out = applyFilter(state, content, `grep ${flags} "${pat}"`, env);
    return { output: out, code: out ? 0 : 1 };
  }

  // ---- wl ------------------------------------------------------------------
  const wl = t.match(/^wl\s+-i\s+(\S+)\s+([\s\S]+)$/);
  if (wl) return evalWl(state, wl[1], wl[2].trim());

  // ---- iptables ------------------------------------------------------------
  if (/^(\/usr\/sbin\/|\/sbin\/)?iptables\s/.test(t)) return evalIptables(state, t);

  // ---- misc commands -------------------------------------------------------
  const service = t.match(/^service\s+(\S+)\s*(\S*)$/);
  if (service) return { output: `Done. (${service[1]}${service[2] ? ' ' + service[2] : ''})`, code: 0 };
  if (/^ether-wake\s/.test(t)) {
    const mac = t.match(/([0-9A-Fa-f:]{17})/)?.[1] ?? '??';
    return { output: `Sending wake packet to '${mac}' via 'br0'.`, code: 0 };
  }
  const radio = t.match(/^\/sbin\/radio\s+(on|off|toggle)$/);
  if (radio) {
    for (const r of state.config.radios) {
      const key = `${r.nvramPrefix}_radio`;
      if (radio[1] === 'on') state.nvramSet(key, '1');
      else if (radio[1] === 'off') state.nvramSet(key, '0');
      else state.nvramSet(key, state.nvramGet(key) === '1' ? '0' : '1');
    }
    return { output: `Radio(s) ${radio[1] === 'toggle' ? 'toggled' : radio[1] + 'd'}.`, code: 0 };
  }
  const ping = t.match(/^ping\s+-c\s+(\d+)\s+-W\s+\d+\s+(\S+)$/);
  if (ping) return { output: pingText(state, ping[2], Number(ping[1])), code: 0 };
  const ns = t.match(/^nslookup\s+(\S+)/);
  if (ns) return { output: nslookupText(state, ns[1]), code: 0 };
  const tr = t.match(/^traceroute\s+-n\s+-w\s+\d+\s+-m\s+\d+\s+(\S+)/);
  if (tr) return { output: tracerouteText(state, tr[1]), code: 0 };
  if (/^conntrack\s+-D\s+-s\s+\S+$/.test(t)) return { output: '1 flow entries have been deleted', code: 0 };
  if (/^route\s+-n/.test(t) || t === 'ip route') return { output: routeText(state), code: 0 };
  if (t === 'ifconfig' || t === 'ip addr') return { output: ifconfigText(state), code: 0 };
  if (t === 'uptime') return { output: uptimeText(state), code: 0 };
  if (t === 'free') return { output: freeText(state), code: 0 };
  if (t === 'df') return { output: dfText(), code: 0 };
  if (t === 'ps') return { output: psText(), code: 0 };
  const ls = t.match(/^ls\s*(\S*)$/);
  if (ls) return { output: lsText(ls[1] || '/'), code: 0 };
  if (t === 'reboot' || t === '/sbin/reboot') {
    state.reboot();
    return { output: '', code: 0 };
  }

  return { output: `sh: ${t.split(/\s+/)[0]}: not found`, code: 127 };
}

function evalWhileRead(state: SimState, input: string, loopText: string, env: Record<string, string>): ShellResult {
  const body = loopText.match(/while\s+read\s+(\w+);\s*do\s+([\s\S]+?);\s*done$/);
  if (!body) return { output: '', code: 0 };
  const [, v, rawBody] = body;
  const outs: string[] = [];
  for (const line of input.split(/\r?\n/).filter(Boolean)) {
    // setSsidRadio: wl -i $(echo "$line" | cut -d= -f1 | cut -d_ -f1) radio on|off
    const stmt = rawBody.replace(
      /wl\s+-i\s+\$\(echo\s+"\$line"\s*\|\s*cut\s+-d=\s+-f1\s*\|\s*cut\s+-d_\s+-f1\)/g,
      `wl -i ${line.split('=')[0].split('_')[0]}`
    );
    const r = evalStatement(state, stmt, { ...env, [v]: line });
    if (r.output) outs.push(r.output);
  }
  return { output: outs.join(''), code: 0 };
}

function evalNvram(state: SimState, sub: string, rest: string, env: Record<string, string>): ShellResult {
  if (sub === 'show') return { output: nvramShowText(state), code: 0 };
  if (sub === 'get') {
    const key = expandWord(state, rest.trim(), env);
    const v = state.nvramGet(key);
    return { output: v ?? '', code: v !== undefined ? 0 : 1 };
  }
  if (sub === 'set') {
    const m = rest.trim().match(/^([\w.:/-]+)=([\s\S]*)$/);
    if (!m) return { output: 'nvram set: invalid syntax', code: 1 };
    state.nvramSet(m[1], expandWord(state, m[2].trim(), env));
    return { output: '', code: 0 };
  }
  if (sub === 'unset') {
    state.nvramUnset(rest.trim());
    return { output: '', code: 0 };
  }
  if (sub === 'commit') return { output: 'Done.', code: 0 };
  return { output: 'nvram: applet not found', code: 127 };
}

function evalWl(state: SimState, ifname: string, rest: string): ShellResult {
  const cfg = state.config;
  const radio = cfg.radios.find((r) => r.ifname === ifname || r.nvramPrefix === ifname) ?? cfg.radios[0];
  let m: RegExpMatchArray | null;
  if ((m = rest.match(/^radio\s*(on|off)?$/))) {
    if (m[1]) {
      state.nvramSet(`${radio.nvramPrefix}_radio`, m[1] === 'on' ? '1' : '0');
      return { output: '', code: 0 };
    }
    // Returns 0 when the radio is ON, 1 when OFF (Broadcom convention)
    return { output: state.nvramGet(`${radio.nvramPrefix}_radio`) === '1' ? '0' : '1', code: 0 };
  }
  if (rest === 'chanspecs') return { output: chanspecsText(radio.band), code: 0 };
  if (rest === 'scan') return { output: '', code: 0 };
  if (rest === 'scanresults') return { output: scanResultsText(state), code: 0 };
  if (rest === 'assoclist') {
    const macs = cfg.clients
      .filter((c) => c.wireless && state.clientOnline(c) && (!c.radioPrefix || c.radioPrefix === radio.nvramPrefix))
      .map((c) => `assoclist ${c.mac.toUpperCase()}`);
    return { output: macs.length ? macs.join('\n') + '\n' : '', code: 0 };
  }
  if ((m = rest.match(/^rssi\s+([0-9A-Fa-f:]{17})$/))) {
    return { output: wlRssiText(state, ifname, m[1]), code: 0 };
  }
  if (rest === 'phy_tempsense') return { output: phyTempSense(state, ifname), code: 0 };
  return { output: '', code: 0 };
}

function evalIptables(state: SimState, t: string): ShellResult {
  const mac = t.match(/--mac-source\s+([0-9A-Fa-f:]{17})/i)?.[1]?.toUpperCase();
  if (/iptables\s+-S\s+FORWARD$/.test(t)) return { output: iptablesS(state), code: 0 };
  if (/iptables\s+-C\s+FORWARD/.test(t) && mac) {
    return { output: '', code: state.blockedMacs.has(mac) ? 0 : 1 };
  }
  if (/iptables\s+-I\s+FORWARD/.test(t) && mac) {
    state.blockedMacs.add(mac);
    return { output: '', code: 0 };
  }
  if (/iptables\s+-D\s+FORWARD/.test(t) && mac) {
    state.blockedMacs.delete(mac);
    return { output: '', code: 0 };
  }
  return { output: '', code: 0 };
}

function readFile(state: SimState, path: string): string {
  // Captured/imported files (e.g. /etc/motd, /proc/cpuinfo) take precedence
  const captured = state.config.files[path];
  if (captured !== undefined) return captured;
  // Files written at runtime with `cmd > /tmp/name`
  if (state.virtualFiles[path] !== undefined) return state.virtualFiles[path];
  switch (path) {
    case '/proc/uptime':
      return procUptime(state);
    case '/proc/loadavg':
      return procLoadavg(state);
    case '/proc/stat':
      return procStat(state);
    case '/proc/meminfo':
      return procMeminfo(state);
    case '/proc/net/dev':
      return procNetDev(state);
    case '/proc/net/arp':
      return procArp(state);
    case '/proc/dmu/temperature':
      return dmuTemperature(state);
    case '/sys/class/thermal/thermal_zone0/temp':
      return thermalZone(state);
    case '/var/lib/misc/dnsmasq.leases':
      return dnsmasqLeases(state);
    case '/etc/resolv.conf':
      return resolvConf(state);
    case '/proc/sys/net/netfilter/nf_conntrack_count':
    case '/proc/sys/net/ipv4/netfilter/ip_conntrack_count':
      return '37\n';
    case '/proc/cpuinfo':
      return (
        'processor\t: 0\n' +
        'model name\t: ARMv7 Processor rev 0 (v7l)\n' +
        'BogoMIPS\t: 1599.18\n' +
        'Features\t: half thumb fastmult vfp edsp neon vfpv3 tls vfpv4\n' +
        'CPU implementer\t: 0x41\n' +
        'CPU architecture: 7\n' +
        'CPU variant\t: 0x0\n' +
        'CPU part\t: 0xd03\n' +
        'CPU revision\t: 0\n\n' +
        'processor\t: 1\n' +
        'model name\t: ARMv7 Processor rev 0 (v7l)\n' +
        'BogoMIPS\t: 1599.18\n\n' +
        'Hardware\t: Broadcom\n' +
        'Revision\t: 0000\n' +
        'Serial\t\t: 0000000000000000\n'
      );
    case '/proc/gpio':
      return ' 0- 3: 802.11an  LED\n 4- 7: 802.11bgn LED\n   14: WPS button\n   15: Reset button\n';
    case '/tmp/.ftreact_nv':
      return state.tmpFile;
    default:
      return '';
  }
}

/** Evaluate one command string (used for top level and `$(…)`). */
export function evalCommand(state: SimState, command: string, env: Record<string, string> = {}): ShellResult {
  const stmts = splitTop(command, [';']).map((s) => s.trim()).filter(Boolean);
  const outs: string[] = [];
  let code = 0;
  for (const s of stmts) {
    const r = evalStatement(state, s, env);
    if (r.output) outs.push(r.output);
    code = r.code;
  }
  // Each command's output ends with its own newline; joining without separators is
  // then safe, and the next command cannot be glued onto the previous last line.
  return { output: outs.map((o) => (o.endsWith('\n') ? o : `${o}\n`)).join(''), code };
}

// ------------------------------------------------------------- echo / printf

/**
 * busybox `echo`: options -n (no trailing newline), -e / -E (escapes on or off;
 * busybox enables them by default), then the arguments joined by single spaces.
 * `echo` on its own prints an empty line. Nothing here can ever be "not found".
 */
function evalEcho(state: SimState, args: string, env: Record<string, string>): ShellResult {
  const { newline, escapes, rest } = echoOptions(args);
  let text = splitArgs(state, rest, env).join(' ');
  let stopped = false;
  if (escapes) {
    const decoded = decodeEscapes(text, true);
    text = decoded.text;
    stopped = decoded.stopped;
  }
  // `echo` with no words prints one empty line; `\c` suppresses everything after it.
  if (stopped) return { output: text, code: 0 };
  return { output: newline ? `${text}\n` : text, code: 0 };
}

/** Parse leading -n/-e/-E flags; -e followed by -n is treated as one flag group. */
function echoOptions(args: string): { newline: boolean; escapes: boolean; rest: string } {
  let rest = args.replace(/^\s+/, '');
  let newline = true;
  let escapes = true;
  for (;;) {
    const m = rest.match(/^-([neE]+)(?=\s|$)/);
    if (!m) break;
    for (const f of m[1]) {
      if (f === 'n') newline = false;
      else if (f === 'e') escapes = true;
      else escapes = false;
    }
    rest = rest.slice(m[0].length).replace(/^\s+/, '');
  }
  return { newline, escapes, rest };
}

/**
 * busybox echo escapes: \a \b \c \f \n \r \t \v \\ \0NNN (octal, up to 3 digits)
 * \xHH. `\c` stops all output (`stopped` is true).
 */
function decodeEscapes(text: string, allowStop: boolean): { text: string; stopped: boolean } {
  const simple: Record<string, string> = {
    a: '\x07',
    b: '\b',
    f: '\f',
    n: '\n',
    r: '\r',
    t: '\t',
    v: '\v',
    '\\': '\\',
  };
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '\\' || i === text.length - 1) {
      out += text[i];
      continue;
    }
    const next = text[++i];
    if (next in simple) {
      out += simple[next];
      continue;
    }
    if (next === 'c' && allowStop) return { text: out, stopped: true };
    if (next === '0') {
      const digits = (text.slice(i + 1).match(/^[0-7]{1,3}/) ?? [''])[0];
      out += digits ? String.fromCharCode(parseInt(digits, 8) & 0xff) : '\0';
      i += digits.length;
      continue;
    }
    if (next === 'x') {
      const hex = (text.slice(i + 1).match(/^[0-9a-fA-F]{1,2}/) ?? [''])[0];
      if (hex) {
        out += String.fromCharCode(parseInt(hex, 16));
        i += hex.length;
      } else {
        out += '\\x';
      }
      continue;
    }
    out += `\\${next}`;
  }
  return { text: out, stopped: false };
}

/**
 * busybox `printf FORMAT [ARG…]`: backslash escapes in the format, %s %b %c %d
 * %i %u %x %X %o %%, flags/width/precision, and the format is reused while
 * arguments remain. FreshTomato's own scripts rely on this, so a bare `printf`
 * must not fall through to "not found".
 */
function evalPrintf(state: SimState, args: string, env: Record<string, string>): ShellResult {
  const words = splitArgs(state, args, env);
  if (!words.length) return { output: '', code: 0 };
  const [format, ...values] = words;
  let out = '';
  let used = 0;
  const hasConversion = /%[-+ 0#]*\d*(?:\.\d+)?[sdixXuocb]/.test(format);

  const renderOnce = (): boolean => {
    for (let i = 0; i < format.length; i++) {
      const c = format[i];
      if (c === '\\') {
        const esc = format.slice(i).match(/^\\(0[0-7]{1,3}|x[0-9a-fA-F]{1,2}|.)/);
        if (!esc) {
          out += '\\';
          continue;
        }
        out += decodeEscapes(`\\${esc[1]}`, false).text;
        i += esc[0].length - 1;
        continue;
      }
      if (c !== '%') {
        out += c;
        continue;
      }
      const spec = format.slice(i).match(/^%([-+ 0#]*)(\d*)(?:\.(\d+))?([sdixXuocb%])/);
      if (!spec) {
        out += '%';
        continue;
      }
      i += spec[0].length - 1;
      if (spec[4] === '%') {
        out += '%';
        continue;
      }
      out += formatValue(spec[1], Number(spec[2]) || 0, spec[3] === undefined ? null : Number(spec[3]), spec[4], values[used++] ?? '');
    }
    return used < values.length;
  };

  // POSIX: the format is reused while arguments remain; one pass with no conversions.
  do {
    if (!renderOnce()) break;
  } while (hasConversion && used < values.length);
  return { output: out, code: 0 };
}

function formatValue(flags: string, width: number, precision: number | null, conv: string, arg: string): string {
  let text: string;
  switch (conv) {
    case 's':
      text = precision === null ? arg : arg.slice(0, precision);
      break;
    case 'b':
      text = decodeEscapes(arg, false).text;
      break;
    case 'c':
      text = arg.slice(0, 1) || '\0';
      break;
    case 'x':
      text = (Math.trunc(Number(arg) || 0) >>> 0).toString(16);
      break;
    case 'X':
      text = (Math.trunc(Number(arg) || 0) >>> 0).toString(16).toUpperCase();
      break;
    case 'o':
      text = (Math.trunc(Number(arg) || 0) >>> 0).toString(8);
      break;
    default:
      text = String(Math.trunc(Number(arg) || 0));
  }
  const numeric = 'dixXuob'.includes(conv);
  if (numeric && precision !== null && text.length < precision) text = '0'.repeat(precision - text.length) + text;
  if (numeric && flags.includes('+') && !text.startsWith('-') && Number(arg) >= 0) text = `+${text}`;
  if (width > text.length) {
    const pad = flags.includes('0') && !flags.includes('-') && numeric ? '0' : ' ';
    const fill = pad.repeat(width - text.length);
    text = flags.includes('-') ? text + fill : fill + text;
  }
  return text;
}

/**
 * Split an argument list into words, keeping quotes intact so a quoted format such
 * as "a=%s b=%d\n" stays one word; each word is then expanded by expandWord.
 */
function splitArgs(state: SimState, args: string, env: Record<string, string>): string[] {
  const words: string[] = [];
  let cur = '';
  let quote: string | null = null;
  let started = false;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (quote) {
      cur += c;
      if (c === quote && args[i - 1] !== '\\') quote = null;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      cur += c;
      started = true;
      continue;
    }
    if (/\s/.test(c)) {
      if (started) {
        words.push(cur);
        cur = '';
        started = false;
      }
      continue;
    }
    cur += c;
    started = true;
  }
  if (started) words.push(cur);
  return words.map((w) => expandWord(state, w, env));
}

/** Entry point used by the /shell.cgi handler. */
export async function runShell(state: SimState, command: string): Promise<ShellResult> {
  // R6400 quirk: commands beyond the limit get an empty reply
  const max = state.config.quirks.maxShellLength;
  if (max > 0 && command.length > max) {
    log('dropped (over maxShellLength):', command.slice(0, 60));
    return { output: '', code: 0 };
  }

  // Pace real scan sweeps a little (scaled by quirks.scanDelayScale)
  const scan = command.match(
    /^wl\s+-i\s+(\S+)\s+scan\s*>[\s\S]*?;\s*sleep\s+(\d+);\s*wl\s+-i\s+\S+\s+scanresults/
  );
  if (scan) {
    const waitMs = Number(scan[2]) * 1000 * (state.config.quirks.scanDelayScale ?? 1);
    await new Promise((r) => setTimeout(r, Math.min(3000, waitMs)));
  }

  return evalCommand(state, command);
}
