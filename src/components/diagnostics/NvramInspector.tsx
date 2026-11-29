import { useMemo, useState } from 'react';
import { ChevronRight, Copy, Database, Eye, EyeOff, Lock, Play, Search, ShieldAlert, TriangleAlert } from 'lucide-react';
import { maskNvramShow, parseNvramShow, type NvramEntry, type NvramShowResult } from '../../lib/nvram-inspect';
import { useAction, useRouter } from '../../hooks/useRouter';
import { formatBytes } from '../../services/format';
import { Badge } from '../common/Badge';
import { Button } from '../common/Button';
import { Callout, Card, CardHead } from '../common/Card';
import { Segmented } from '../common/Field';
import { Meter } from '../common/Meter';
import { EmptyState } from '../common/States';

type Filter = 'all' | 'registry' | 'protected' | 'multiline' | 'secret' | 'issues';
const PAGE = 150;

export function NvramInspector() {
  const { service } = useRouter();
  const [raw, setRaw] = useState<string | null>(null);
  const [readAt, setReadAt] = useState<number | null>(null);
  const [view, setView] = useState<'parsed' | 'console'>('parsed');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [showSecrets, setShowSecrets] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [copied, setCopied] = useState(false);

  const [read, reading] = useAction(async () => {
    const res = await service.runDiagnostic('nvram');
    if (res) {
      setRaw(res.output);
      setReadAt(Date.now());
      setLimit(PAGE);
    }
  });

  const parsed: NvramShowResult | null = useMemo(() => (raw ? parseNvramShow(raw) : null), [raw]);

  const filtered = useMemo(() => {
    if (!parsed) return [];
    const q = query.trim().toLowerCase();
    return parsed.entries.filter((e) => {
      if (filter === 'registry' && !e.spec) return false;
      if (filter === 'protected' && !e.protectedReason) return false;
      if (filter === 'multiline' && !e.multiline) return false;
      if (filter === 'secret' && !e.secret) return false;
      if (filter === 'issues' && !(e.invalid || e.typo || e.suspectOf)) return false;
      if (!q) return true;
      if (e.key.toLowerCase().includes(q)) return true;
      if (e.spec?.label.toLowerCase().includes(q)) return true;
      return !e.secret && e.value.toLowerCase().includes(q);
    });
  }, [parsed, query, filter]);

  const issues = parsed ? parsed.entries.filter((e) => e.invalid || e.typo || e.suspectOf) : [];
  const total = parsed && parsed.usedBytes != null && parsed.freeBytes != null ? parsed.usedBytes + parsed.freeBytes : null;
  const consoleText = raw ? (showSecrets ? raw : maskNvramShow(raw)) : '';

  return (
    <Card>
      <CardHead
        title="NVRAM"
        desc={
          <>
            Runs <span className="mono">nvram show</span> on the router and parses every setting. Read-only.
          </>
        }
        actions={
          <Button variant={raw ? 'default' : 'primary'} icon={<Play size={15} />} loading={reading} loadingText="Reading NVRAM…" onClick={() => void read()}>
            {raw ? 'Read again' : 'Read NVRAM'}
          </Button>
        }
      />

      {!parsed ? (
        <EmptyState icon={<Database size={22} />} title={reading ? 'Reading NVRAM…' : 'NVRAM not loaded'}>
          {reading ? 'This takes a few seconds.' : 'Read the router’s NVRAM to inspect every setting, what it means and how it’s protected.'}
        </EmptyState>
      ) : (
        <div className="stack">
          {/* Summary */}
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 12 }}>
            <Stat label="Settings" value={parsed.counts.total.toLocaleString()} />
            <Stat label="Managed by this UI" value={String(parsed.counts.registry)} />
            <Stat label="Protected" value={String(parsed.counts.protected)} />
            <Stat label="Multi-line" value={String(parsed.counts.multiline)} />
            <Stat label="Issues" value={String(issues.length)} tone={issues.length ? 'warning' : undefined} />
          </div>
          {total ? (
            <div>
              <div className="flex justify-between muted" style={{ fontSize: 13, marginBottom: 6 }}>
                <span>
                  NVRAM used{parsed.model ? ` · ${parsed.model}` : ''}
                  {parsed.osVersion ? ` · ${parsed.osVersion}` : ''}
                </span>
                <span className="num">
                  {formatBytes(parsed.usedBytes!)} of {formatBytes(total)}
                </span>
              </div>
              <Meter value={(parsed.usedBytes! / total) * 100} label="NVRAM used" warnAt={80} dangerAt={92} />
            </div>
          ) : null}
          {readAt && <p className="faint" style={{ fontSize: 12.5 }}>Read at {new Date(readAt).toLocaleTimeString()}</p>}

          {/* Issues */}
          {issues.length > 0 && (
            <Callout tone="warning" icon={<TriangleAlert size={16} />}>
              <strong>{issues.length} thing{issues.length === 1 ? '' : 's'} to look at</strong>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {issues.map((e) => (
                  <li key={`${e.key}-${e.suspectOf ?? ''}`}>
                    <span className="mono">{e.key}</span>{' '}
                    {e.invalid
                      ? `holds a value this UI would refuse: ${e.invalid}.`
                      : e.typo
                        ? `looks like a mistyped ${e.key.replace(/^w1(\d+)_/, 'wl$1_')} (digit 1 instead of letter l); the firmware doesn’t read it.`
                        : `is a line inside the multi-line value of ${e.suspectOf}, not a real key.`}
                  </li>
                ))}
              </ul>
            </Callout>
          )}

          {/* Toolbar */}
          <div className="flex items-center justify-between gap-12 wrap">
            <Segmented
              label="View"
              value={view}
              onChange={setView}
              options={[
                { value: 'parsed', label: 'Parsed' },
                { value: 'console', label: 'Console' },
              ]}
            />
            <Button size="sm" variant="ghost" icon={showSecrets ? <EyeOff size={15} /> : <Eye size={15} />} aria-pressed={showSecrets} onClick={() => setShowSecrets((v) => !v)}>
              {showSecrets ? 'Hide secret values' : 'Show secret values'}
            </Button>
          </div>

          {view === 'console' ? (
            <div style={{ position: 'relative' }}>
              <pre className="terminal" style={{ maxHeight: 560 }} aria-label="nvram show output">
                <span className="terminal-cmd">nvram show</span>
                {'\n'}
                {consoleText}
              </pre>
              <button
                type="button"
                className="icon-btn"
                style={{ position: 'absolute', top: 4, right: 4 }}
                aria-label="Copy output"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(consoleText);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  } catch {
                    /* clipboard unavailable */
                  }
                }}
              >
                {copied ? <span style={{ fontSize: 12 }}>Copied</span> : <Copy size={16} />}
              </button>
            </div>
          ) : (
            <>
              <div className="search">
                <Search size={17} aria-hidden />
                <input
                  className="input"
                  type="search"
                  placeholder="Search keys or values…"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setLimit(PAGE);
                  }}
                  aria-label="Search NVRAM"
                  autoCapitalize="off"
                  spellCheck={false}
                />
              </div>
              <div className="chips" role="group" aria-label="Filter NVRAM keys">
                {(
                  [
                    ['all', 'All', parsed.counts.total],
                    ['registry', 'Managed by this UI', parsed.counts.registry],
                    ['protected', 'Protected', parsed.counts.protected],
                    ['multiline', 'Multi-line', parsed.counts.multiline],
                    ['secret', 'Secrets', parsed.counts.secret],
                    ['issues', 'Issues', issues.length],
                  ] as const
                ).map(([id, label, n]) => (
                  <button
                    key={id}
                    type="button"
                    className="chip"
                    aria-pressed={filter === id}
                    onClick={() => {
                      setFilter(id);
                      setLimit(PAGE);
                    }}
                  >
                    {label} <span className="chip-count num">{n}</span>
                  </button>
                ))}
              </div>

              {filtered.length === 0 ? (
                <EmptyState icon={<Search size={22} />} title="No matching keys" />
              ) : (
                <div className="card card--flush" style={{ background: 'var(--bg)' }}>
                  <ul className="list" style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label="NVRAM keys">
                    {filtered.slice(0, limit).map((e) => (
                      <NvramRow key={`${e.key}-${e.suspectOf ?? ''}`} entry={e} showSecrets={showSecrets} />
                    ))}
                  </ul>
                </div>
              )}
              {filtered.length > limit && (
                <Button onClick={() => setLimit((l) => l + PAGE)} style={{ alignSelf: 'center' }}>
                  Show more ({(filtered.length - limit).toLocaleString()} remaining)
                </Button>
              )}
              <p className="faint" style={{ fontSize: 12.5 }}>
                Showing {Math.min(limit, filtered.length).toLocaleString()} of {filtered.length.toLocaleString()}. Values are read-only here; change settings on their own pages so they’re validated.
              </p>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'warning' }) {
  return (
    <div className="card" style={{ padding: 12, background: 'var(--bg)' }}>
      <div className="stat-label">{label}</div>
      <div className="stat-value" style={{ fontSize: 18, color: tone === 'warning' ? 'var(--warning)' : undefined }}>
        {value}
      </div>
    </div>
  );
}

