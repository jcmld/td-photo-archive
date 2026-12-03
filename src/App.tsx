import { useEffect, useState } from 'react';
import { backend, leaveDemoMode, supabaseConfigured } from './lib/backend';
import type { Session } from './lib/backend/Backend';
import type { Workspace } from './lib/types';
import { MODULES } from './lib/featureFlags';
import { APP_VERSION } from './lib/version';
import { AppDataProvider } from './state/AppData';
import { Link, useRoute } from './router';
import { cx, Spinner, ToastProvider } from './ui/components';
import { Icon } from './ui/Icons';
import { LoginPage } from './pages/Login';
import { DashboardPage } from './pages/Dashboard';
import { EventsPage, EventDetailPage } from './pages/Events';
import { LibraryPage } from './pages/Library';
import { SearchPage } from './pages/Search';
import { PhotoDetailPage } from './pages/PhotoDetail';
import { EquipmentPage, EquipmentDetailPage } from './pages/Equipment';
import { DepartmentsPage } from './pages/Departments';
import { VenuesPage, VenueDetailPage } from './pages/Venues';
import { ImportPage } from './pages/Import';
import { SettingsPage } from './pages/Settings';
import { PlannedPage } from './pages/Planned';

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [wsError, setWsError] = useState<string | null>(null);

  useEffect(() => {
    void backend.getSession().then(setSession);
    return backend.onAuthChange(setSession);
  }, []);

  useEffect(() => {
    if (!session) { setWorkspace(null); return; }
    backend.ensureWorkspace().then(setWorkspace, (e) => setWsError((e as Error).message));
  }, [session]);

  return (
    <ToastProvider>
      {backend.mode === 'demo' && <DemoBanner />}
      {session === undefined ? (
        <div className="flex h-screen items-center justify-center"><Spinner label="Starting…" /></div>
      ) : !session ? (
        <LoginPage />
      ) : wsError ? (
        <div className="p-10 text-center text-red-300">Could not open your workspace: {wsError}</div>
      ) : !workspace ? (
        <div className="flex h-screen items-center justify-center"><Spinner label="Opening your archive…" /></div>
      ) : (
        <AppDataProvider workspace={workspace}>
          <Shell email={session.email ?? ''} />
        </AppDataProvider>
      )}
    </ToastProvider>
  );
}

function DemoBanner() {
  return (
    <div className="sticky top-0 z-40 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-gold px-3 py-1.5 text-center text-xs font-semibold text-bg">
      <span>DEMO MODE — photos stay in this browser tab only and are lost on reload. Nothing is uploaded.</span>
      {supabaseConfigured && <button className="underline" onClick={leaveDemoMode}>Switch to your real archive</button>}
    </div>
  );
}

function Shell({ email }: { email: string }) {
  const route = useRoute();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [route.path]);
  const top = route.parts[0] ?? '';

  const nav = (
    <nav className="flex flex-col gap-0.5 p-3" aria-label="Main">
      {MODULES.map((m) => {
        const active = m.path === '/' ? top === '' : `/${top}` === m.path || (m.key === 'library' && top === 'photo');
        if (!m.enabled) {
          return (
            <span key={m.key} title={`Planned for Phase ${m.phase}`} className="flex cursor-not-allowed items-center gap-3 rounded-md px-3 py-2 text-sm text-muted/50">
              <Icon name={m.icon} size={17} />
              <span className="flex-1">{m.label}</span>
              <span className="rounded border border-line px-1 text-[10px]">P{m.phase}</span>
            </span>
          );
        }
        return (
          <Link key={m.key} to={m.path} aria-current={active ? 'page' : undefined}
            className={cx('flex items-center gap-3 rounded-md px-3 py-2 text-sm transition', active ? 'bg-gold/10 text-gold' : 'text-muted hover:bg-white/5 hover:text-text')}>
            <Icon name={m.icon} size={17} />
            {m.label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-bg2 lg:flex">
        <Brand />
        <div className="flex-1 overflow-y-auto">{nav}</div>
        <Footer email={email} />
      </aside>

      {menuOpen && (
        <div className="fixed inset-0 z-40 bg-black/60 lg:hidden" onClick={() => setMenuOpen(false)}>
          <aside className="flex h-full w-64 flex-col border-r border-line bg-bg2" onClick={(e) => e.stopPropagation()}>
            <Brand />
            <div className="flex-1 overflow-y-auto">{nav}</div>
            <Footer email={email} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-bg2/95 px-3 py-2 backdrop-blur lg:hidden">
          <button className="rounded p-2 text-muted hover:text-text" aria-label="Open menu" onClick={() => setMenuOpen(true)}><Icon name="menu" /></button>
          <span className="text-sm font-semibold tracking-[0.2em] text-gold">TD PHOTO ARCHIVE</span>
        </header>
        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8">
          <Page />
        </main>
      </div>
    </div>
  );
}

function Brand() {
  return (
    <Link to="/" className="block border-b border-line px-5 py-4">
      <div className="text-[13px] font-semibold tracking-[0.25em] text-gold">TD PHOTO ARCHIVE</div>
      <div className="mt-0.5 text-[11px] text-muted">Production Reference &amp; Event History</div>
    </Link>
  );
}

function Footer({ email }: { email: string }) {
  return (
    <div className="border-t border-line px-5 py-3 text-[11px] text-muted">
      <div className="truncate" title={email}>{email}</div>
      <div className="mt-1 flex items-center justify-between">
        <span>v{APP_VERSION}</span>
        <button className="hover:text-text" onClick={() => void backend.signOut()}>Sign out</button>
      </div>
    </div>
  );
}

function Page() {
  const { parts } = useRoute();
  const [a, b] = parts;
  switch (a) {
    case undefined: return <DashboardPage />;
    case 'events': return b ? <EventDetailPage id={b} /> : <EventsPage />;
    case 'library': return <LibraryPage />;
    case 'search': return <SearchPage />;
    case 'photo': return b ? <PhotoDetailPage id={b} /> : <LibraryPage />;
    case 'equipment': return b ? <EquipmentDetailPage id={b} /> : <EquipmentPage />;
    case 'departments': return <DepartmentsPage />;
    case 'venues': return b ? <VenueDetailPage id={b} /> : <VenuesPage />;
    case 'import': return <ImportPage />;
    case 'settings': return <SettingsPage />;
    default: {
      const m = MODULES.find((x) => x.path === `/${a}`);
      return <PlannedPage label={m?.label ?? 'Page not found'} phase={m?.phase} />;
    }
  }
}
