import { useEffect, useState } from 'react';
import { Radar } from 'lucide-react';
import type { RadioInfo, WifiScanResult } from '../../lib/freshtomato-client';
import { useWifi } from '../../hooks/useWifi';
import { rssiLabel } from '../../services/format';
import { Button } from '../common/Button';
import { Card, CardHead } from '../common/Card';
import { Segmented } from '../common/Field';
import { SignalBars } from '../common/Meter';
import { EmptyState, LoadingState } from '../common/States';

interface Props {
  /** When provided, rows become selectable (used by the Wireless Client wizard). */
  onSelect?: (network: WifiScanResult, radio: RadioInfo) => void;
  selectedSsid?: string;
  radio?: RadioInfo | null;
  onRadioChange?: (r: RadioInfo) => void;
  title?: string;
  embedded?: boolean;
}

export function WifiScanner({ onSelect, selectedSsid, radio: controlledRadio, onRadioChange, title = 'Nearby Networks', embedded }: Props) {
  const { physical, scanWifi } = useWifi();
  const [localRadio, setLocalRadio] = useState<string>('');
  const prefix = controlledRadio?.nvramPrefix ?? localRadio;
  const radio = physical.find((r) => r.nvramPrefix === prefix) ?? physical[0] ?? null;
  const [results, setResults] = useState<WifiScanResult[] | null>(null);
  const [scanning, setScanning] = useState(false);

  useEffect(() => setResults(null), [radio?.nvramPrefix]);

  const scan = async () => {
    if (!radio) return;
    setScanning(true);
    const res = await scanWifi(radio);
    setScanning(false);
    if (res) setResults(res);
  };

  const body = (
    <>
      <div className="flex items-center justify-between gap-12 wrap">
        {physical.length > 1 ? (
          <Segmented
            label="Scan using radio"
            value={radio?.nvramPrefix ?? ''}
            onChange={(v) => {
              const r = physical.find((p) => p.nvramPrefix === v);
              if (!r) return;
              if (onRadioChange) onRadioChange(r);
              else setLocalRadio(v);
            }}
            options={physical.map((r) => ({ value: r.nvramPrefix, label: r.band }))}
          />
        ) : (
          <span />
        )}
        <Button variant={results ? 'default' : 'primary'} icon={<Radar size={16} />} loading={scanning} loadingText="Scanning Wi-Fi…" onClick={scan} disabled={!radio}>
          {results ? 'Scan again' : 'Scan'}
        </Button>
      </div>

      <div className="mt-12">
        {scanning && !results ? (
          <LoadingState label="Scanning Wi-Fi… this takes a few seconds" />
        ) : !results ? (
          <p className="muted" style={{ padding: '12px 0' }}>
            Scanning briefly interrupts Wi-Fi on the selected radio.
          </p>
        ) : results.length === 0 ? (
          <EmptyState icon={<Radar size={22} />} title="No networks found">
            Try the other band or move the router.
          </EmptyState>
        ) : (
          <div className="card card--flush" style={{ background: 'var(--bg)' }} role={onSelect ? 'listbox' : 'list'} aria-label="Nearby networks">
            <div className="list-item faint" style={{ minHeight: 38, fontSize: 11.5, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }} aria-hidden>
              <span className="list-item-main">Network</span>
              <span style={{ width: 90 }}>Signal</span>
              <span style={{ width: 64, textAlign: 'right' }}>Channel</span>
            </div>
            {results.map((n) => {
              const content = (
                <>
                  <span className="list-item-main">
                    <span className="truncate" style={{ display: 'block', fontWeight: 550 }}>
                      {n.ssid}
                    </span>
                    <span className="faint mono" style={{ fontSize: 12 }}>
                      {n.bssid}
                    </span>
                  </span>
                  <span style={{ width: 90 }} className="flex items-center gap-8">
                    <SignalBars rssi={n.rssi} />
                    <span className="faint" style={{ fontSize: 12 }}>
                      {rssiLabel(n.rssi)}
                    </span>
                  </span>
                  <span style={{ width: 64, textAlign: 'right' }} className="num">
                    <span className="sr-only">Channel </span>
                    {n.channel}
                  </span>
                </>
              );
              return onSelect && radio ? (
                <button key={n.bssid || n.ssid} type="button" role="option" className="list-item" aria-selected={selectedSsid === n.ssid} onClick={() => onSelect(n, radio)}>
                  {content}
                </button>
              ) : (
                <div key={n.bssid || n.ssid} role="listitem" className="list-item">
                  {content}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );

  if (embedded) return body;
  return (
    <Card>
      <CardHead label={title} icon={<Radar size={15} />} desc="See which networks are nearby and how crowded each channel is." />
      {body}
    </Card>
  );
}
