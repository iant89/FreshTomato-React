import { useEffect, useRef } from 'react';
import { Home, MonitorSmartphone, MoreHorizontal, Router, Settings, Wifi, X } from 'lucide-react';
import { isActive, useRoute } from '../../app/router';
import { ui, useUi } from '../../app/ui';
import { Link } from '../common/Link';
import { NavList } from './NavList';

/** Bottom tab bar (phones) + slide-out drawer (phones & tablets). */
export function MobileNav() {
  const route = useRoute();
  const navOpen = useUi((s) => s.navOpen);
  const close = () => ui.set({ navOpen: false });
  const drawerRef = useRef<HTMLDivElement>(null);
  // Set via DOM so it behaves the same on React 18 and 19
  useEffect(() => {
    drawerRef.current?.toggleAttribute('inert', !navOpen);
    if (navOpen) drawerRef.current?.querySelector<HTMLElement>('a, button')?.focus();
  }, [navOpen]);
  useEffect(() => {
    ui.set({ navOpen: false });
  }, [route]);
  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [navOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const moreActive = !['/', '/wifi', '/clients'].some((p) => (p === '/' ? route === '/' : isActive(route, p)));

  return (
    <>
      <nav className="bottom-nav" aria-label="Quick navigation">
        <Link to="/" aria-current={route === '/' ? 'page' : undefined}>
          <Home size={21} aria-hidden />
          Home
        </Link>
        <Link to="/wifi" aria-current={isActive(route, '/wifi') ? 'page' : undefined}>
          <Wifi size={21} aria-hidden />
          Wi-Fi
        </Link>
        <Link to="/clients" aria-current={isActive(route, '/clients') ? 'page' : undefined}>
          <MonitorSmartphone size={21} aria-hidden />
          Clients
        </Link>
        <button type="button" onClick={() => ui.set({ navOpen: true })} aria-current={moreActive ? 'page' : undefined} aria-haspopup="dialog">
          <MoreHorizontal size={21} aria-hidden />
          More
        </button>
      </nav>

      {navOpen && <div className="backdrop" style={{ zIndex: 65 }} onClick={close} aria-hidden />}
      <div ref={drawerRef} className="nav-drawer" data-open={navOpen} aria-hidden={!navOpen} role="dialog" aria-label="Navigation">
        <div className="nav-drawer-head">
          <span className="brand">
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
          </span>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close navigation">
            <X size={20} />
          </button>
        </div>
        <NavList onNavigate={close} />
        <div style={{ marginTop: 'auto', paddingTop: 12 }}>
          <button
            type="button"
            className="nav-link"
            style={{ width: '100%', background: 'none', border: 0, cursor: 'pointer' }}
            onClick={() => {
              close();
              ui.set({ connectionOpen: true });
            }}
          >
            <Settings size={19} aria-hidden />
            <span>Router connection</span>
          </button>
        </div>
      </div>
    </>
  );
}
