import { useEffect, useRef, useState } from 'react';
import { Play, Terminal, Trash2, TriangleAlert } from 'lucide-react';
import { ROUTES } from '../../app/router';
import { useAction, useRouter, useRouterState } from '../../hooks/useRouter';
import { isDangerousCommand } from '../../services/format';
import { Button } from '../common/Button';
import { Callout, Card, PageHeader } from '../common/Card';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { Link } from '../common/Link';

const QUICK = ['/sbin/iptables -S FORWARD', 'uptime', 'free', 'df', 'nvram get wan_proto', 'cat /proc/net/arp'];

export function ShellConsole() {
  const { service } = useRouter();
  const history = useRouterState((s) => s.shellHistory);
  const [cmd, setCmd] = useState('/sbin/iptables -S FORWARD');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [recall, setRecall] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const [exec, running] = useAction((c: string) => service.runShell(c));

  useEffect(() => setRecall(-1), [history.length]);

  const submit = () => {
    const c = cmd.trim();
    if (!c) return;
    if (isDangerousCommand(c)) setConfirm(c);
    else void exec(c);
  };

  return (
    <div className="page stack">
      <PageHeader
        title="Router Shell"
        desc="Run commands directly on FreshTomato."
        breadcrumb={
          <>
            <Link to={ROUTES.system}>System</Link>
            <span aria-hidden>/</span>
            <Link to={ROUTES.diagnostics}>Diagnostics</Link>
            <span aria-hidden>/</span>
            <span>Shell</span>
          </>
        }
      />

      <Callout tone="warning" icon={<TriangleAlert size={16} />}>
        <strong>Shell commands execute directly on the router.</strong> A mistake can disconnect your network or erase settings. Commands that change state ask for confirmation.
      </Callout>

      <Card>
        <div className="card-head">
          <div className="card-label">
            <Terminal size={15} aria-hidden /> Router Shell
          </div>
          {history.length > 0 && (
            <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} onClick={() => service.clearShellHistory()}>
              Clear
            </Button>
          )}
        </div>
        <form
          className="input-group"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            ref={inputRef}
            className="input mono"
            value={cmd}
            onChange={(e) => setCmd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' && history.length) {
                e.preventDefault();
                const i = Math.min(recall + 1, history.length - 1);
                setRecall(i);
                setCmd(history[i].command);
              } else if (e.key === 'ArrowDown' && recall >= 0) {
                e.preventDefault();
                const i = recall - 1;
                setRecall(i);
                setCmd(i >= 0 ? history[i].command : '');
              }
            }}
            aria-label="Shell command"
            placeholder="Enter a command"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <Button type="submit" variant="primary" icon={<Play size={15} />} loading={running} loadingText="Running…" disabled={!cmd.trim()}>
            Run
          </Button>
        </form>
        <div className="chips mt-12" aria-label="Common commands">
          {QUICK.map((q) => (
            <button
              key={q}
              type="button"
              className="chip mono"
              style={{ fontSize: 12 }}
              onClick={() => {
                setCmd(q);
                inputRef.current?.focus();
              }}
            >
              {q}
            </button>
          ))}
        </div>
        <div className="terminal mt-16" aria-live="polite" role="log" aria-label="Shell output">
          {history.length === 0 ? (
            <span className="terminal-empty">Output will appear here. Use ↑ / ↓ to recall previous commands.</span>
          ) : (
            history.map((h) => (
              <div key={h.id} className="terminal-entry">
                <div className="terminal-cmd">{h.command}</div>
                <div className={h.error ? 'terminal-err' : undefined}>{h.output || '(no output)'}</div>
              </div>
            ))
          )}
        </div>
      </Card>

      <ConfirmDialog
        open={confirm !== null}
        title="Run this command?"
        tone="danger"
        confirmLabel="Run command"
        busyLabel="Running…"
        onClose={() => setConfirm(null)}
        onConfirm={() => (confirm ? exec(confirm) : undefined)}
      >
        <span>This command can change or remove router configuration:</span>
        <pre className="tech-details" style={{ marginTop: 10 }}>
          {confirm}
        </pre>
      </ConfirmDialog>
    </div>
  );
}
