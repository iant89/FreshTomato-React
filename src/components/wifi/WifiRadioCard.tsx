import { Settings2, Wifi, WifiOff } from 'lucide-react';
import type { RadioInfo } from '../../lib/freshtomato-client';
import { useAction } from '../../hooks/useRouter';
import { useWifi } from '../../hooks/useWifi';
import { useRouterStatus } from '../../hooks/useRouterStatus';
import { StatusText } from '../common/Badge';
import { Button } from '../common/Button';
import { Card } from '../common/Card';
import { Toggle } from '../common/Toggle';
import { channelLabel, modeLabel, radioTitle, securityLabel } from './labels';

export function WifiRadioCard({ radio, onConfigure }: { radio: RadioInfo; onConfigure: () => void }) {
  const { setRadioEnabled, physical } = useWifi();
  const { live } = useRouterStatus();
  // FreshTomato lists live stats in wl0, wl1… order, matching the physical radios sorted by prefix
  const stats = live?.radios[physical.findIndex((r) => r.nvramPrefix === radio.nvramPrefix)];
  const configuredWidth = radio.bandwidth;
  const [toggle, busy] = useAction((v: boolean) => setRadioEnabled(radio, v));
  const isClient = radio.mode === 'sta';

  return (
    <Card>
      <div className="card-head">
        <div>
          <div className="card-label">
            {radio.enabled ? <Wifi size={15} aria-hidden /> : <WifiOff size={15} aria-hidden />}
            {radioTitle(radio)}
          </div>
          <div className="mt-8">
            <StatusText tone={radio.enabled ? 'success' : 'neutral'}>{radio.enabled ? (isClient ? 'Connected as client' : 'Enabled') : 'Disabled'}</StatusText>
          </div>
        </div>
        <Toggle label={`${radioTitle(radio)} radio`} checked={radio.enabled} busy={busy} onChange={(v) => void toggle(v)} />
      </div>
      <dl className="kv">
        <dt>{isClient ? 'Upstream' : 'SSID'}</dt>
        <dd style={{ fontWeight: 600 }}>{radio.ssid || '—'}</dd>
        <dt>Channel</dt>
        <dd>{channelLabel(radio.channel)}</dd>
        <dt>Security</dt>
        <dd>{securityLabel(radio.securityMode)}</dd>
        <dt>Mode</dt>
        <dd>{modeLabel(radio.mode)}</dd>
      </dl>
      {stats && radio.enabled && (
        <dl className="kv mt-12" style={{ paddingTop: 12, borderTop: '1px solid var(--border)' }} aria-label="Live radio status">
          <dt>Live channel</dt>
          <dd>
            {stats.channel < 0 ? 'Scanning…' : stats.channel || 'Auto'}
            {stats.mhz ? <span className="faint"> · {(stats.mhz / 1000).toFixed(3)} GHz</span> : null}
          </dd>
          <dt>Width</dt>
          <dd>
            {stats.widthMhz ? `${stats.widthMhz} MHz` : 'Auto'}
            {configuredWidth && stats.widthMhz && configuredWidth !== stats.widthMhz ? <span className="faint"> (set to {configuredWidth} MHz)</span> : null}
          </dd>
          {stats.rateMbps !== null && (
            <>
              <dt>PHY rate</dt>
              <dd>{stats.rateMbps} Mbps</dd>
            </>
          )}
          {stats.noiseDbm !== null && (
            <>
              <dt>Noise</dt>
              <dd>{stats.noiseDbm} dBm</dd>
            </>
          )}
          {stats.interference && (
            <>
              <dt>Interference</dt>
              <dd style={{ color: stats.interference === 'severe' ? 'var(--warning)' : undefined }}>{stats.interference === 'severe' ? 'Severe' : 'Acceptable'}</dd>
            </>
          )}
        </dl>
      )}
      <div className="card-foot">
        <Button icon={<Settings2 size={16} />} onClick={onConfigure}>
          Configure
        </Button>
      </div>
    </Card>
  );
}
