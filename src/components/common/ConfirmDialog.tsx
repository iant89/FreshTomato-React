import { useState, type ReactNode } from 'react';
import { Button } from './Button';
import { Modal } from './Overlay';

interface ConfirmProps {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busyLabel?: string;
  tone?: 'primary' | 'danger';
  /** Require typing this word to enable the confirm button */
  confirmWord?: string;
  onConfirm: () => Promise<unknown> | unknown;
  onClose: () => void;
}

export function ConfirmDialog({ open, title, children, confirmLabel, busyLabel, tone = 'primary', confirmWord, onConfirm, onClose }: ConfirmProps) {
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState('');
  const blocked = Boolean(confirmWord) && typed.trim().toUpperCase() !== confirmWord!.toUpperCase();

  const close = () => {
    if (busy) return;
    setTyped('');
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      size="sm"
      footer={
        <>
          <Button onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger-solid' : 'primary'}
            loading={busy}
            loadingText={busyLabel}
            disabled={blocked}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onClose();
              } finally {
                setBusy(false);
                setTyped('');
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="muted">{children}</div>
      {confirmWord && (
        <div className="field">
          <label className="field-label" htmlFor="confirm-word">
            Type <span className="mono">{confirmWord}</span> to confirm
          </label>
          <input id="confirm-word" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" data-autofocus />
        </div>
      )}
    </Modal>
  );
}
