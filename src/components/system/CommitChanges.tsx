import { useState } from 'react';
import { CircleCheck, Save, TriangleAlert } from 'lucide-react';
import { ui, useUi } from '../../app/ui';
import { useAction, useRouter } from '../../hooks/useRouter';
import type { PendingCategory } from '../../services/types';
import { findNvramSpec } from '../../lib/nvram-schema';
import { Button } from '../common/Button';
import { Callout } from '../common/Card';
import { Modal } from '../common/Overlay';

const CATEGORY_LABEL: Record<PendingCategory, string> = {
  wireless: 'Wireless configuration',
  access: 'Access control',
  network: 'Network configuration',
  internet: 'Internet connection',
  system: 'System configuration',
};

/** Global "Unsaved changes" dialog opened from the top bar. */
export function PendingChangesModal() {
  const open = useUi((s) => s.pendingOpen);
  const { pending, service } = useRouter();
  const [review, setReview] = useState(false);
  const [commit, committing] = useAction(() => service.commit());
  const close = () => {
    setReview(false);
    ui.set({ pendingOpen: false });
  };

  const categories = Array.from(new Set(pending.map((p) => p.category)));

  return (
    <Modal
      open={open}
      onClose={close}
      title="Unsaved changes"
      description="Changes are waiting to be committed."
      footer={
        pending.length ? (
          <>
            <Button onClick={() => setReview((r) => !r)} aria-expanded={review}>
              {review ? 'Hide details' : 'Review Changes'}
            </Button>
            <Button
              variant="primary"
              icon={<Save size={16} />}
              loading={committing}
              loadingText="Committing…"
              onClick={async () => {
                if (await commit()) close();
              }}
            >
              Commit
            </Button>
          </>
        ) : (
          <Button onClick={close}>Close</Button>
        )
      }
    >
      {pending.length === 0 ? (
        <Callout tone="success" icon={<CircleCheck size={16} />}>
          Everything is saved to flash.
        </Callout>
      ) : (
        <>
          <ul className="list card" style={{ padding: 0, listStyle: 'none', margin: 0 }}>
            {categories.map((c) => {
              const items = pending.filter((p) => p.category === c);
              return (
                <li key={c} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                  <div className="flex items-center justify-between gap-12">
                    <span style={{ fontWeight: 600 }}>{CATEGORY_LABEL[c]}</span>
                    <span className="badge">{items.length}</span>
                  </div>
                  {review && (
                    <ul style={{ margin: 0, paddingLeft: 18 }} className="muted">
                      {items.map((i) => (
                        <li key={i.id}>
                          {i.summary} <span className="faint">· {new Date(i.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          {i.keys && i.keys.length > 0 && (
                            <div className="mono faint" style={{ fontSize: 11.5, lineHeight: 1.7, marginTop: 2 }}>
                              {i.keys.map((k) => (
                                <span key={k} title={findNvramSpec(k)?.label ?? 'NVRAM key'} style={{ marginRight: 10, whiteSpace: 'nowrap' }}>
                                  {k}
                                </span>
                              ))}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          <Callout tone="warning" icon={<TriangleAlert size={16} />}>
            These settings are active now but will be <strong>lost on reboot</strong> until committed to flash.
          </Callout>
          {review && (
            <button type="button" className="btn btn--ghost btn--sm" style={{ alignSelf: 'flex-start' }} onClick={() => service.discardPendingList()}>
              Clear this list (changes on router are kept)
            </button>
          )}
        </>
      )}
    </Modal>
  );
}

/** Inline commit control used on the System page. */
export function CommitCardBody() {
  const { pending, service } = useRouter();
  const [commit, committing] = useAction(() => service.commit());
  return (
    <div className="row">
      <div className="row-label">
        <span>Commit Changes</span>
        <span className="row-hint">
          {pending.length ? `${pending.length} change${pending.length === 1 ? '' : 's'} not yet saved to flash` : 'All changes are saved to flash'}
        </span>
      </div>
      <div className="flex gap-8">
        {pending.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => ui.set({ pendingOpen: true })}>
            Review
          </Button>
        )}
        <Button size="sm" variant={pending.length ? 'primary' : 'default'} icon={<Save size={15} />} loading={committing} loadingText="Committing…" onClick={() => void commit()}>
          Commit Changes
        </Button>
      </div>
    </div>
  );
}
