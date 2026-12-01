import { RotateCcw, TriangleAlert } from 'lucide-react';
import { useAction } from '../../hooks/useRouter';
import { routerService } from '../../services/routerService';
import { Button } from '../common/Button';
import { Callout, Card, CardHead } from '../common/Card';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { useState } from 'react';

/**
 * Advanced. Restores default settings (mode 1 of defaults.cgi) and reboots. Erasing NVRAM
 * entirely (mode 2) is left to the classic interface on purpose. Not verified on a live
 * router yet.
 */
export function FactoryResetCard() {
  const [confirm, setConfirm] = useState(false);
  const [reset, resetting] = useAction(() => routerService.factoryReset());

  return (
    <Card danger>
      <CardHead label="Factory reset" icon={<RotateCcw size={15} />} desc="Put every setting back to the factory default." />
      <Callout tone="danger" icon={<TriangleAlert size={16} />}>
        All settings are lost: Wi-Fi names and passwords, internet connection, devices, rules and this admin password. The router reboots. Back up your settings first (System › Backup).
      </Callout>
      <div className="card-foot">
        <Button variant="danger" loading={resetting} loadingText="Resetting…" disabled={resetting} onClick={() => setConfirm(true)}>
          Restore factory defaults
        </Button>
      </div>

      <ConfirmDialog
        open={confirm}
        title="Restore factory defaults?"
        confirmLabel="Reset and reboot"
        busyLabel="Resetting…"
        tone="danger"
        confirmWord="RESET"
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          await reset();
          setConfirm(false);
        }}
      >
        Every setting goes back to the factory default and the router reboots. This cannot be undone. Type <strong>RESET</strong> to confirm.
      </ConfirmDialog>
    </Card>
  );
}
