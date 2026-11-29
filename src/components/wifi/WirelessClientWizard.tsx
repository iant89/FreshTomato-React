import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, CircleCheck, Info, Repeat, Save, TriangleAlert } from 'lucide-react';
import { ROUTES } from '../../app/router';
import type { RadioInfo, WirelessSecurityMode } from '../../lib/freshtomato-client';
import { useAction, useRouter } from '../../hooks/useRouter';
import { useWifi } from '../../hooks/useWifi';
import { Button } from '../common/Button';
import { Callout, Card, PageHeader } from '../common/Card';
import { PasswordField, SelectField, TextField } from '../common/Field';
import { Link } from '../common/Link';
import { LoadingState } from '../common/States';
import { WifiScanner } from './WifiScanner';
import { SECURITY_LABELS, scanSelection } from './labels';

const STEPS = ['Choose Network', 'Network Password', 'Local Wi-Fi', 'Review'] as const;

const SECURITY_OPTIONS = (Object.keys(SECURITY_LABELS) as WirelessSecurityMode[]).map((s) => ({ value: s, label: SECURITY_LABELS[s] }));

export function WirelessClientWizard() {
  const { physical, state, configureWirelessClient, staRadio, bandSteering } = useWifi();
  const { service } = useRouter();
  const [step, setStep] = useState(0);
  const [done, setDone] = useState(false);

  const [clientPrefix, setClientPrefix] = useState('');
  const [upstreamSsid, setUpstreamSsid] = useState('');
  const [upstreamSecurity, setUpstreamSecurity] = useState<WirelessSecurityMode>('wpa2_personal');
  const [upstreamKey, setUpstreamKey] = useState('');
  const [localSsid, setLocalSsid] = useState('');
  const [localSecurity, setLocalSecurity] = useState<WirelessSecurityMode>('wpa2_personal');
  const [localKey, setLocalKey] = useState('');
  const [initialised, setInitialised] = useState(false);

  // Initial selection: scanner hand-off → existing STA radio → 2.4 GHz
  useEffect(() => {
    if (initialised || physical.length === 0) return;
    const sel = scanSelection.current;
    scanSelection.current = null;
    const preferred = sel?.radioPrefix ?? staRadio?.nvramPrefix ?? physical.find((r) => r.band === '2.4 GHz')?.nvramPrefix ?? physical[0].nvramPrefix;
    setClientPrefix(preferred);
    if (sel) setUpstreamSsid(sel.ssid);
    else if (staRadio) setUpstreamSsid(staRadio.ssid);
    setInitialised(true);
  }, [physical, staRadio, initialised]);

  const clientRadio = physical.find((r) => r.nvramPrefix === clientPrefix) ?? null;
  const apCandidates = clientPrefix ? physical.filter((r) => r.nvramPrefix !== clientPrefix) : [];
  const [apPrefix, setApPrefix] = useState('');
  const apRadio: RadioInfo | null = apCandidates.find((r) => r.nvramPrefix === apPrefix) ?? apCandidates[0] ?? null;

  useEffect(() => {
    if (apRadio) {
      setLocalSsid(apRadio.ssid);
      setLocalKey('');
      setLocalSecurity((apRadio.securityMode as WirelessSecurityMode) || 'wpa2_personal');
    }
  }, [apRadio?.nvramPrefix]); // eslint-disable-line react-hooks/exhaustive-deps

  const [apply, applying] = useAction(() =>
    configureWirelessClient({
      clientRadio: clientRadio!,
      upstreamSsid: upstreamSsid.trim(),
      upstreamSecurity,
      upstreamKey,
      apRadio: apRadio!,
      localSsid: localSsid.trim(),
      localSecurity,
      localKey: localKey || undefined,
    })
  );
  const [commit, committing] = useAction(() => service.commit());

  const errors = useMemo(() => {
    const e: Record<string, string | null> = {};
    e.upstream = upstreamSsid.trim() ? null : 'Choose a network or enter its name';
    e.upstreamKey = upstreamSecurity !== 'disabled' && (upstreamKey.length < 8 || upstreamKey.length > 63) ? 'Wi-Fi passwords are 8–63 characters' : null;
    e.localSsid = localSsid.trim() ? (localSsid.length > 32 ? 'Maximum 32 characters' : null) : 'Enter a name for your local network';
    e.localKey = localKey && (localKey.length < 8 || localKey.length > 63) ? 'Password must be 8–63 characters' : null;
    if (!localKey && localSecurity !== 'disabled' && !apRadio?.wpaKey) e.localKey = 'Set a password for your local network';
    return e;
  }, [upstreamSsid, upstreamSecurity, upstreamKey, localSsid, localKey, localSecurity, apRadio]);

  const stepValid = [!errors.upstream, !errors.upstreamKey, !errors.localSsid && !errors.localKey, true][step];

  const header = (
    <PageHeader
      title="Wireless Client"
      desc="Connect this router to another Wi-Fi network."
      breadcrumb={
        <>
          <Link to={ROUTES.wifi}>Wi-Fi</Link>
          <span aria-hidden>/</span>
          <span>Wireless Client</span>
        </>
      }
    />
  );

  if (state !== 'ready' && physical.length === 0) {
    return (
      <div className="page">
        {header}
        <LoadingState label="Loading wireless settings…" />
      </div>
    );
  }

  if (physical.length < 2) {
    return (
      <div className="page">
        {header}
        <Callout tone="warning" icon={<TriangleAlert size={16} />}>
          Wireless Client with a local network needs two radios. This router reports {physical.length}. Use the radio’s <strong>Mode</strong> setting on the Wi-Fi page instead.
        </Callout>
      </div>
    );
  }

  if (done) {
    return (
      <div className="page stack" style={{ maxWidth: 720 }}>
        {header}
        <Card>
          <div className="state" style={{ padding: '24px 0 8px' }}>
            <div className="state-icon" style={{ background: 'var(--success-soft)', color: 'var(--success)' }}>
              <CircleCheck size={24} />
            </div>
            <div className="state-title">Wireless Client configured</div>
            <p>
              The router is joining <strong>{upstreamSsid}</strong> and broadcasting <strong>{localSsid}</strong>. If you were on Wi-Fi, reconnect to {localSsid}.
            </p>
          </div>
          <Callout tone="warning" icon={<TriangleAlert size={16} />}>
            Commit these changes to keep them after a reboot.
          </Callout>
          <div className="card-foot">
            <Link to={ROUTES.internet} className="btn">
              Check internet status
            </Link>
            <Button variant="primary" icon={<Save size={16} />} loading={committing} loadingText="Committing…" onClick={() => void commit()}>
              Commit changes
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="page stack" style={{ maxWidth: 760 }}>
      {header}

      <ol className="stepper" aria-label="Setup progress">
        {STEPS.map((s, i) => (
          <li key={s} data-state={i < step ? 'done' : i === step ? 'current' : 'todo'} aria-current={i === step ? 'step' : undefined}>
            <span>
              <span className="faint">Step {i + 1}</span>
              <br />
              {s}
            </span>
          </li>
        ))}
      </ol>

      <Card>
        {step === 0 && (
          <div className="stack">
            <div>
              <h2 className="card-title">Choose Network</h2>
              <p className="card-desc">Pick the Wi-Fi network that provides internet. The selected radio will connect to it.</p>
            </div>
            <WifiScanner
              embedded
              radio={clientRadio}
              onRadioChange={(r) => {
                setClientPrefix(r.nvramPrefix);
                setApPrefix('');
              }}
              selectedSsid={upstreamSsid}
              onSelect={(n) => setUpstreamSsid(n.ssid)}
            />
            <TextField label="Network name (SSID)" value={upstreamSsid} onChange={(e) => setUpstreamSsid(e.target.value)} hint="Selected from the scan, or type a hidden network’s name." autoComplete="off" spellCheck={false} />
          </div>
        )}

        {step === 1 && (
          <div className="stack">
            <div>
              <h2 className="card-title">Network Password</h2>
              <p className="card-desc">
                Password for <strong style={{ color: 'var(--text)' }}>{upstreamSsid}</strong>.
              </p>
            </div>
            <SelectField label="Security" value={upstreamSecurity} onChange={(e) => setUpstreamSecurity(e.target.value as WirelessSecurityMode)} options={SECURITY_OPTIONS} />
            {upstreamSecurity !== 'disabled' && (
              <PasswordField label="Password" value={upstreamKey} onChange={(e) => setUpstreamKey(e.target.value)} error={upstreamKey ? errors.upstreamKey : null} data-autofocus />
            )}
          </div>
        )}

        {step === 2 && apRadio && (
          <div className="stack">
            <div>
              <h2 className="card-title">Local Wi-Fi</h2>
              <p className="card-desc">The network your own devices will connect to, broadcast on the {apRadio.band} radio.</p>
            </div>
            {apCandidates.length > 1 && (
              <SelectField label="Broadcast on" value={apRadio.nvramPrefix} onChange={(e) => setApPrefix(e.target.value)} options={apCandidates.map((r) => ({ value: r.nvramPrefix, label: r.band }))} />
            )}
            <TextField label="SSID" value={localSsid} onChange={(e) => setLocalSsid(e.target.value)} error={errors.localSsid} maxLength={32} autoComplete="off" />
            <SelectField label="Security" value={localSecurity} onChange={(e) => setLocalSecurity(e.target.value as WirelessSecurityMode)} options={SECURITY_OPTIONS} />
            {localSecurity !== 'disabled' && (
              <PasswordField
                label="Password"
                value={localKey}
                onChange={(e) => setLocalKey(e.target.value)}
                error={errors.localKey}
                placeholder={apRadio.wpaKey ? 'Keep current password' : ''}
                hint={apRadio.wpaKey ? 'Leave empty to keep the current password.' : undefined}
              />
            )}
          </div>
        )}

        {step === 3 && clientRadio && apRadio && (
          <div className="stack">
            <div>
              <h2 className="card-title">Review</h2>
              <p className="card-desc">Check the settings before applying.</p>
            </div>
            <div className="grid grid-2">
              <div className="card" style={{ background: 'var(--bg)' }}>
                <div className="card-label">Upstream</div>
                <div className="ssid mt-8">{upstreamSsid}</div>
                <div className="muted mt-4">
                  {clientRadio.band} · {SECURITY_LABELS[upstreamSecurity]}
                </div>
              </div>
              <div className="card" style={{ background: 'var(--bg)' }}>
                <div className="card-label">Local Network</div>
                <div className="ssid mt-8">{localSsid}</div>
                <div className="muted mt-4">
                  {apRadio.band} · {SECURITY_LABELS[localSecurity]}
                </div>
              </div>
            </div>
            <Callout tone="info" icon={<Info size={16} />}>
              The router will restart networking and use <strong>{upstreamSsid}</strong> as its internet connection.{bandSteering !== null ? ' Band steering will be turned off.' : ''} Wired devices stay connected. Nothing is committed to flash until you press Commit.
            </Callout>
          </div>
        )}

        <div className="card-foot card-foot--between">
          {step > 0 ? (
            <Button icon={<ArrowLeft size={16} />} onClick={() => setStep((s) => s - 1)} disabled={applying}>
              Back
            </Button>
          ) : (
            <Link to={ROUTES.wifi} className="btn btn--ghost">
              Cancel
            </Link>
          )}
          {step < 3 ? (
            <Button variant="primary" onClick={() => setStep((s) => s + 1)} disabled={!stepValid}>
              Continue <ArrowRight size={16} aria-hidden />
            </Button>
          ) : (
            <Button
              variant="primary"
              icon={<Repeat size={16} />}
              loading={applying}
              loadingText="Applying settings…"
              onClick={async () => {
                if (await apply()) setDone(true);
              }}
            >
              Apply
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}