function NvramRow({ entry: e, showSecrets }: { entry: NvramEntry; showSecrets: boolean }) {
  const hidden = e.secret && !showSecrets && e.value !== '';
  const display = hidden ? '••••••••' : e.value === '' ? '(empty)' : e.value;
  const firstLine = display.split('\n')[0];

  return (
    <li className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4, padding: '10px 14px' }}>
      <div className="flex items-center gap-8 wrap">
        <span className="mono" style={{ fontWeight: 600, color: e.suspectOf ? 'var(--text-2)' : 'var(--text)', wordBreak: 'break-all' }}>
          {e.key}
        </span>
        {e.spec && <Badge tone="primary">{e.spec.label}</Badge>}
        {e.invalid && <Badge tone="warning">Invalid value</Badge>}
        {e.protectedReason && (
          <Badge tone="danger" icon={<ShieldAlert size={12} />}>
            Protected
          </Badge>
        )}
        {e.highRiskReason && <Badge tone="warning">Device-specific</Badge>}
        {e.multiline && <Badge>Multi-line</Badge>}
        {e.secret && (
          <Badge icon={<Lock size={12} />}>
            Secret
          </Badge>
        )}
        {e.typo && <Badge tone="warning">Possible typo</Badge>}
        {e.suspectOf && <Badge tone="warning">Script line</Badge>}
      </div>

      {e.multiline && !hidden ? (
        <details className="advanced" style={{ borderTop: 0, paddingTop: 0 }}>
          <summary style={{ minHeight: 28, fontSize: 13 }}>
            <ChevronRight size={14} aria-hidden />
            <span className="mono truncate" style={{ maxWidth: '100%' }}>
              {firstLine}
            </span>
            <span className="faint">({display.split('\n').length} lines)</span>
          </summary>
          <pre className="tech-details" style={{ marginTop: 4, maxHeight: 260 }}>
            {display}
          </pre>
        </details>
      ) : (
        <span className="mono muted" style={{ fontSize: 12.5, wordBreak: 'break-all', whiteSpace: 'pre-wrap' }}>
          {display.length > 400 ? `${display.slice(0, 400)}…` : display}
        </span>
      )}

      {(e.spec || e.protectedReason || e.highRiskReason || e.invalid || e.suspectOf) && (
        <span className="faint" style={{ fontSize: 12.5 }}>
          {e.invalid
            ? `${e.spec?.label}: ${e.invalid}`
            : e.suspectOf
              ? `Part of ${e.suspectOf}’s value`
              : e.spec
                ? `${e.spec.description} Risk: ${e.spec.risk}.`
                : e.protectedReason
                  ? `${e.protectedReason}. Never written by this UI.`
                  : e.highRiskReason}
        </span>
      )}
    </li>
  );
}
