import { useEffect, useState } from 'react';
import { ChevronRight, Info, Power, ShieldCheck, ShieldOff, Trash2 } from 'lucide-react';
import type { ClientDevice, DeviceType } from '../../services/types';
import { DEVICE_TYPE_LABELS, rssiLabel } from '../../services/format';
import { useAction } from '../../hooks/useRouter';
import { useDevices } from '../../hooks/useDevices';
import { Button } from '../common/Button';
import { Callout, Row } from '../common/Card';
import { DeviceIcon } from '../common/DeviceIcon';
import { SelectField, TextField } from '../common/Field';
import { SignalBars } from '../common/Meter';
import { Drawer } from '../common/Overlay';
import { ClientStatus, connectionText, InternetToggle } from './ClientStatus';
import { MacAddressButton, MacAddressModal } from './MacAddressInfo';

export function ClientDetails({ device, onClose }: { device: ClientDevice | null; onClose: () => void }) {
  const { setInternetAccess, wake, setAlias, removeManualDevice } = useDevices();
  const [name, setName] = useState('');
  const [type, setType] = useState<DeviceType>('unknown');
  const [macOpen, setMacOpen] = useState(false);
  const [toggleAccess, toggling] = useAction((allow: boolean) => setInternetAccess(device!, allow));
  const [sendWake, waking] = useAction(() => wake(device!));

  useEffect(() => {
    if (device) {
      setName(device.name);
      setType(device.type);
    }
  }, [device?.mac]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!device) return null;
  const blocked = Boolean(device.blockedBy);
  const customised = name.trim() !== device.name || type !== device.type;

  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-12">
          <DeviceIcon type={device.type} blocked={blocked} large />
          <span style={{ minWidth: 0 }}>
            <span className="truncate" style={{ display: 'block' }}>
              {device.name}
            </span>
            <span style={{ fontSize: 14, fontWeight: 500 }}>
              <ClientStatus device={device} />
            </span>
          </span>
        </span>
      }
    >
      {blocked && (
        <Callout tone="danger" icon={<ShieldOff size={16} />}>
          <strong>Internet access is blocked.</strong> Local network access remains available.
          {device.blockedBy === 'rule' && ' Blocked by an always-on access rule.'}
        </Callout>
      )}

      <section className="drawer-section" aria-labelledby="cd-device">
        <h3 className="drawer-section-title" id="cd-device">
          Device
        </h3>
        <div className="rows">
          <Row label="IP Address">
            <span className="mono">{device.ip || '—'}</span>
          </Row>
          <Row label="MAC Address">
            <MacAddressButton mac={device.mac} label={device.name} onOpen={() => setMacOpen(true)} />
          </Row>
          <Row label="Interface">
            <span className="mono">{device.wirelessIfname ?? device.iface}</span>
          </Row>
          <Row label="Address type">{device.source === 'static' ? 'Reserved (static)' : device.source === 'dhcp' ? 'DHCP' : device.isManual ? 'Added manually' : 'Detected'}</Row>
        </div>
      </section>

      <section className="drawer-section" aria-labelledby="cd-net">
        <h3 className="drawer-section-title" id="cd-net">
          Network
        </h3>
        <div className="rows">
          <Row label="Connection">{device.connection === 'wireless' ? 'Wireless' : device.connection === 'wired' ? 'Wired' : 'Unknown'}</Row>
          {device.connection === 'wireless' && <Row label="Band">{connectionText(device).replace('Wi-Fi · ', '')}</Row>}
          {device.rssi !== undefined && (
            <Row label="Signal">
              <span className="flex items-center gap-8" style={{ justifyContent: 'flex-end' }}>
                <SignalBars rssi={device.rssi} /> {rssiLabel(device.rssi)} <span className="faint num">({device.rssi} dBm)</span>
              </span>
            </Row>
          )}
        </div>
      </section>

      <section className="drawer-section" aria-labelledby="cd-inet">
        <h3 className="drawer-section-title" id="cd-inet">
          Internet
        </h3>
        <div className="rows">
          <div className="row">
            <div className="row-label">
              <span>Internet Access</span>
              <span className="row-hint">{blocked ? 'Blocked' : 'Allowed'}</span>
            </div>
            <InternetToggle device={device} showState />
          </div>
          {device.scheduledRuleSlots.length > 0 && <Row label="Schedules" hint="Access rules with a schedule apply to this device.">{device.scheduledRuleSlots.length}</Row>}
        </div>
      </section>

      <section className="drawer-section" aria-labelledby="cd-actions">
        <h3 className="drawer-section-title" id="cd-actions">
          Actions
        </h3>
        <div className="stack" style={{ gap: 8 }}>
          <Button block icon={<Power size={16} />} loading={waking} loadingText="Sending…" onClick={() => void sendWake()}>
            Wake Device
          </Button>
          {blocked ? (
            <Button block variant="success" icon={<ShieldCheck size={16} />} loading={toggling} loadingText="Restoring…" onClick={() => void toggleAccess(true)}>
              Allow Internet Access
            </Button>
          ) : (
            <Button block variant="danger" icon={<ShieldOff size={16} />} loading={toggling} loadingText="Blocking…" onClick={() => void toggleAccess(false)}>
              Block Internet Access
            </Button>
          )}
        </div>
      </section>

      <details className="advanced">
        <summary>
          <ChevronRight size={16} aria-hidden /> Customize
        </summary>
        <div className="stack" style={{ marginTop: 8 }}>
          <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={48} />
          <SelectField
            label="Device type"
            value={type}
            onChange={(e) => setType(e.target.value as DeviceType)}
            options={(Object.keys(DEVICE_TYPE_LABELS) as DeviceType[]).map((t) => ({ value: t, label: DEVICE_TYPE_LABELS[t] }))}
          />
          <p className="field-hint flex gap-8">
            <Info size={14} aria-hidden style={{ flex: 'none', marginTop: 2 }} /> Saved in this browser only; the router’s hostname isn’t changed.
          </p>
          <div className="flex gap-8 wrap">
            <Button variant="primary" size="sm" disabled={!customised} onClick={() => setAlias(device.mac, { name, type })}>
              Save
            </Button>
            {device.isManual && (
              <Button
                size="sm"
                variant="danger"
                icon={<Trash2 size={15} />}
                onClick={() => {
                  removeManualDevice(device.mac);
                  onClose();
                }}
              >
                Remove from list
              </Button>
            )}
          </div>
        </div>
      </details>

      <MacAddressModal mac={device.mac} deviceName={device.name} open={macOpen} onClose={() => setMacOpen(false)} />
    </Drawer>
  );
}
