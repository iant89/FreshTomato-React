import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let openCount = 0;

/** Escape to close, focus trap, focus restore and body scroll lock. */
function useOverlay(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    openCount++;
    document.body.style.overflow = 'hidden';

    const node = ref.current;
    const first = node?.querySelector<HTMLElement>('[data-autofocus]') ?? node?.querySelector<HTMLElement>(FOCUSABLE);
    window.setTimeout(() => first?.focus(), 30);

    const onKey = (e: KeyboardEvent) => {
      if (!node) return;
      if (e.key === 'Escape') {
        // Only the top-most overlay handles Escape
        const all = document.querySelectorAll('[data-overlay]');
        if (all[all.length - 1] === node) {
          e.stopPropagation();
          onCloseRef.current();
        }
      }
      if (e.key === 'Tab') {
        const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
        if (!items.length) return;
        const firstEl = items[0];
        const lastEl = items[items.length - 1];
        if (e.shiftKey && document.activeElement === firstEl) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault();
          firstEl.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      openCount--;
      if (openCount <= 0) document.body.style.overflow = '';
      previous?.focus?.();
    };
  }, [open]);

  return ref;
}

interface OverlayProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  footerBetween?: boolean;
  size?: 'sm' | 'md';
}

export function Modal({ open, onClose, title, description, children, footer, footerBetween, size = 'md' }: OverlayProps) {
  const ref = useOverlay(open, onClose);
  if (!open) return null;
  return createPortal(
    <>
      <div className="backdrop" onClick={onClose} aria-hidden />
      <div ref={ref} data-overlay className={`modal${size === 'sm' ? ' modal--sm' : ''}`} role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="overlay-head">
          <div>
            <h2 className="overlay-title" id="modal-title">
              {title}
            </h2>
            {description && <p className="overlay-desc">{description}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="overlay-body">{children}</div>
        {footer && <div className={`overlay-foot${footerBetween ? ' overlay-foot--between' : ''}`}>{footer}</div>}
      </div>
    </>,
    document.body
  );
}

/** Side panel on desktop, full-screen sheet on mobile. */
export function Drawer({ open, onClose, title, description, children, footer, footerBetween }: OverlayProps) {
  const ref = useOverlay(open, onClose);
  if (!open) return null;
  return createPortal(
    <>
      <div className="backdrop" onClick={onClose} aria-hidden />
      <aside ref={ref} data-overlay className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
        <div className="overlay-head">
          <div className="grow">
            <h2 className="overlay-title" id="drawer-title">
              {title}
            </h2>
            {description && <div className="overlay-desc">{description}</div>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close panel">
            <X size={18} />
          </button>
        </div>
        <div className="overlay-body">{children}</div>
        {footer && <div className={`overlay-foot${footerBetween ? ' overlay-foot--between' : ''}`}>{footer}</div>}
      </aside>
    </>,
    document.body
  );
}

export { useOverlay };
