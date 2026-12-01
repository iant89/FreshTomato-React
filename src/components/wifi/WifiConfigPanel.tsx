import { useEffect, useState } from 'react';
import { ChevronRight, Info, TriangleAlert } from 'lucide-react';
import { ROUTES } from '../../app/router';
import type { RadioInfo, WirelessMode, WirelessSecurityMode } from '../../lib/freshtomato-client';
import { useUi } from '../../app/ui';
import { useWifi } from '../../hooks/useWifi';
import { routerService } from '../../services/routerService';
import { Button } from '../common/Button';
import { Callout } from '../common/Card';
import { PasswordField, SelectField, TextField } from '../common/Field';
import { Link } from '../common/Link';
import { Drawer } from '../common/Overlay';
import { Toggle } from '../common/Toggle';
import { MODE_LABELS, SECURITY_LABELS, channelsFor, radioTitle } from './labels';

interface Props {
  radio: RadioInfo | null;
  onClose: () => void;
}

export function WifiConfigPanel({ radio, onClose }: Props) {
  const { applyRadioSettings } = useWifi();
  const advanced = useUi((s) => s.advanced);
  const [mode, setMode] = useState<WirelessMode>('ap');
  const [ssid, setSsid] = useState('');
  const [channel, setChannel] = useState('0');
  const [security, setSecurity] = useState<WirelessSecurityMode>('wpa2_personal');
  const [key, setKey] = useState('');
  const [crypto, setCrypto] = useState<'aes' | 'tkip' | 'tkip+aes'>('aes');
  const [width, setWidth] = useState<20 | 40 | 80>(20);
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  /** null = still loading, 'fallback' = driver list unavailable */
  const [driverChannels, setDriverChannels] = useState<string[] | 'fallback' | null>(null);

  useEffect(() => {
    if (!radio || radio.isVirtual) return;
    let cancelled = false;
    setDriverChannels(null);
    void routerService.getChannelOptions(radio, width).then((list) => {
      if (!cancelled) setDriverChannels(list ?? 'fallback');
    });
    return () => {
      cancelled = true;
    };
  }, [radio, width]);

  useEffect(() => {
    if (!radio) return;
    setMode((radio.mode as WirelessMode) || 'ap');
    setSsid(radio.ssid);
    setChannel(radio.channel || '0');
    setSecurity(((radio.securityMode as WirelessSecurityMode) || 'wpa2_personal') as WirelessSecurityMode);
    setKey('');
    setCrypto(radio.crypto || 'aes');
    setWidth(radio.bandwidth ?? 20);
    setEnabled(radio.enabled);
  }, [radio]);

  if (!radio) return null;

  const ssidError = !ssid.trim() ? 'Network name is required' : new TextEncoder().encode(ssid).length > 32 ? 'Maximum 32 characters' : null;
  const keyChanged = key !== '';
  const keyError =
    security !== 'disabled' && keyChanged && (key.length < 8 || key.length > 63) ? 'Password must be 8–63 characters' : null;
  const widthLabel = radio.bandwidth ? `${radio.bandwidth} MHz${radio.bandwidth === 40 ? ` (${radio.sideband} sideband)` : ''}` : 'current width';
  const channelOptions =
    Array.isArray(driverChannels)
      ? [{ value: '0', label: 'Auto' }, ...driverChannels.map((c) => ({ value: c, label: `Channel ${c}` }))]
      : channelsFor(radio);
  const channelInvalid = Array.isArray(driverChannels) && channel !== '0' && !driverChannels.includes(channel);
  const valid = !ssidError && !keyError && !channelInvalid && driverChannels !== null;

  const apply = async () => {
    setSaving(true);
    const ok = await applyRadioSettings(radio, {
      mode,
      ssid: ssid.trim(),
      channel,
      securityMode: security,
      wpaKey: security === 'disabled' ? undefined : keyChanged ? key : undefined,
      crypto,
      bandwidth: !radio.isVirtual && width !== (radio.bandwidth ?? 20) ? width : undefined,
      enabled,
    });
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title="Wireless Network"
      description={`${radioTitle(radio)}${radio.isVirtual ? ' · Guest / additional network' : ''}`}
      footerBetween
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={apply} disabled={!valid} loading={saving} loadingText="Applying…">
            Apply
          </Button>
        </>
      }
    >
      <div className="rows">
        <div className="row">
          <div className="row-label">
            <span>Radio</span>
            <span className="row-hint">{radio.band}</span>
          </div>
          <Toggle label="Radio on" checked={enabled} onChange={setEnabled} showState />
        </div>
      </div>

      {advanced && !radio.isVirtual && (
        <SelectField
          label="Mode"
          value={mode}
          onChange={(e) => setMode(e.target.value as WirelessMode)}
          options={(Object.keys(MODE_LABELS) as WirelessMode[]).map((m) => ({ value: m, label: MODE_LABELS[m] }))}
        />
      )}
      {mode === 'sta' && radio.mode !== 'sta' && (
        <Callout tone="info" icon={<Info size={16} />}>
          To use another Wi-Fi network as your internet connection, the <Link to={ROUTES.wirelessClient}>Wireless Client setup</Link> configures both radios for you.
        </Callout>
      )}

      <TextField label={mode === 'sta' ? 'Upstream network (SSID)' : 'Network name (SSID)'} value={ssid} onChange={(e) => setSsid(e.target.value)} error={ssidError} maxLength={32} autoComplete="off" spellCheck={false} />

      {advanced && (
      <SelectField
        label="Channel"
        value={channel}
        onChange={(e) => setChannel(e.target.value)}
        options={channelInvalid ? [{ value: channel, label: `Channel ${channel} (not allowed)` }, ...channelOptions] : channelOptions}
        disabled={radio.isVirtual || driverChannels === null}
        hint={
          radio.isVirtual
            ? 'Shares the channel of its parent radio.'
            : driverChannels === null
              ? 'Reading allowed channels from the radio…'
              : driverChannels === 'fallback'
                ? 'Couldn’t read the radio’s allowed channels; Auto is the safest choice.'
                : `Channels the radio allows for its country setting at ${widthLabel}.`
        }
      />
      )}
      {advanced && channelInvalid && (
        <Callout tone="warning" icon={<TriangleAlert size={16} />}>
          Channel {channel} isn’t allowed at {widthLabel}. Pick another channel or Auto.
        </Callout>
      )}

      <SelectField
        label="Security"
        value={security}
        onChange={(e) => setSecurity(e.target.value as WirelessSecurityMode)}
        options={(Object.keys(SECURITY_LABELS) as WirelessSecurityMode[]).map((s) => ({ value: s, label: SECURITY_LABELS[s] }))}
      />

      {security !== 'disabled' ? (
        <PasswordField label="Password" value={key} onChange={(e) => setKey(e.target.value)} error={keyError} placeholder="Leave empty to keep current password" />
      ) : (
        <Callout tone="warning" icon={<TriangleAlert size={16} />}>
          Anyone nearby will be able to join this network.
        </Callout>
      )}

      <details className="advanced">
        <summary>
          <ChevronRight size={16} aria-hidden /> Advanced
        </summary>
        {advanced && !radio.isVirtual && (
          <SelectField
            label="Channel width"
            value={String(width)}
            onChange={(e) => setWidth(Number(e.target.value) as 20 | 40 | 80)}
            options={[
              { value: '20', label: '20 MHz' },
              { value: '40', label: '40 MHz' },
              { value: '80', label: '80 MHz' },
            ]}
            hint="Changing width resets the channel list for the new width."
          />
        )}
        {advanced && (
          <SelectField
            label="Cipher"
            value={crypto}
            onChange={(e) => setCrypto(e.target.value as 'aes' | 'tkip' | 'tkip+aes')}
            options={[
              { value: 'aes', label: 'AES (CCMP)' },
              { value: 'tkip', label: 'TKIP (legacy)' },
              { value: 'tkip+aes', label: 'TKIP + AES' },
            ]}
          />
        )}
        <dl className="kv" style={{ marginTop: 12 }}>
          <dt>Interface</dt>
          <dd className="mono">{radio.ifname}</dd>
          <dt>NVRAM prefix</dt>
          <dd className="mono">{radio.nvramPrefix}</dd>
          <dt>TX power (raw NVRAM value)</dt>
          <dd className="mono">{radio.txPower ?? '—'}</dd>
        </dl>
        <p className="field-hint mt-12">Channel width, transmit power and other radio options remain in FreshTomato’s classic interface.</p>
      </details>

      <Callout tone="info" icon={<Info size={16} />}>
        Devices on this network will disconnect briefly while wireless restarts.
      </Callout>
    </Drawer>
  );
}
