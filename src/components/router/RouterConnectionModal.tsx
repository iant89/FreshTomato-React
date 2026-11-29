import { useEffect, useState } from 'react';
import { Info, Wand2 } from 'lucide-react';
import { ui, useUi } from '../../app/ui';
import { useRouter } from '../../hooks/useRouter';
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
  const live = form.mode === 'live';

  const submit = async () => {
    setConnecting(true);
    const ok = await service.connect(form);
    setConnecting(false);
    if (ok) {
      close();
      service.toast('success', form.mode === 'simulator' ? 'Simulator connected' : 'Connected to router');
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Router Connection"
      description="Choose how this interface talks to FreshTomato."
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" loading={connecting} loadingText="Connecting…" onClick={submit}>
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
        <fieldset className="radio-cards" style={{ border: 0, padding: 0, margin: 0 }} role="radiogroup" aria-label="Connection mode">
          <legend className="field-label" style={{ marginBottom: 8 }}>
            Connection Mode
          </legend>
          {(
            [
              ['live', 'Live Router', 'Connect to FreshTomato on your network.'],
              ['simulator', 'Simulator', 'Explore the interface with sample data. Nothing is changed.'],
            ] as const
          ).map(([value, title, desc]) => (
            <button key={value} type="button" role="radio" aria-checked={form.mode === value} className="radio-card" onClick={() => set('mode', value)}>
              <span className="radio-indicator" aria-hidden />
              <span>
                <span style={{ fontWeight: 600, display: 'block' }}>{title}</span>
                <span className="muted" style={{ fontSize: 13 }}>
                  {desc}
                </span>
              </span>
            </button>
          ))}
        </fieldset>

        {live && (
          <>
            <TextField
              label="Router Address"
              value={form.baseUrl}
              onChange={(e) => set('baseUrl', e.target.value)}
              hint="Use /api/router with the Vite dev proxy, or the router URL when hosted on the router."
              autoComplete="off"
              spellCheck={false}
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
            </div>
          </>
        )}

        <div className="rows">
          <div className="row">
            <div className="row-label">
              <span>Auto refresh</span>
              <span className="row-hint">Status every few seconds, clients every 20 seconds.</span>
            </div>
            <Toggle label="Auto refresh" checked={form.autoPoll} onChange={(v) => set('autoPoll', v)} />
          </div>
        </div>

        {live && form.blockMethod === 'iptables' && (
          <Callout tone="info" icon={<Info size={16} />}>
            Firewall blocks take effect instantly but are cleared when the router restarts. Choose <strong>Access rule</strong> to keep blocks after a reboot.
          </Callout>
        )}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
