import { useState } from 'react';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { routerService } from '../../services/routerService';
import { useRouterState } from '../../hooks/useRouter';
import type { Toast } from '../../services/types';

const ICONS = {
  success: CircleCheck,
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
};

function ToastItem({ toast }: { toast: Toast }) {
  const [showTech, setShowTech] = useState(false);
  const Icon = ICONS[toast.tone];
  return (
    <div className={`toast toast--${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
      <Icon size={18} className="toast-icon" aria-hidden />
      <div className="toast-body">
        <div className="toast-title">{toast.title}</div>
        {toast.message && <div className="toast-msg">{toast.message}</div>}
        {(toast.action || toast.technical) && (
          <div className="toast-actions">
            {toast.action && (
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  routerService.dismissToast(toast.id);
                  toast.action?.();
                }}
              >
                {toast.actionLabel ?? 'Retry'}
              </button>
            )}
            {toast.technical && (
              <button type="button" className="btn btn--sm btn--ghost" aria-expanded={showTech} onClick={() => setShowTech((s) => !s)}>
                {showTech ? 'Hide technical details' : 'View technical details'}
              </button>
            )}
          </div>
        )}
        {showTech && toast.technical && <div className="tech-details">{toast.technical}</div>}
      </div>
      <button type="button" className="icon-btn" aria-label="Dismiss notification" onClick={() => routerService.dismissToast(toast.id)}>
        <X size={16} />
      </button>
    </div>
  );
}

export function Toasts() {
  const toasts = useRouterState((s) => s.toasts);
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} />
      ))}
    </div>
  );
}
