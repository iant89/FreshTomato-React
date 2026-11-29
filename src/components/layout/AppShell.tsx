import type { ReactNode } from 'react';
import { RouterConnectionModal } from '../router/RouterConnectionModal';
import { RouterStatus } from '../router/RouterStatus';
import { PendingChangesModal } from '../system/CommitChanges';
import { Toasts } from '../common/Toasts';
import { MobileNav } from './MobileNav';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="app">
      <a href="#main" className="sr-only" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>
        Skip to content
      </a>
      <TopBar />
      <Sidebar />
      <main className="main" id="main" tabIndex={-1} style={{ outline: 'none' }}>
        {children}
      </main>
      <MobileNav />
      <RouterStatus />
      <RouterConnectionModal />
      <PendingChangesModal />
      <Toasts />
    </div>
  );
}
