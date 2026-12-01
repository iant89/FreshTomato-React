import { useEffect, useMemo, useState } from 'react';
import { KeyRound, TriangleAlert } from 'lucide-react';
import { useAction } from '../../hooks/useRouter';
import { useLan } from '../../hooks/useLan';
import { routerService } from '../../services/routerService';
import { Button } from '../common/Button';
import { Callout, Card, CardHead } from '../common/Card';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { TextField } from '../common/Field';

const parsePort = (v: string) => (/^\d{1,5}$/.test(v.trim()) ? Number(v.trim()) : NaN);

/**
 * Advanced. Changes the local HTTP and HTTPS ports of the router web interface. The
 * connection to this page ends when the change applies, so the card shows the address to
 * reconnect at. Not verified on a live router yet.
 */
export function AdminPortsCard() {
  const { lan } = useLan();
  const [saved, setSaved] = useState<{ http: string; https: string } | null | undefined>(undefined);
  const [http, setHttp] = useState('');
  const [https, setHttps] = useState('');
  const [applied, setApplied] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [change, changing] = useAction(async (h: number | undefined, s: number | undefined) =>
    routerService.changeAdminPorts({ http: h, https: s })
  );

  useEffect(() => {
    void routerService.getAdminPorts().then((p) => {
      setSaved(p);
      if (p) {
        setHttp(p.http || '80');
        setHttps(p.https || '443');
      }
    });
  }, []);

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    const h = parsePort(http);
    const s = parsePort(https);
    if (!(h >= 2 && h <= 65535)) e.http = 'Enter a port from 2 to 65535';
    if (!(s >= 2 && s <= 65535)) e.https = 'Enter a port from 2 to 65535';
    if (!e.http && !e.https && h === s) e.https = 'HTTP and HTTPS ports must differ';
    return e;
  }, [http, https]);

  const changed = saved ? http !== saved.http || https !== saved.https : false;
  const canApply = Boolean(saved) && changed && Object.keys(errors).length === 0;
  const host = lan?.ipaddr ?? '';
  const newHttpUrl = `http://${host}${parsePort(http) === 80 ? '' : `:${parsePort(http)}`}/`;

  return (
    <Card danger>
      <CardHead
        label="Admin ports"
        icon={<KeyRound size={15} />}
        desc="The ports this router web interface listens on. Changing them ends your connection to this page."
      />
      {saved === undefined ? (
        <p className="muted">Loading ports…</p>
      ) : saved === null ? (
        <Callout tone="danger" icon={<TriangleAlert size={16} />}>
          Couldn’t read the admin ports from the router.
        </Callout>
      ) : (
        <div className="stack">
          {applied && (
            <Callout tone="success" icon={<KeyRound size={16} />}>
              The admin ports changed. Reconnect at <strong className="mono">{applied}</strong>. Your connection to this page has ended.
            </Callout>
          )}
          <TextField label="HTTP port" value={http} onChange={(e) => setHttp(e.target.value)} error={errors.http} inputMode="numeric" />
          <TextField label="HTTPS port" value={https} onChange={(e) => setHttps(e.target.value)} error={errors.https} inputMode="numeric" />
          <div>
            <Button variant="danger" disabled={!canApply || changing} onClick={() => setConfirm(true)}>
              Review change
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirm}
        title="Change the admin ports?"
        confirmLabel="Change ports"
        busyLabel="Changing…"
        tone="danger"
        confirmWord="PORT"
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          const h = parsePort(http);
          const s = parsePort(https);
          const httpChanged = saved ? h !== Number(saved.http) : true;
          const httpsChanged = saved ? s !== Number(saved.https) : true;
          const ok = await change(httpChanged ? h : undefined, httpsChanged ? s : undefined);
          if (ok) {
            setSaved({ http: String(h), https: String(s) });
            setApplied(newHttpUrl);
          }
          setConfirm(false);
        }}
      >
        <p>
          The web interface will move to HTTP port <strong>{http}</strong> and HTTPS port <strong>{https}</strong>. Your connection ends now. Reconnect at <strong className="mono">{newHttpUrl}</strong> afterwards. Type <strong>PORT</strong> to confirm.
        </p>
      </ConfirmDialog>
    </Card>
  );
}
