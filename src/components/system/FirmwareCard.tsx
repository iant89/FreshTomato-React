import { useState } from 'react';
import { TriangleAlert, Upload } from 'lucide-react';
import { checkFirmwareFile } from '../../lib/firmware';
import { useAction } from '../../hooks/useRouter';
import { routerService } from '../../services/routerService';
import { Button } from '../common/Button';
import { Callout, Card, CardHead } from '../common/Card';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { formatBytes } from '../../services/format';

/**
 * Advanced. Uploads a FreshTomato image the same way the classic Upgrade page does.
 * Not verified on a live router yet.
 */
export function FirmwareCard() {
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [erase, setErase] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [upload, uploading] = useAction(async (f: File, eraseSettings: boolean) => routerService.uploadFirmware(f, eraseSettings));

  const onPick = async (f: File | null) => {
    setFile(f);
    setProblem(null);
    if (f) setProblem(await checkFirmwareFile(f));
  };

  const ready = Boolean(file) && !problem;

  return (
    <Card danger>
      <CardHead
        label="Firmware upgrade"
        icon={<Upload size={15} />}
        desc="Install a new FreshTomato image from a file on this computer."
      />
      <Callout tone="danger" icon={<TriangleAlert size={16} />}>
        The router reboots during the upgrade and must not lose power. Use only an image built for this exact router model. A wrong image can leave the router unable to start. Keep a backup of your settings first.
      </Callout>

      <div className="stack mt-16">
        <label className="field">
          <span className="field-label">Firmware file (.trx, .bin or .chk)</span>
          <input
            type="file"
            accept=".trx,.bin,.chk"
            disabled={uploading}
            onChange={(e) => void onPick(e.target.files?.[0] ?? null)}
          />
        </label>
        {file && !problem && (
          <p className="muted">
            {file.name} · {formatBytes(file.size)}
          </p>
        )}
        {problem && (
          <Callout tone="danger" icon={<TriangleAlert size={16} />}>
            {problem}
          </Callout>
        )}

        <label className="flex items-center gap-8">
          <input type="checkbox" checked={erase} onChange={(e) => setErase(e.target.checked)} disabled={uploading} />
          Erase all settings after the upgrade (factory defaults)
        </label>

        <div>
          <Button variant="danger" disabled={!ready || uploading} loading={uploading} loadingText="Uploading…" onClick={() => setConfirm(true)}>
            Upgrade firmware
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirm}
        title="Upgrade the firmware?"
        confirmLabel="Upgrade and reboot"
        busyLabel="Uploading…"
        tone="danger"
        confirmWord="UPGRADE"
        onClose={() => setConfirm(false)}
        onConfirm={async () => {
          if (!file) return;
          const ok = await upload(file, erase);
          if (ok) setFile(null);
          setConfirm(false);
        }}
      >
        <p>
          The router will write <strong>{file?.name}</strong> and reboot. Do not power it off until it is back online.
          {erase ? ' All settings will be erased.' : ' Your settings will be kept.'}
        </p>
      </ConfirmDialog>
    </Card>
  );
}
