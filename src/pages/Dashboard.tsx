import { backend } from '../lib/backend';
import { FEATURES } from '../lib/featureFlags';
import { useAppData } from '../state/AppData';
import { Link } from '../router';
import { Card, captureIso, Empty, formatBytes, formatCapture, formatDateRange, PageHeader, Spinner, useAsync, Button } from '../ui/components';
import { Icon } from '../ui/Icons';
import { Thumb } from '../ui/photos';
import { encodeFilters } from '../ui/FilterPanel';
import type { Photo } from '../lib/types';

export function DashboardPage() {
  const { events, venues } = useAppData();
  const stats = useAsync(() => backend.dashboardStats(), []);
  const recentImports = useAsync(() => backend.searchPhotos('', {}, 'imported_desc', 12, 0), []);
  const recentViews = useAsync(() => backend.recentlyViewed(12), []);
  const s = stats.data;

  const today = new Date().toISOString().slice(0, 10);
  const active = events.filter((e) => !!e.start_date && (e.end_date ?? e.start_date) >= today);
  const completed = events.filter((e) => (e.end_date ?? e.start_date ?? '9999') < today).slice(0, 6);
  const venueName = new Map(venues.map((v) => [v.id, v.name]));

  if (stats.error) return <p className="text-red-300">{stats.error}</p>;
  if (!s) return <Spinner label="Counting the archive…" />;

  const libLink = (f: object) => `/library?f=${encodeURIComponent(encodeFilters(f) ?? '')}`;
  const tiles: [string, string | number, string?][] = [
    ['Photographs', s.total_photos.toLocaleString(), '/library'],
    ['Events', s.total_events, '/events'],
    ['Venues', s.total_venues, '/venues'],
    ['Equipment records', s.total_equipment, '/equipment'],
    ['Departments', s.total_departments, '/departments'],
    ['Years represented', s.years.length ? `${s.years.length} (${s.years.length > 1 ? `${s.years[0]}–${s.years[s.years.length - 1]}` : s.years[0]})` : '0'],
    ['Imported in last 7 days', s.recently_imported_7d, '/library?sort=imported_desc'],
    ['Unclassified', s.unclassified, libLink({ unclassified: true })],
    ['Need verification', s.needs_verification, libLink({ verification: ['needs_review'] })],
    ['Favorites', s.favorites, libLink({ favorites: true })],
    ['Storage used', formatBytes(s.storage_bytes)],
    ['AI processing', FEATURES.aiClassification ? Object.entries(s.ai_jobs).map(([k, v]) => `${v} ${k}`).join(', ') || 'Idle' : 'Not enabled (Phase 2)'],
  ];

  return (
    <div className="space-y-8">
      <PageHeader title="Dashboard" subtitle="Live counts from your archive." actions={<Link to="/import"><Button variant="primary" icon="import">Import photographs</Button></Link>} />

      {s.total_photos === 0 && (
        <Empty title="Your archive is empty" action={<Link to="/import"><Button variant="primary" icon="import">Import your first Lightroom exports</Button></Link>}>
          Create an event, then import a folder of JPEG exports from Lightroom Classic. Folder structure and Lightroom metadata are kept.
        </Empty>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {tiles.map(([label, value, to]) => {
          const body = (
            <Card className="h-full p-4 transition hover:border-gold/50">
              <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
              <div className="mt-1 text-xl font-semibold text-text">{value}</div>
            </Card>
          );
          return to ? <Link key={label} to={to}>{body}</Link> : <div key={label}>{body}</div>;
        })}
      </div>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gold">Departments</h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
          {[...s.department_counts].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })).map((d) => (
            <Link key={d.id} to={libLink({ department_ids: [d.id] })}>
              <Card className="flex items-center gap-3 p-3 transition hover:border-gold/50">
                <span className="text-gold"><Icon name={d.icon ?? 'departments'} size={22} /></span>
                <div className="min-w-0">
                  <div className="truncate text-sm">{d.name}</div>
                  <div className="text-xs text-muted">{d.count.toLocaleString()} photo{d.count === 1 ? '' : 's'}</div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-2">
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gold">Active &amp; upcoming events</h2>
          {active.length ? <EventList items={active.slice(0, 6)} venueName={venueName} /> : <p className="text-sm text-muted">No current or upcoming events.</p>}
        </section>
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gold">Recently completed events</h2>
          {completed.length ? <EventList items={completed} venueName={venueName} /> : <p className="text-sm text-muted">No completed events yet.</p>}
        </section>
      </div>

      <PhotoStrip title="Recently imported" photos={recentImports.data?.hits.map((h) => h.photo)} />
      <PhotoStrip title="Recently viewed" photos={recentViews.data} />
    </div>
  );
}

function EventList({ items, venueName }: { items: ReturnType<typeof useAppData>['events']; venueName: Map<string, string> }) {
  return (
    <div className="divide-y divide-line rounded-lg border border-line bg-card">
      {items.map((e) => (
        <Link key={e.id} to={`/events/${e.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-white/[0.03]">
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{e.name}</div>
            <div className="truncate text-xs text-muted">{[e.client, venueName.get(e.venue_id ?? ''), e.city].filter(Boolean).join(' · ')}</div>
          </div>
          <div className="shrink-0 text-xs text-muted">{formatDateRange(e.start_date, e.end_date)}</div>
        </Link>
      ))}
    </div>
  );
}

function PhotoStrip({ title, photos }: { title: string; photos?: Photo[] }) {
  if (!photos?.length) return null;
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gold">{title}</h2>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
        {photos.map((p) => (
          <Link key={p.id} to={`/photo/${p.id}`} className="group">
            <Thumb photo={p} className="aspect-[4/3] rounded-md" />
            <div className="mt-1 truncate text-[11px] text-muted group-hover:text-text">{formatCapture(captureIso(p), { time: false })}</div>
          </Link>
        ))}
      </div>
    </section>
  );
}
