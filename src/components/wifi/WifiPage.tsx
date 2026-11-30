import { useState } from 'react';
import { useUi } from '../../app/ui';
import { Activity, ArrowRight, RefreshCw, Repeat, Settings2, Split, Wifi } from 'lucide-react';
import { navigate, ROUTES } from '../../app/router';
import type { RadioInfo } from '../../lib/freshtomato-client';
import { useAction } from '../../hooks/useRouter';
import { useWifi } from '../../hooks/useWifi';
import { StatusText } from '../common/Badge';
import { Button } from '../common/Button';
import { Card, CardHead, PageHeader } from '../common/Card';
import { Link } from '../common/Link';
import { ErrorState, LoadingState } from '../common/States';
import { Toggle } from '../common/Toggle';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { WifiConfigPanel } from './WifiConfigPanel';
import { WifiRadioCard } from './WifiRadioCard';
import { WifiScanner } from './WifiScanner';
import { channelLabel, modeLabel, radioTitle, scanSelection, securityLabel } from './labels';

export function WifiPage() {
  const wifi = useWifi();
  const advanced = useUi((s) => s.advanced);
  const { physical, virtual, state, anyEnabled, bandSteering, staRadio } = wifi;
  const [editing, setEditing] = useState<RadioInfo | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [setAll, settingAll] = useAction((v: boolean) => wifi.setAllRadios(v));
  const [setSteer, steering] = useAction((v: boolean) => wifi.setBandSteering(v));

  const header = (
    <PageHeader
      title="Wi-Fi"
      desc="Manage wireless networks and radio settings."
      actions={
        <Button icon={<RefreshCw size={16} className={state === 'loading' ? 'spin' : undefined} />} onClick={() => void wifi.refresh()} disabled={state === 'loading'}>
          Refresh
        </Button>
      }
    />
  );

  if (state === 'error' && physical.length === 0) {
    return (
      <div className="page">
        {header}
        <ErrorState title="Couldn’t load Wi-Fi settings" onRetry={() => void wifi.refresh()} />
      </div>
    );
  }
  if (physical.length === 0) {
    return (
      <div className="page">
        {header}
        <LoadingState label="Loading wireless settings…" />
      </div>
    );
  }

  return (
    <div className="page stack">
      {header}

      <Card elevated>
        <CardHead
          label="Wi-Fi"
          icon={<Wifi size={15} />}
          actions={
            <span className="flex items-center gap-8">
              <span className="muted" style={{ fontSize: 13 }}>
                All Radios
              </span>
              <Toggle
                label="All radios"
                checked={anyEnabled}
                busy={settingAll}
                showState
                onChange={(v) => (v ? void setAll(true) : setConfirmOff(true))}
              />
            </span>
          }
        />
        <div className="radio-overview">
          {physical.map((r) => (
            <div key={r.nvramPrefix}>
              <div className="muted" style={{ fontWeight: 600 }}>
                {radioTitle(r)}
              </div>
              <div className="mt-8">
                <StatusText tone={r.enabled ? 'success' : 'neutral'}>{r.enabled ? (r.mode === 'sta' ? 'Wireless Client' : 'Enabled') : 'Disabled'}</StatusText>
              </div>
              <div className="ssid mt-8">{r.ssid || '—'}</div>
              <div className="muted mt-4" style={{ fontSize: 13 }}>
                Channel {channelLabel(r.channel)} · {securityLabel(r.securityMode)}
              </div>
              <div className="mt-12">
                <Button size="sm" icon={<Settings2 size={15} />} onClick={() => setEditing(r)}>
                  Configure
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <h2 className="section-title">Radios</h2>
      <div className="grid grid-2">
        {physical.map((r) => (
          <WifiRadioCard key={r.nvramPrefix} radio={r} onConfigure={() => setEditing(r)} />
        ))}
      </div>

      {virtual.length > 0 && (
        <>
          <h2 className="section-title">Guest &amp; additional networks</h2>
          <Card flush>
            <ul className="list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {virtual.map((r) => (
                <VirtualRow key={r.nvramPrefix} radio={r} onConfigure={() => setEditing(r)} />
              ))}
            </ul>
          </Card>
        </>
      )}

      <h2 className="section-title">Features</h2>
      <Card>
        <div className="rows">
          {bandSteering !== null && advanced && (
          <div className="row">
            <div className="row-label">
              <span className="flex items-center gap-8">
                <Split size={16} className="muted" aria-hidden /> Band Steering
              </span>
              <span className="row-hint">Move capable devices to the best band automatically. Not available in Wireless Client mode.</span>
            </div>
            <Toggle label="Band steering" checked={bandSteering} busy={steering} disabled={Boolean(staRadio)} onChange={(v) => void setSteer(v)} />
          </div>
          )}
          <div className="row">
            <div className="row-label">
              <span className="flex items-center gap-8">
                <Repeat size={16} className="muted" aria-hidden /> Wireless Client
              </span>
              <span className="row-hint">
                {staRadio ? `Using ${staRadio.band} to connect to ${staRadio.ssid}` : 'Connect this router to another Wi-Fi network.'}
              </span>
            </div>
            <Link to={ROUTES.wirelessClient} className="btn btn--sm">
              {staRadio ? 'Change' : 'Set up'} <ArrowRight size={15} aria-hidden />
            </Link>
          </div>
          <div className="row">
            <div className="row-label">
              <span className="flex items-center gap-8">
                <Activity size={16} className="muted" aria-hidden /> Spectrum Analyzer
              </span>
              <span className="row-hint">See channel congestion live and find the clearest channels.</span>
            </div>
            <Link to={ROUTES.analyzer} className="btn btn--sm">
              Open <ArrowRight size={15} aria-hidden />
            </Link>
          </div>
        </div>
      </Card>

      <WifiScanner
        onSelect={(n, radio) => {
          scanSelection.current = { ssid: n.ssid, radioPrefix: radio.nvramPrefix, open: false };
          navigate(ROUTES.wirelessClient);
        }}
      />

      <WifiConfigPanel radio={editing} onClose={() => setEditing(null)} />

      <ConfirmDialog
        open={confirmOff}
        title="Turn off all Wi-Fi?"
        confirmLabel="Turn off"
        busyLabel="Turning off…"
        tone="danger"
        onClose={() => setConfirmOff(false)}
        onConfirm={() => setAll(false)}
      >
        Every wireless device will disconnect, including this one if you’re on Wi-Fi. You’ll need a wired connection to turn it back on.
      </ConfirmDialog>
    </div>
  );
}

function VirtualRow({ radio, onConfigure }: { radio: RadioInfo; onConfigure: () => void }) {
  const { setRadioEnabled } = useWifi();
  const [toggle, busy] = useAction((v: boolean) => setRadioEnabled(radio, v));
  return (
    <li className="list-item" style={{ flexWrap: 'wrap' }}>
      <span className="device-icon" aria-hidden>
        <Wifi size={18} />
      </span>
      <span className="list-item-main">
        <span style={{ fontWeight: 600, display: 'block' }} className="truncate">
          {radio.ssid}
        </span>
        <span className="muted" style={{ fontSize: 13 }}>
          {radio.band} · {modeLabel(radio.mode)} · {securityLabel(radio.securityMode)}
        </span>
      </span>
      <Button size="sm" variant="ghost" icon={<Settings2 size={15} />} onClick={onConfigure}>
        Configure
      </Button>
      <Toggle label={`${radio.ssid} network`} checked={radio.enabled} busy={busy} onChange={(v) => void toggle(v)} />
    </li>
  );
}
