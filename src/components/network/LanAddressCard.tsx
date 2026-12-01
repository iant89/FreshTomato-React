import { useMemo, useState } from 'react';
import { Router, TriangleAlert } from 'lucide-react';
import { isValidIpv4 } from '../../lib/freshtomato-client';
import { useAction } from '../../hooks/useRouter';
import { useLan } from '../../hooks/useLan';
import { routerService } from '../../services/routerService';
import { Button } from '../common/Button';
import { Callout, Card, CardHead, Row } from '../common/Card';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { TextField } from '../common/Field';

const toInt = (ip: string) => ip.split('.').reduce((acc, o) => (acc << 8) + Number(o), 0) >>> 0;
const toIp = (n: number) => [24, 16, 8, 0].map((sh) => (n >>> sh) & 255).join('.');
const isPrivate = (ip: string) => {
  const n = toInt(ip);
  return (
    (n >>> 24) === 10 || (n >>> 20) === ((172 << 4) | 1) || (n >>> 16) === ((192 << 8) | 168)
  );
};

/** Suggests a DHCP range inside the new subnet, keeping the old range's host numbers. */
function suggestRange(ip: string, mask: string, oldStart: string, oldEnd: string) {
  const m = toInt(mask);
  const net = (toInt(ip) & m) >>> 0;
  const hostsOf = (ipv: string) => ipv.split('.')[3] || '100';
  const start = Math.min(Math.max(Number(hostsOf(oldStart)) || 100, 2), 254);
  const end = Math.min(Math.max(Number(hostsOf(oldEnd)) || 149, start + 1), 254);
  return { start: toIp((net | start) >>> 0), end: toIp((net | end) >>> 0) };
}

/**
 * Advanced. Moves the router's own LAN address. Your connection to the router ends when
 * the change applies, so the card shows the address to reconnect at.
 */
