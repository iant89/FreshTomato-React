import { useEffect, useMemo, useState } from 'react';
import { Globe2, TriangleAlert } from 'lucide-react';
import {
  buildDdnsValue,
  DDNS_PROVIDERS,
  ddnsFieldError,
  ddnsFieldsFor,
  ddnsProvider,
  EMPTY_DDNS,
  parseDdnsValue,
  type DdnsFields,
} from '../../lib/ddns';
import { useAction } from '../../hooks/useRouter';
import { routerService } from '../../services/routerService';
import { Button } from '../common/Button';
import { Callout, Card, CardHead } from '../common/Card';
import { PasswordField, SelectField, TextField } from '../common/Field';
import { LoadingState } from '../common/States';
import { Toggle } from '../common/Toggle';

const SLOT = 0;

/**
 * Basic. Configures the first Dynamic DNS client (ddnsx0). The router supports four
 * clients; the others are not shown here.
 */
export function DdnsCard() {
  const [saved, setSaved] = useState<DdnsFields | null | undefined>(undefined);
  const [form, setForm] = useState<DdnsFields>(EMPTY_DDNS);
  const [apply, applying] = useAction(async (value: string) => routerService.saveDdnsClient(SLOT, value));

  useEffect(() => {
    void routerService.getDdnsClient(SLOT).then((raw) => {
      if (raw === null) {
        setSaved(null);
        return;
      }
      const parsed = parseDdnsValue(raw);
      setSaved(parsed);
      setForm(parsed);
    });
  }, []);

  const use = ddnsFieldsFor(form.provider);
  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!form.provider) return e;
    const check = (label: string, value: string) => {
      const err = ddnsFieldError(value);
      if (err) e[label] = err;
    };
    check('username', form.username);
    check('password', form.password);
    check('host', form.host);
    check('custom', form.custom);
    check('token', form.token);
    check('mx', form.mx);
    if (use.auth && !form.username.trim()) e.username = 'Enter the username or account email';
    if (use.auth && !form.password) e.password = 'Enter the password';
    if (use.host && !form.host.trim()) e.host = 'Enter the name that should point to this router';
    if (use.token && !form.token.trim()) e.token = 'Enter the token or key';
    if (use.custom && !form.custom.trim()) e.custom = 'Enter the update URL';
    return e;
  }, [form, use.auth, use.host, use.token, use.custom]);

  const dirty = saved !== undefined && saved !== null && buildDdnsValue(form) !== buildDdnsValue(saved);
  const canApply = dirty && Object.keys(errors).length === 0;
  const provider = ddnsProvider(form.provider);

  const onApply = async () => {
    const ok = await apply(buildDdnsValue(form));
    if (ok) setSaved({ ...form });
  };

  if (saved === undefined) {
    return (
      <Card>
        <CardHead label="Dynamic DNS" icon={<Globe2 size={15} />} />
        <LoadingState label="Loading Dynamic DNS…" />
      </Card>
    );
  }

  if (saved === null) {
    return (
      <Card>
        <CardHead label="Dynamic DNS" icon={<Globe2 size={15} />} />
        <Callout tone="danger" icon={<TriangleAlert size={16} />}>
          Couldn’t read Dynamic DNS settings from the router.
        </Callout>
      </Card>
    );
  }

  const set = <K extends keyof DdnsFields>(k: K) => (value: DdnsFields[K]) => setForm((f) => ({ ...f, [k]: value }));

  return (
    <Card>
      <CardHead
        label="Dynamic DNS"
        icon={<Globe2 size={15} />}
        desc="Keeps a name such as myhome.example.org pointing at this router when your public IP address changes."
      />

      <div className="stack">
        <SelectField
          label="Service"
          value={form.provider}
          onChange={(e) => setForm({ ...EMPTY_DDNS, provider: e.target.value })}
          options={[{ value: '', label: 'Disabled' }, ...DDNS_PROVIDERS.map((p) => ({ value: p.code, label: p.label }))]}
        />

        {provider && use.auth && (
          <TextField
            label={provider.userLabel ?? 'Username'}
            value={form.username}
            onChange={(e) => set('username')(e.target.value)}
            error={errors.username}
          />
        )}
        {provider && use.auth && (
          <PasswordField label="Password" value={form.password} onChange={(e) => set('password')(e.target.value)} error={errors.password} />
        )}
        {provider && use.host && (
          <TextField
            label={provider.hostLabel ?? 'Hostname'}
            value={form.host}
            onChange={(e) => set('host')(e.target.value)}
            error={errors.host}
            placeholder="myhome.example.org"
          />
        )}
        {provider && use.token && (
          <TextField
            label={provider.tokenLabel ?? 'Token'}
            value={form.token}
            onChange={(e) => set('token')(e.target.value)}
            error={errors.token}
          />
        )}
        {provider && use.custom && (
          <TextField
            label="Update URL"
            value={form.custom}
            onChange={(e) => set('custom')(e.target.value)}
            error={errors.custom}
            hint="Use the provider’s update URL. Put credentials in the username and password fields when the URL needs them."
          />
        )}
        {provider && use.wildcard && (
          <div className="row">
            <span>Wildcard</span>
            <Toggle checked={form.wildcard} onChange={(v) => set('wildcard')(v)} label="Wildcard" />
          </div>
        )}
        {provider && use.backupMx && (
          <div className="row">
            <span>Backup MX</span>
            <Toggle checked={form.backupMx} onChange={(v) => set('backupMx')(v)} label="Backup MX" />
          </div>
        )}
        {provider && use.mx && (
          <TextField label="MX host" value={form.mx} onChange={(e) => set('mx')(e.target.value)} error={errors.mx} hint="Optional." />
        )}

        {form.provider && (
          <Callout tone="info" icon={<Globe2 size={16} />}>The router sends the new address to the service on its own schedule. Changes take effect after you apply.</Callout>
        )}
      </div>

      <div className="card-foot">
        <Button variant="primary" disabled={!canApply} loading={applying} loadingText="Applying…" onClick={onApply}>
          Apply
        </Button>
      </div>
    </Card>
  );
}
