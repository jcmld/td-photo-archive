import { useEffect, useState } from 'react';
import { backend, leaveDemoMode, supabaseConfigured } from './lib/backend';
import type { Session } from './lib/backend/Backend';
import type { Workspace } from './lib/types';
import { MODULES } from './lib/featureFlags';
import { APP_VERSION } from './lib/version';
import { AppDataProvider, useAppData } from './state/AppData';
import { Link, navigate, useRoute } from './router';
import { cx, formatDateRange, Spinner, ToastProvider } from './ui/components';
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
      {session === undefined ? (
        <div className="flex h-screen items-center justify-center"><Spinner label="Starting…" /></div>
      ) : !session ? (
        <>{backend.mode === 'demo' && <DemoBanner />}<LoginPage /></>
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

const ICON = `${import.meta.env.BASE_URL}icon-192.png`;

function Shell({ email }: { email: string }) {
  const route = useRoute();
  const app = useAppData();
  const [menuOpen, setMenuOpen] = useState(false);
  const [q, setQ] = useState('');
  const [photoTotal, setPhotoTotal] = useState<number | null>(null);
  useEffect(() => setMenuOpen(false), [route.path]);
  useEffect(() => {
    let alive = true;
    backend.searchPhotos('', {}, 'imported_desc', 1, 0).then((p) => alive && setPhotoTotal(p.total), () => undefined);
    return () => { alive = false; };
  }, [route.path]);
  const top = route.parts[0] ?? '';
  const ev = top === 'events' && route.parts[1] ? app.events.find((e) => e.id === route.parts[1]) : undefined;
  const venue = top === 'venues' && route.parts[1] ? app.venues.find((v) => v.id === route.parts[1]) : undefined;
  const evVenue = ev ? app.venues.find((v) => v.id === ev.venue_id) : undefined;
  const title = ev?.name ?? venue?.name ?? (backend.mode === 'demo' ? 'Demo Archive' : 'Production Photo Archive');

  return (
    <div className="grid min-h-screen grid-cols-1 min-[861px]:grid-cols-[232px_minmax(0,1fr)]">
      {menuOpen && <div className="fixed inset-0 z-30 bg-black/60 min-[861px]:hidden" onClick={() => setMenuOpen(false)} />}
      <aside
        className={cx('z-40 flex h-screen flex-col gap-2.5 overflow-auto border-r border-[#35373D] bg-[#17181B] px-2.5 py-3.5',
          'max-[860px]:fixed max-[860px]:left-0 max-[860px]:top-0 max-[860px]:w-[260px] max-[860px]:shadow-[4px_0_20px_rgba(0,0,0,.5)] max-[860px]:transition-transform',
          menuOpen ? 'max-[860px]:translate-x-0' : 'max-[860px]:-translate-x-full',
          'min-[861px]:sticky min-[861px]:top-0')}
        aria-label="Sidebar">
        <Link to="/" className="flex items-center gap-2.5 px-0.5">
          <img src={ICON} alt="" width={40} height={40} className="flex-none rounded-[9px]" />
          <div className="min-w-0">
            <b className="block text-[15px] tracking-[.06em] text-gold">TD PHOTO</b>
            <span className="block text-xs text-muted">Photo Archive v{APP_VERSION}</span>
          </div>
        </Link>
        <nav className="flex flex-col gap-px" aria-label="Main">
          {MODULES.map((m) => {
            const active = m.path === '/' ? top === '' : `/${top}` === m.path || (m.key === 'library' && top === 'photo');
            if (!m.enabled) {
              return (
                <span key={m.key} title={`Planned for Phase ${m.phase}`} className="flex min-h-9 cursor-not-allowed items-center justify-between rounded-md px-2.5 py-2 text-sm text-muted/50">
                  {m.label}<span className="rounded border border-[#35373D] px-1 text-[10px] text-muted">P{m.phase}</span>
                </span>
              );
            }
            return (
              <Link key={m.key} to={m.path} aria-current={active ? 'page' : undefined}
                className={cx('flex min-h-9 items-center justify-between rounded-md px-2.5 py-2 text-sm',
                  active ? 'bg-[#26231c] text-gold shadow-[inset_3px_0_0_var(--color-gold)]' : 'text-text hover:bg-[#222328]')}>
                {m.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto border-t border-[#35373D] pt-2.5 text-[11.5px] text-muted">
          <p className="m-0">{backend.mode === 'demo'
            ? <><b className="text-[#d9a441]">Not saved</b> — demo mode keeps photos in this browser tab only.</>
            : 'Private archive in your Supabase project. Only you can see it after signing in.'}</p>
          <div className="mt-2 truncate" title={email}>{email}</div>
          <button className="mt-1 underline decoration-[#55585f] underline-offset-2 hover:text-text" onClick={() => void backend.signOut()}>Sign out</button>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex flex-wrap items-center gap-3.5 border-b border-[#35373D] bg-[rgba(16,17,19,.97)] px-3 py-2.5 min-[861px]:flex-nowrap min-[861px]:px-[22px] min-[861px]:py-3">
          <button className="h-11 w-11 rounded-md border border-[#35373D] text-xl min-[861px]:hidden" aria-label="Menu" onClick={() => setMenuOpen(true)}>☰</button>
          <div className="min-w-0 flex-1">
            <h1 className="m-0 truncate text-[clamp(24px,3vw,38px)] font-extrabold leading-[1.05] tracking-[-.01em] text-gold">
              {title}{backend.mode === 'demo' && <span className="ml-2 rounded bg-gold px-1.5 py-0.5 align-middle text-xs font-semibold tracking-normal text-bg">Demo · not saved</span>}
            </h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-[18px] gap-y-1.5 text-sm text-muted">
              {ev ? (
                <>
                  {ev.show_number && <span>Show # <b className="font-semibold text-text">{ev.show_number}</b></span>}
                  {ev.client && <span>Client <b className="font-semibold text-text">{ev.client}</b></span>}
                  {evVenue && <span><b className="font-semibold text-text">{evVenue.name}</b></span>}
                  {ev.start_date && <span>{formatDateRange(ev.start_date, ev.end_date)}</span>}
                </>
              ) : (
                <>
                  <span><b className="font-semibold text-text">{photoTotal === null ? '…' : photoTotal.toLocaleString()}</b> photographs</span>
                  <span><b className="font-semibold text-text">{app.events.length}</b> events</span>
                  <span><b className="font-semibold text-text">{app.venues.length}</b> venues</span>
                  <span><b className="font-semibold text-text">{app.equipment.length}</b> equipment records</span>
                </>
              )}
            </div>
          </div>
          <div className="flex w-full items-center justify-between gap-1.5 min-[861px]:w-auto min-[861px]:flex-col min-[861px]:items-end">
            <span className="text-[11px] tracking-[.08em] text-muted">TD PHOTO</span>
            <form role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}&sort=relevance`); }}>
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search photos…" aria-label="Search photos"
                className="min-h-[30px] w-56 rounded-md border border-[#35373D] bg-[#141518] px-2.5 py-1 text-sm text-text placeholder:text-muted/70 focus:border-gold focus:outline-none" />
            </form>
          </div>
        </header>
        <main className="max-w-[1500px] px-3 py-3 pb-16 min-[861px]:px-[22px] min-[861px]:py-[18px]">
          <Page />
        </main>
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
