import { isActive, useRoute } from '../../app/router';
import { useDevices } from '../../hooks/useDevices';
import { Link } from '../common/Link';
import { ADVANCED_NAV, PRIMARY_NAV } from './nav';

export function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const route = useRoute();
  const { counts, state } = useDevices();
  return (
    <nav aria-label="Main">
      <ul className="nav-list">
        {PRIMARY_NAV.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <Link to={to} className="nav-link" aria-current={isActive(route, to) ? 'page' : undefined} title={label} onClick={onNavigate}>
              <Icon size={19} aria-hidden />
              <span className="nav-text">{label}</span>
              {to === '/clients' && state === 'ready' && <span className="nav-count num">{counts.online}</span>}
            </Link>
          </li>
        ))}
      </ul>
      <div className="nav-divider" aria-hidden />
      <div className="nav-section-label">Advanced</div>
      <ul className="nav-list">
        {ADVANCED_NAV.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <Link to={to} className="nav-link" aria-current={isActive(route, to) ? 'page' : undefined} title={label} onClick={onNavigate}>
              <Icon size={19} aria-hidden />
              <span className="nav-text">{label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
