import { Menu, Router, Settings, TriangleAlert } from 'lucide-react';
import { ui, useUi } from '../../app/ui';
import { useRouter } from '../../hooks/useRouter';
import { Link } from '../common/Link';
import { ConnectionBadge } from '../router/ConnectionBadge';

export function TopBar() {
  const { pending } = useRouter();
  const advanced = useUi((s) => s.advanced);
  return (
    <header className="topbar">
      <button type="button" className="icon-btn menu-btn" aria-label="Open navigation" onClick={() => ui.set({ navOpen: true })}>
        <Menu size={20} />
      </button>
      <Link to="/" className="brand" aria-label="FreshTomato-React dashboard">
        <span className="brand-mark" aria-hidden>
          <Router size={18} />
        </span>
        <span>
          <span className="brand-name" style={{ display: 'block' }}>
            FreshTomato-React
          </span>
          <span className="brand-sub" style={{ display: 'block' }}>
            Router Administration
          </span>
        </span>
      </Link>
      <div className="topbar-spacer" />
      <div className="topbar-actions">
        {pending.length > 0 && (
          <button
            type="button"
            className="pending-pill"
            onClick={() => ui.set({ pendingOpen: true })}
            aria-label={`Unsaved changes: ${pending.length}. Review and commit`}
          >
            <TriangleAlert size={16} aria-hidden />
            <span className="pill-text">Unsaved changes</span>
          </button>
        )}
        <button
          type="button"
          className="btn btn--sm"
          aria-pressed={advanced}
          title={advanced ? 'Showing all settings' : 'Showing essential settings only'}
          onClick={() => ui.set({ advanced: !advanced })}
        >
          {advanced ? 'Advanced' : 'Basic'}
        </button>
        <ConnectionBadge />
        <button type="button" className="icon-btn settings-btn" aria-label="Router connection settings" onClick={() => ui.set({ connectionOpen: true })}>
          <Settings size={19} />
        </button>
      </div>
    </header>
  );
}