export function LanAddressCard() {
  const { lan } = useLan();
  const [draft, setDraft] = useState<{ ipaddr: string; netmask: string; gateway: string; dhcpStart: string; dhcpEnd: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [applied, setApplied] = useState<string | null>(null);
  const [change, changing] = useAction(async (d: NonNullable<typeof draft>) =>
    routerService.changeLanAddress({
      ipaddr: d.ipaddr,
      netmask: d.netmask,
      gateway: d.gateway || undefined,
      dhcpStart: d.dhcpStart,
      dhcpEnd: d.dhcpEnd,
    })
  );

  const current = lan ? { ipaddr: lan.ipaddr, netmask: lan.netmask, gateway: '', dhcpStart: lan.dhcpStart, dhcpEnd: lan.dhcpEnd } : null;
  const form = draft ?? current;

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    if (!form || !draft) return e;
    if (!isValidIpv4(draft.ipaddr) || draft.ipaddr === '0.0.0.0') e.ipaddr = 'Enter a valid IPv4 address';
    else if (!isPrivate(draft.ipaddr)) e.ipaddr = 'Use a private address such as 192.168.x.1 or 10.x.x.1';
    if (!isValidIpv4(draft.netmask)) e.netmask = 'Enter a valid subnet mask';
    if (draft.gateway && !isValidIpv4(draft.gateway)) e.gateway = 'Enter a valid IPv4 address';
    if (!e.ipaddr && !e.netmask) {
      const m = toInt(draft.netmask);
      const net = (toInt(draft.ipaddr) & m) >>> 0;
      const inside = (ip: string) => isValidIpv4(ip) && ((toInt(ip) & m) >>> 0) === net;
      if (!inside(draft.dhcpStart)) e.dhcpStart = 'Must be inside the new network';
      if (!inside(draft.dhcpEnd)) e.dhcpEnd = 'Must be inside the new network';
      if (!e.dhcpStart && !e.dhcpEnd && toInt(draft.dhcpEnd) < toInt(draft.dhcpStart)) e.dhcpEnd = 'Must be after the start';
      if (!e.dhcpStart && !e.dhcpEnd && toInt(draft.ipaddr) >= toInt(draft.dhcpStart) && toInt(draft.ipaddr) <= toInt(draft.dhcpEnd)) {
        e.ipaddr = 'The router address must not be inside the DHCP range';
      }
    }
    return e;
  }, [draft, form]);

  const dirty = Boolean(draft && current && JSON.stringify(draft) !== JSON.stringify(current));
  const canApply = dirty && Object.keys(errors).length === 0;

  const startEdit = () => {
    if (!current) return;
    setDraft({ ...current });
  };

  const onConfirm = async () => {
    if (!draft) return;
    const ok = await change(draft);
    if (ok) setApplied(draft.ipaddr);
    setConfirm(false);
  };

  const set = (k: 'ipaddr' | 'netmask' | 'gateway' | 'dhcpStart' | 'dhcpEnd') => (e: { target: { value: string } }) =>
    setDraft((d) => (d ? { ...d, [k]: e.target.value } : d));

  return (
    <Card>
      <CardHead label="Router address" icon={<Router size={15} />} desc="The address you use to reach this router on your home network." />

      {!current ? (
        <p className="muted">Loading the current address…</p>
      ) : (
        <>
          <div className="rows">
            <Row label="Current address">
              <span className="mono">
                {current.ipaddr} / {current.netmask}
              </span>
            </Row>
          </div>

          {applied && (
            <Callout tone="success" icon={<Router size={16} />}>
              The router is moving to <strong className="mono">{applied}</strong>. Your connection has ended. Reconnect at <strong className="mono">http://{applied}/</strong> once your computer has a new address (renew its DHCP lease or reconnect to the network). Then commit the change from the “Unsaved changes” panel (Commit).
            </Callout>
          )}

          {!draft ? (
            <Button className="mt-16" onClick={startEdit} disabled={changing}>
              Change router address
            </Button>
          ) : (
            <div className="stack mt-16">
              <Callout tone="warning" icon={<TriangleAlert size={16} />}>
                Your connection to this page ends when the change applies. Keep the new address written down before you continue. Devices that use a static address or a DHCP range outside the new subnet will need to be updated.
              </Callout>
              <TextField label="New router address" value={draft.ipaddr} onChange={set('ipaddr')} error={errors.ipaddr} inputMode="decimal" placeholder="192.168.2.1" />
              <TextField label="Subnet mask" value={draft.netmask} onChange={set('netmask')} error={errors.netmask} inputMode="decimal" />
              <TextField label="Gateway (optional)" value={draft.gateway} onChange={set('gateway')} error={errors.gateway} inputMode="decimal" hint="Leave empty for no LAN gateway." />
              <TextField label="DHCP range start" value={draft.dhcpStart} onChange={set('dhcpStart')} error={errors.dhcpStart} inputMode="decimal" />
              <TextField label="DHCP range end" value={draft.dhcpEnd} onChange={set('dhcpEnd')} error={errors.dhcpEnd} inputMode="decimal" />
              {draft.ipaddr && isValidIpv4(draft.ipaddr) && !errors.ipaddr && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    const r = suggestRange(draft.ipaddr, draft.netmask, draft.dhcpStart, draft.dhcpEnd);
                    setDraft({ ...draft, dhcpStart: r.start, dhcpEnd: r.end });
                  }}
                >
                  Fit DHCP range to the new network
                </Button>
              )}
              <div className="flex gap-8">
                <Button variant="danger" disabled={!canApply || changing} onClick={() => setConfirm(true)}>
                  Review change
                </Button>
                <Button variant="ghost" onClick={() => setDraft(null)} disabled={changing}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={confirm}
        title="Change the router address?"
        confirmLabel="Change address"
        busyLabel="Changing…"
        tone="danger"
        confirmWord="CHANGE"
        onClose={() => setConfirm(false)}
        onConfirm={onConfirm}
      >
        The router will move from <strong className="mono">{current?.ipaddr}</strong> to <strong className="mono">{draft?.ipaddr}</strong>. Your connection ends now. Type <strong>CHANGE</strong> to confirm. The new address is active now but is not saved to flash yet. After you reconnect, commit the change from the “Unsaved changes” panel (Commit), or a reboot will return the router to the old address.
      </ConfirmDialog>
    </Card>
  );
}
