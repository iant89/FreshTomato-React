import { RefreshCw, Settings } from 'lucide-react';
import { ui, useUi } from '../../app/ui';
import { useOverlay } from '../common/Overlay';
import { useRouter, useRouterState } from '../../hooks/useRouter';
import { Button } from '../common/Button';
import { StatusText } from '../common/Badge';
import { connectionLabel, connectionTone } from './ConnectionBadge';
import { createPortal } from 'react-dom';

/** Popover opened from the top-bar status indicator. */
export function RouterStatus() {
  const open = useUi((s) => s.statusOpen);
  const close = () => ui.set({ statusOpen: false });
  const ref = useOverlay(open, close);
  const { settings, status, isSimulator, rebooting, lastSync, error, service } = useRouter();
  const system = useRouterState((s) => s.system);
  const lan = useRouterState((s) => s.lan);
  if (!open) return null;

  const address = isSimulator ? lan?.ipaddr ?? '192.168.1.1' : settings.baseUrl;
  return createPortal(
    <>
      <div className="popover-backdrop" onClick={close} aria-hidden />
      <div ref={ref} data-overlay className="popover" role="dialog" aria-label="Router connection details">
        <div className="overlay-head">
          <div>
            <h2 className="overlay-title">Router Connection</h2>
            <p className="overlay-desc">{lastSync ? `Last updated ${new Date(lastSync).toLocaleTimeString()}` : 'Not synced yet'}</p>
          </div>
        </div>
        <div className="overlay-body">
          <dl className="kv">
            <dt>Router</dt>
            <dd>{system?.model ?? 'FreshTomato'}</dd>
            <dt>Address</dt>
            <dd className="mono">{address}</dd>
            <dt>Connection</dt>
            <dd>{isSimulator ? 'Simulator' : 'Live Router'}</dd>
            <dt>Status</dt>
            <dd>
              <StatusText tone={connectionTone(status, isSimulator, rebooting)}>{connectionLabel(status, isSimulator, rebooting)}</StatusText>
            </dd>
          </dl>
          {error && status === 'error' && (
            <div className="callout callout--danger">
              <div>
                <strong>{error.title}</strong>
                <div>{error.message}</div>
              </div>
            </div>
          )}
        </div>
        <div className="overlay-foot overlay-foot--between">
          <Button size="sm" variant="ghost" icon={<RefreshCw size={15} />} onClick={() => void service.connect()}>
            Reconnect
          </Button>
          <Button
            size="sm"
            icon={<Settings size={15} />}
            onClick={() => {
              close();
              ui.set({ connectionOpen: true });
            }}
          >
            Connection settings
          </Button>
        </div>
      </div>
    </>,
    document.body
  );
}
