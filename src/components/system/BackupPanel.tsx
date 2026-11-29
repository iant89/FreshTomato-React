import { useRef, useState } from 'react';
import { ChevronRight, Download, ShieldAlert, TriangleAlert, Upload } from 'lucide-react';
import { displayNvramValue, findNvramSpec } from '../../lib/nvram-schema';
import { useAction, useRouter } from '../../hooks/useRouter';
import { Button } from '../common/Button';
import { Callout } from '../common/Card';
import { Modal } from '../common/Overlay';
import { CommitCardBody } from './CommitChanges';

export function BackupPanel() {
  const { service } = useRouter();
  const [backup, backingUp] = useAction(() => service.backup());
  const fileRef = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  type Preview = NonNullable<Awaited<ReturnType<typeof service.previewRestore>>> & { name: string };
  const [preview, setPreview] = useState<Preview | null>(null);
  const [typed, setTyped] = useState('');
  const [includeHighRisk, setIncludeHighRisk] = useState(false);
  const [restore, restoring] = useAction((entries: Record<string, string>, high: boolean, format: 'v2' | 'legacy') =>
    service.applyRestore(entries, high, format)
  );

  const onFile = async (file: File) => {
    setReading(true);
    try {
      const text = await file.text();
      const res = await service.previewRestore(text);
      if (res) {
        setIncludeHighRisk(false);
        setPreview({ name: file.name, ...res });
      }
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const applyKeys = preview ? Object.keys(preview.apply).sort() : [];
  const writeCount = applyKeys.length + (includeHighRisk ? preview?.highRisk.length ?? 0 : 0);
  const blocked = Boolean(preview?.firmwareMismatch);
  const entriesToSend = () => {
    if (!preview) return {};
    const out: Record<string, string> = { ...preview.apply };
    if (includeHighRisk) for (const h of preview.highRisk) out[h.key] = h.value;
    return out;
  };
  const keyLine = (k: string, v: string) => {
    const spec = findNvramSpec(k);
    return `${k}=${displayNvramValue(k, v)}${spec ? `   # ${spec.label}` : ''}`;
  };

  return (
    <>
      <div className="rows">
        <div className="row">
          <div className="row-label">
            <span>Backup Configuration</span>
            <span className="row-hint">Download every NVRAM setting as a text file.</span>
          </div>
          <Button size="sm" icon={<Download size={15} />} loading={backingUp} loadingText="Preparing…" onClick={() => void backup()}>
            Backup Configuration
          </Button>
        </div>
        <CommitCardBody />
        <div className="row">
          <div className="row-label">
            <span>Restore Configuration</span>
            <span className="row-hint">Apply settings from a backup file. You’ll see what changes first.</span>
          </div>
          <Button size="sm" icon={<Upload size={15} />} loading={reading} loadingText="Reading…" onClick={() => fileRef.current?.click()}>
            Restore Configuration
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.cfg,text/plain"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onFile(f);
            }}
          />
        </div>
      </div>

      <Modal
        open={Boolean(preview)}
        onClose={() => {
          setPreview(null);
          setTyped('');
        }}
        title="Restore configuration"
        description={preview?.name}
        footer={
          <>
            <Button onClick={() => setPreview(null)} disabled={restoring}>
              Cancel
            </Button>
            <Button
              variant="danger-solid"
              disabled={blocked || writeCount === 0 || typed.trim().toUpperCase() !== 'RESTORE'}
              loading={restoring}
              loadingText="Restoring…"
              onClick={async () => {
                if (preview && (await restore(entriesToSend(), includeHighRisk, preview.format))) {
                  setPreview(null);
                  setTyped('');
                }
              }}
            >
              Restore {writeCount} setting{writeCount === 1 ? '' : 's'}
            </Button>
          </>
        }
      >
        {preview && (
          <>
            <p className="muted">
              The file has {preview.total} settings; <strong style={{ color: 'var(--text)' }}>{preview.changedCount}</strong> differ from the router.
            </p>

            {preview.firmwareMismatch ? (
              <Callout tone="danger" icon={<ShieldAlert size={16} />}>
                <strong>Restore blocked: different firmware.</strong> This backup is from <span className="mono">{preview.firmwareMismatch.file}</span> but the router runs{' '}
                <span className="mono">{preview.firmwareMismatch.router}</span>. FreshTomato configuration backups do not work across releases; NVRAM keys and values change between versions.
              </Callout>
            ) : !preview.fileHasVersion ? (
              <Callout tone="warning" icon={<TriangleAlert size={16} />}>
                The file doesn’t record which firmware it came from, so a version check isn’t possible. Only restore backups taken from this router on this firmware.
              </Callout>
            ) : null}

            <details className="advanced" open={applyKeys.length > 0 && applyKeys.length <= 12}>
              <summary>
                <ChevronRight size={16} aria-hidden /> Will be restored ({applyKeys.length})
              </summary>
              <div className="tech-details" style={{ maxHeight: 220 }}>
                {applyKeys.length ? applyKeys.map((k) => keyLine(k, preview.apply[k])).join('\n') : 'Nothing to restore.'}
              </div>
            </details>

            {preview.highRisk.length > 0 && (
              <div className="callout callout--warning" style={{ flexDirection: 'column', gap: 8 }}>
                <div className="flex gap-8">
                  <TriangleAlert size={16} aria-hidden style={{ flex: 'none', marginTop: 2 }} />
                  <span>
                    <strong>{preview.highRisk.length} device-specific setting{preview.highRisk.length === 1 ? '' : 's'}</strong> (switch ports, interface bindings, LAN address, admin access). A wrong value can lock you out until a factory reset.
                  </span>
                </div>
                <div className="tech-details" style={{ maxHeight: 140, marginTop: 0 }}>
                  {preview.highRisk.map((h) => `${h.key}=${displayNvramValue(h.key, h.value)}   # ${h.reason}`).join('\n')}
                </div>
                <label className="flex items-center gap-8" style={{ minHeight: 44, cursor: 'pointer', color: 'var(--text)' }}>
                  <input type="checkbox" checked={includeHighRisk} onChange={(e) => setIncludeHighRisk(e.target.checked)} style={{ width: 18, height: 18, accentColor: 'var(--warning)' }} />
                  Also restore these settings
                </label>
              </div>
            )}

            {preview.format === 'legacy' && (
              <Callout tone="info" icon={<TriangleAlert size={16} />}>
                This is a plain <span className="mono">nvram show</span> listing. It can’t represent multi-line values (scripts, certificates), so{' '}
                {preview.skippedMultiline.length ? `${preview.skippedMultiline.length} multi-line setting${preview.skippedMultiline.length === 1 ? ' is' : 's are'}` : 'multi-line settings are'} left untouched. Backups made here keep them intact.
              </Callout>
            )}

            {preview.skippedUnknown.length > 0 && (
              <details className="advanced">
                <summary>
                  <ChevronRight size={16} aria-hidden /> Skipped: not on this router ({preview.skippedUnknown.length})
                </summary>
                <p className="field-hint">Keys this router doesn’t have: other firmware builds, typos, or lines from inside a multi-line value. Restoring them would only create stray keys.</p>
                <div className="tech-details" style={{ maxHeight: 160 }}>
                  {preview.skippedUnknown.join('\n')}
                </div>
              </details>
            )}

            {preview.skippedMultiline.length > 0 && (
              <details className="advanced">
                <summary>
                  <ChevronRight size={16} aria-hidden /> Skipped: multi-line values ({preview.skippedMultiline.length})
                </summary>
                <div className="tech-details" style={{ maxHeight: 160 }}>
                  {preview.skippedMultiline.join('\n')}
                </div>
              </details>
            )}

            {preview.skippedProtected.length > 0 && (
              <details className="advanced">
                <summary>
                  <ChevronRight size={16} aria-hidden /> Always skipped: hardware &amp; boot keys ({preview.skippedProtected.length})
                </summary>
                <div className="tech-details" style={{ maxHeight: 160 }}>
                  {preview.skippedProtected.map((p) => `${p.key}   # ${p.reason}`).join('\n')}
                </div>
              </details>
            )}

            {preview.invalid.length > 0 && (
              <details className="advanced">
                <summary>
                  <ChevronRight size={16} aria-hidden /> Skipped: invalid values ({preview.invalid.length})
                </summary>
                <div className="tech-details" style={{ maxHeight: 160 }}>
                  {preview.invalid.map((i) => `${i.key}: ${i.message}`).join('\n')}
                </div>
              </details>
            )}

            {!blocked && (
              <>
                <Callout tone="warning" icon={<TriangleAlert size={16} />}>
                  Restored values take effect as services restart or after a reboot, and stay uncommitted until you press Commit.
                </Callout>
                <div className="field">
                  <label className="field-label" htmlFor="restore-confirm">
                    Type <span className="mono">RESTORE</span> to confirm
                  </label>
                  <input id="restore-confirm" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
                </div>
              </>
            )}
          </>
        )}
      </Modal>
    </>
  );
}
