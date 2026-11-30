import { useMemo, useState } from 'react';
import { MonitorSmartphone, Plus, RefreshCw, Search } from 'lucide-react';
import type { ClientDevice, DeviceType } from '../../services/types';
import { DEVICE_TYPE_LABELS } from '../../services/format';
import { useDevices } from '../../hooks/useDevices';
import { useIsMobile } from '../../hooks/useMediaQuery';
import { Button } from '../common/Button';
import { PageHeader } from '../common/Card';
import { SelectField, TextField } from '../common/Field';
import { Modal } from '../common/Overlay';
import { EmptyState, ErrorState, LoadingState } from '../common/States';
import { ClientCard } from './ClientCard';
import { ClientDetails } from './ClientDetails';
import { ClientTable } from './ClientTable';
import { MacAddressModal } from './MacAddressInfo';

type Filter = 'all' | 'online' | 'blocked' | 'wired' | 'wireless';

export function ClientsPage() {
  const { devices, state, counts, refresh, addManualDevice } = useDevices();
  const mobile = useIsMobile();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [openMac, setOpenMac] = useState<string | null>(null);
  const [decodeMac, setDecodeMac] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return devices.filter((d) => {
      if (filter === 'online' && !d.online) return false;
      if (filter === 'blocked' && !d.blockedBy) return false;
      if (filter === 'wired' && d.connection !== 'wired') return false;
      if (filter === 'wireless' && d.connection !== 'wireless') return false;
      if (!q) return true;
      return d.name.toLowerCase().includes(q) || d.hostname.toLowerCase().includes(q) || d.ip.includes(q) || d.mac.toLowerCase().includes(q);
    });
  }, [devices, query, filter]);

  const open = devices.find((d) => d.mac === openMac) ?? null;
  // The decoder works from the MAC alone, so it still opens if the device goes offline mid-click.
  const decoding = devices.find((d) => d.mac === decodeMac) ?? null;
  const filters: { id: Filter; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: counts.total },
    { id: 'online', label: 'Online', count: counts.online },
    { id: 'blocked', label: 'Blocked', count: counts.blocked },
    { id: 'wired', label: 'Wired', count: counts.wired },
    { id: 'wireless', label: 'Wireless', count: counts.wireless },
  ];

  const openDevice = (d: ClientDevice) => setOpenMac(d.mac);

  return (
    <div className="page stack">
      <PageHeader
        title="Clients"
        desc={state === 'ready' || devices.length ? `${counts.online} device${counts.online === 1 ? '' : 's'} connected` : 'Loading clients…'}
        actions={
          <>
            <Button icon={<Plus size={16} />} onClick={() => setAdding(true)}>
              Add device
            </Button>
            <Button icon={<RefreshCw size={16} className={state === 'loading' ? 'spin' : undefined} />} onClick={() => void refresh()} disabled={state === 'loading'}>
              Refresh
            </Button>
          </>
        }
      />

      <div className="flex gap-12 wrap items-center">
        <div className="search grow" style={{ minWidth: 220 }}>
          <Search size={17} aria-hidden />
          <input className="input" type="search" placeholder="Search devices…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search devices" />
        </div>
      </div>
      <div className="chips" role="group" aria-label="Filter devices">
        {filters.map((f) => (
          <button key={f.id} type="button" className="chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
            {f.label} <span className="chip-count num">{f.count}</span>
          </button>
        ))}
      </div>

      {state === 'error' && devices.length === 0 ? (
        <ErrorState title="Couldn’t load clients" onRetry={() => void refresh()} />
      ) : devices.length === 0 && state !== 'ready' ? (
        <LoadingState label="Loading clients…" />
      ) : filtered.length === 0 ? (
        <EmptyState icon={<MonitorSmartphone size={22} />} title={devices.length ? 'No matching devices' : 'No devices found'}>
          {devices.length ? 'Try a different search or filter.' : 'Devices appear here once they connect to the router.'}
        </EmptyState>
      ) : mobile ? (
        <div className="client-cards">
          {filtered.map((d) => (
            <ClientCard key={d.mac} device={d} onOpen={() => openDevice(d)} onOpenMac={() => setDecodeMac(d.mac)} />
          ))}
        </div>
      ) : (
        <ClientTable devices={filtered} onOpen={openDevice} onOpenMac={(d) => setDecodeMac(d.mac)} />
      )}

      <ClientDetails device={open} onClose={() => setOpenMac(null)} />
      <MacAddressModal
        mac={decodeMac ?? ''}
        deviceName={decoding?.name}
        open={decodeMac !== null}
        onClose={() => setDecodeMac(null)}
      />
      <AddDeviceModal open={adding} onClose={() => setAdding(false)} onAdd={addManualDevice} />
    </div>
  );
}

function AddDeviceModal({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd: ReturnType<typeof useDevices>['addManualDevice'] }) {
  const [name, setName] = useState('');
  const [mac, setMac] = useState('');
  const [ip, setIp] = useState('');
  const [type, setType] = useState<DeviceType>('unknown');
  const valid = name.trim() && mac.replace(/[^a-fA-F0-9]/g, '').length === 12;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add device"
      description="Add a device that isn’t online yet so you can manage its internet access."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!valid}
            onClick={() => {
              if (onAdd({ name, mac, ip, type })) {
                setName('');
                setMac('');
                setIp('');
                onClose();
              }
            }}
          >
            Add
          </Button>
        </>
      }
    >
      <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} data-autofocus />
      <TextField label="MAC Address" value={mac} onChange={(e) => setMac(e.target.value)} placeholder="A8:23:FE:41:9B:02" className="input mono" autoComplete="off" spellCheck={false} />
      <div className="form-grid">
        <TextField label="IP Address (optional)" value={ip} onChange={(e) => setIp(e.target.value)} inputMode="decimal" />
        <SelectField label="Type" value={type} onChange={(e) => setType(e.target.value as DeviceType)} options={(Object.keys(DEVICE_TYPE_LABELS) as DeviceType[]).map((t) => ({ value: t, label: DEVICE_TYPE_LABELS[t] }))} />
      </div>
    </Modal>
  );
}
