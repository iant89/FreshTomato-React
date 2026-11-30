import { useMemo, useState } from 'react';
import { Copy, Info } from 'lucide-react';
import { assignmentLabel, decodeMac, lookupVendor, type DecodedMac } from '../../lib/mac-decode';
import { Button } from '../common/Button';
import { Callout } from '../common/Card';
import { Modal } from '../common/Overlay';

/**
 * Clickable MAC address: reads as plain text, opens the decoder when clicked.
 * Used in the clients table, the client cards and the details drawer.
 */
export function MacAddressButton({ mac, label, onOpen }: { mac: string; label?: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="mac-link mono"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      title="Decode this MAC address"
      aria-label={`MAC address ${mac}${label ? ` for ${label}` : ''}. Decode it`}
      aria-haspopup="dialog"
    >
      {mac}
    </button>
  );
}

function BitRow({ mac }: { mac: DecodedMac }) {
  const flagBits = mac.firstOctetFlags;
  return (
    <div className="mac-octets">
      {mac.octets.map((o, i) => (
        <div key={o.index} className={`mac-octet${o.inOui ? ' is-oui' : ''}`}>
          <div className="mac-octet-head">
            <span className="mac-octet-pos">Octet {o.index}</span>
            <span className="mac-octet-kind">{o.inOui ? 'OUI' : 'NIC'}</span>
          </div>
          <div className="mac-octet-hex mono">{o.hex}</div>
          <div className="mac-octet-dec num">{o.decimal}</div>
          <div className="mac-octet-bits mono">
            {o.bits.split('').map((bit, b) => {
              // In octet 1 the two least significant bits are the I/G and U/L flags.
              const flag = i === 0 && b === 6 ? 'I/G' : i === 0 && b === 7 ? 'U/L' : null;
              return (
                <span key={b} className={`mac-bit${flag ? ' is-flag' : ''}${bit === '1' ? ' is-set' : ''}`} title={flag ?? undefined}>
                  {bit}
                  {flag && <em>{flag}</em>}
                </span>
              );
            })}
          </div>
        </div>
      ))}
      <p className="field-hint mac-legend">
        <strong>I/G</strong> (individual/group): 0 = addresses one station, 1 = multicast group. <strong>U/L</strong> (universal/local): 0 = burned-in by the vendor
        ({flagBits.local ? '1 here, so this address was assigned locally, e.g. by a virtual adapter or privacy feature' : '1 = assigned locally, e.g. a virtual adapter or a randomised MAC'}).
      </p>
    </div>
  );
}

function CopyRow({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked (older browsers / insecure origin) */
    }
  };
  return (
    <div className="row">
      <div className="row-label">
        <span>{label}</span>
      </div>
      <div className="flex items-center gap-8" style={{ minWidth: 0 }}>
        <span className={`row-value${mono ? ' mono' : ''}`} style={{ textAlign: 'right' }}>
          {value}
        </span>
        <Button size="sm" variant="ghost" icon={<Copy size={14} />} onClick={() => void copy()} aria-label={`Copy ${label}`}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  );
}

function MacBody({ mac }: { mac: DecodedMac }) {
  const vendor = useMemo(() => lookupVendor(mac.oui), [mac.oui]);

  if (!mac.valid) {
    return (
      <div className="stack">
        <Callout tone="warning" icon={<Info size={16} />}>
          {mac.problem} Showing what could be read: {mac.hex || 'nothing'}.
        </Callout>
        <div className="rows">
          <CopyRow label="Raw value" value={mac.hex || '—'} />
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="rows">
        <div className="row">
          <div className="row-label">
            <span>Address</span>
            <span className="row-hint">48 bits, written as six hex octets</span>
          </div>
          <span className="row-value mono" style={{ fontSize: 16, fontWeight: 600 }}>
            {mac.normalized}
          </span>
        </div>
        <div className="row">
          <div className="row-label">
            <span>Type</span>
            <span className="row-hint">
              {mac.assignment === 'oui'
                ? 'Globally unique, assigned from an IEEE vendor block'
                : mac.assignment === 'local'
                  ? 'Not from a vendor block — set locally by software'
                  : mac.assignment === 'multicast'
                    ? 'Group address, not a single device'
                    : 'Sent to every station on the segment'}
            </span>
          </div>
          <span className="row-value">{assignmentLabel({ ...mac, vendor })}</span>
        </div>
        <div className="row">
          <div className="row-label">
            <span>OUI</span>
            <span className="row-hint">First three octets (24 bits), the vendor block</span>
          </div>
          <span className="row-value mono">{mac.oui}</span>
        </div>
        <div className="row">
          <div className="row-label">
            <span>Vendor</span>
            <span className="row-hint">{vendor ? 'From the IEEE registry (24-bit OUI)' : 'Prefix not in the built-in registry'}</span>
          </div>
          <span className="row-value">{vendor?.name ?? 'Unknown'}</span>
        </div>
        <div className="row">
          <div className="row-label">
            <span>NIC part</span>
            <span className="row-hint">Last three octets, chosen by the vendor</span>
          </div>
          <span className="row-value mono">{mac.nic}</span>
        </div>
      </div>

      <div>
        <h3 className="overlay-subtitle">Bit pattern</h3>
        <BitRow mac={mac} />
      </div>

      <div>
        <h3 className="overlay-subtitle">Also written as</h3>
        <div className="rows">
          <CopyRow label="Colon (canonical)" value={mac.formats.canonical} />
          <CopyRow label="Hyphen (Windows)" value={mac.formats.hyphen} />
          <CopyRow label="Dotted (Cisco)" value={mac.formats.cisco} />
          <CopyRow label="Plain hex" value={mac.formats.bare} />
          <CopyRow label="Decimal octets" value={mac.formats.decimal} />
          <CopyRow label="Binary" value={mac.formats.binary} />
          <CopyRow label="48-bit integer" value={mac.integer} mono />
        </div>
      </div>
    </div>
  );
}

/** Modal that decodes a MAC address: vendor block, flag bits and alternate notations. */
export function MacAddressModal({ mac, deviceName, open, onClose }: { mac: string; deviceName?: string; open: boolean; onClose: () => void }) {
  const decoded = useMemo(() => decodeMac(mac), [mac]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title="MAC Address"
      description={
        <>
          <span className="mono">{decoded.valid ? decoded.normalized : mac}</span>
          {deviceName ? ` · ${deviceName}` : ''}
        </>
      }
      footer={<Button onClick={onClose}>Close</Button>}
    >
      <MacBody mac={decoded} />
    </Modal>
  );
}
