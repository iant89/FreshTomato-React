import { useEffect, useState } from 'react';
import { Info, Wand2 } from 'lucide-react';
import { ui, useUi } from '../../app/ui';
import { useRouter } from '../../hooks/useRouter';
import { displayRouterAddress, validateRouterAddress } from '../../lib/router-url';
import type { ConnectionSettings } from '../../services/types';
import { Button } from '../common/Button';
import { Callout } from '../common/Card';
import { Field, PasswordField, SelectField, TextField } from '../common/Field';
import { Modal } from '../common/Overlay';
import { Toggle } from '../common/Toggle';

export function RouterConnectionModal() {
  const open = useUi((s) => s.connectionOpen);
  const { settings, service } = useRouter();
  const [form, setForm] = useState<ConnectionSettings>(settings);
  const [connecting, setConnecting] = useState(false);
  const [detecting, setDetecting] = useState(false);

  useEffect(() => {
    if (open) setForm(settings);
  }, [open, settings]);

  const close = () => ui.set({ connectionOpen: false });
  const set = <K extends keyof ConnectionSettings>(k: K, v: ConnectionSettings[K]) => setForm((f) => ({ ...f, [k]: v }));
  const addressError = validateRouterAddress(form.baseUrl);
  const target = displayRouterAddress(form.baseUrl);

  const submit = async () => {
    if (addressError) return;
    setConnecting(true);
    const ok = await service.connect(form);
    setConnecting(false);
    if (ok) {
      close();
      service.toast('success', 'Connected to router', target);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Router Connection"
      description="Enter the address of your FreshTomato router and sign in."
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" loading={connecting} loadingText="Connecting…" onClick={submit} disabled={Boolean(addressError)}>
            Connect &amp; Sync
          </Button>
        </>
      }
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <TextField
          label="Router IP Address"
          value={form.baseUrl}
          onChange={(e) => set('baseUrl', e.target.value)}
          placeholder="192.168.1.1"
          hint={
            <>
              The router&rsquo;s IP address or hostname, for example <span className="mono">192.168.1.1</span>. Add a port when the web interface does not
              use 80 or 443 (<span className="mono">192.168.1.1:8080</span>). Leave empty to use{' '}
              <span className="mono">/api/router</span> — the Vite dev proxy or the router itself when this interface is hosted on it.
            </>
          }
          error={addressError}
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          data-autofocus
        />
        <div className="form-grid">
          <TextField label="Username" value={form.username} onChange={(e) => set('username', e.target.value)} autoComplete="username" />
          <PasswordField label="Password" value={form.password} onChange={(e) => set('password', e.target.value)} autoComplete="current-password" />
        </div>
        <Field label="HTTP ID" hint="Leave empty to detect it automatically.">
          {(id, d) => (
            <div className="input-group">
              <input
                id={id}
                className="input mono"
                placeholder="Auto Detect"
                value={form.httpId}
                onChange={(e) => set('httpId', e.target.value)}
                aria-describedby={d}
                autoComplete="off"
                spellCheck={false}
              />
              <Button
                icon={<Wand2 size={16} />}
                loading={detecting}
                disabled={Boolean(addressError)}
                onClick={async () => {
                  setDetecting(true);
                  const id2 = await service.detectHttpId(form);
                  setDetecting(false);
                  if (id2) {
                    set('httpId', id2);
                    service.toast('success', 'HTTP ID detected');
                  }
                }}
              >
                Detect
              </Button>
            </div>
          )}
        </Field>
        <div className="form-grid">
          <TextField
            label="Timeout (ms)"
            type="number"
            min={2000}
            step={1000}
            inputMode="numeric"
            value={form.timeoutMs}
            onChange={(e) => set('timeoutMs', Math.max(2000, Number(e.target.value) || 10000))}
          />
          <SelectField
            label="Block internet using"
            value={form.blockMethod}
            onChange={(e) => set('blockMethod', e.target.value as ConnectionSettings['blockMethod'])}
            options={[
              { value: 'iptables', label: 'Firewall rule (instant)' },
              { value: 'rrule', label: 'Access rule (saved)' },
            ]}
          />
        </div>
        <div className="rows">
          <div className="row">
            <div className="row-label">
              <span>Remember password for this session</span>
              <span className="row-hint">Stored in this tab only, cleared when the browser closes.</span>
            </div>
            <Toggle label="Remember password for this session" checked={form.rememberPassword} onChange={(v) => set('rememberPassword', v)} />
          </div>
          <div className="row">
            <div className="row-label">
              <span>Auto refresh</span>
              <span className="row-hint">Status every few seconds, clients every 20 seconds.</span>
            </div>
            <Toggle label="Auto refresh" checked={form.autoPoll} onChange={(v) => set('autoPoll', v)} />
          </div>
        </div>

        {form.blockMethod === 'iptables' && (
          <Callout tone="info" icon={<Info size={16} />}>
            Firewall blocks take effect instantly but are cleared when the router restarts. Choose <strong>Access rule</strong> to keep blocks after a reboot.
          </Callout>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
