import { useState } from 'react';
import { Activity, ArrowRight, Copy, Database, Globe, ListTree, Network, Play, Radar, Route, Search, Table2, Terminal } from 'lucide-react';
import type { CommandResult } from '../../lib/freshtomato-client';
import type { DiagnosticTool } from '../../services/types';
import { ROUTES } from '../../app/router';
import { useAction, useRouter } from '../../hooks/useRouter';
import { Button } from '../common/Button';
import { Card, CardHead, PageHeader } from '../common/Card';
import { Link } from '../common/Link';
import { WifiScanner } from '../wifi/WifiScanner';
import { NvramInspector } from './NvramInspector';

type Tool = Exclude<DiagnosticTool, 'nvram'> | 'wifi' | 'nvram';

const TOOLS: { id: Tool; label: string; icon: typeof Activity; needsHost?: boolean; desc: string; busy: string }[] = [
  { id: 'ping', label: 'Ping', icon: Activity, needsHost: true, desc: 'Check whether a host is reachable and how long replies take.', busy: 'Pinging…' },
  { id: 'dns', label: 'DNS lookup', icon: Search, needsHost: true, desc: 'Resolve a name using the router’s DNS.', busy: 'Looking up…' },
  { id: 'traceroute', label: 'Traceroute', icon: Route, needsHost: true, desc: 'Show each hop between the router and a host.', busy: 'Tracing route…' },
  { id: 'wifi', label: 'Wi-Fi scan', icon: Radar, desc: 'List nearby wireless networks.', busy: 'Scanning…' },
  { id: 'interfaces', label: 'Interfaces', icon: Network, desc: 'Addresses and status of every network interface.', busy: 'Reading…' },
  { id: 'arp', label: 'ARP table', icon: Table2, desc: 'IP-to-MAC mappings the router currently knows.', busy: 'Reading…' },
  { id: 'connection', label: 'Connection status', icon: ListTree, desc: 'Routing table, tracked connections and DNS servers.', busy: 'Reading…' },
  { id: 'nvram', label: 'NVRAM', icon: Database, desc: 'Every stored setting, parsed from nvram show.', busy: 'Reading NVRAM…' },
];

export function DiagnosticsPage() {
  const { service } = useRouter();
  const [tool, setTool] = useState<Tool>('ping');
  const [host, setHost] = useState('google.com');
  const [result, setResult] = useState<(CommandResult & { tool: Tool }) | null>(null);
  const [copied, setCopied] = useState(false);
  const meta = TOOLS.find((t) => t.id === tool)!;

  const [run, running] = useAction(async () => {
    if (tool === 'wifi' || tool === 'nvram') return;
    const res = await service.runDiagnostic(tool, host.trim());
    if (res) setResult({ ...res, tool });
  });

  const hostValid = !meta.needsHost || /^[a-zA-Z0-9.:-]{1,253}$/.test(host.trim());

  return (
    <div className="page stack">
      <PageHeader title="Diagnostics" desc="Troubleshoot connectivity from the router itself." />

      <div className="chips" role="tablist" aria-label="Diagnostic tools">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            className="chip"
            aria-selected={tool === t.id}
            aria-pressed={tool === t.id}
            onClick={() => {
              setTool(t.id);
              setResult(null);
            }}
          >
            <t.icon size={15} aria-hidden /> {t.label}
          </button>
        ))}
      </div>

      {tool === 'wifi' ? (
        <WifiScanner title="Wi-Fi scan" />
      ) : tool === 'nvram' ? (
        <NvramInspector />
      ) : (
        <Card role="tabpanel" aria-label={meta.label}>
          <CardHead title={meta.label} desc={meta.desc} />
          <form
            className="input-group"
            onSubmit={(e) => {
              e.preventDefault();
              if (hostValid) void run();
            }}
          >
            {meta.needsHost && (
              <input
                className="input mono"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="Host name or IP address"
                aria-label="Host name or IP address"
                aria-invalid={!hostValid || undefined}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
            )}
            <Button type="submit" variant="primary" icon={<Play size={15} />} loading={running} loadingText={meta.busy} disabled={!hostValid} style={meta.needsHost ? undefined : { flex: 'none' }}>
              Run
            </Button>
          </form>

          <div className="mt-16" style={{ position: 'relative' }}>
            <pre className="terminal" aria-live="polite" aria-busy={running}>
              {result && result.tool === tool ? (
                result.output || '(no output)'
              ) : (
                <span className="terminal-empty">{running ? meta.busy : 'Results will appear here.'}</span>
              )}
            </pre>
            {result && result.tool === tool && (
              <button
                type="button"
                className="icon-btn"
                style={{ position: 'absolute', top: 4, right: 4 }}
                aria-label="Copy output"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(result.output);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  } catch {
                    /* clipboard unavailable */
                  }
                }}
              >
                {copied ? <span style={{ fontSize: 12 }}>Copied</span> : <Copy size={16} />}
              </button>
            )}
          </div>
        </Card>
      )}

      <Card>
        <CardHead label="Wi-Fi" icon={<Activity size={15} />} title="Spectrum Analyzer" desc="Live channel congestion for 2.4 GHz and 5 GHz, with the clearest channels highlighted." />
        <Link to={ROUTES.analyzer} className="btn btn--sm">
          Open Analyzer <ArrowRight size={15} aria-hidden />
        </Link>
      </Card>

      <Card>
        <CardHead label="Advanced" icon={<Terminal size={15} />} title="Router Shell" desc="Run commands directly on the router. For experienced users." />
        <Link to={ROUTES.shell} className="btn btn--sm">
          Open Shell <ArrowRight size={15} aria-hidden />
        </Link>
      </Card>

      <p className="faint flex items-center gap-8" style={{ fontSize: 13 }}>
        <Globe size={14} aria-hidden /> Diagnostics run on the router, not on this device.
      </p>
    </div>
  );
}
