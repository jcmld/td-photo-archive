/** Shared browser used by Photo Library and Search: filters + gallery + bulk actions. */
import { useMemo, useState } from 'react';
import { backend } from '../lib/backend';
import type { Photo, PhotoFilters, PhotoSort } from '../lib/types';
import { PRODUCTION_PHASES } from '../lib/types';
import { useAppData } from '../state/AppData';
import { navigate, setQuery, useRoute } from '../router';
import { Badge, Button, cx, Field, Modal, Select, useToast } from './components';
import { activeFilterCount, decodeFilters, encodeFilters, FilterPanel, useFilterSummary } from './FilterPanel';
import { Gallery, rememberNav, usePhotoPages, ViewModeToggle, type ViewMode } from './photos';
import { DepartmentPicker } from './DepartmentPicker';

export function PhotoBrowser({ query, defaultSort, showReasons, header }: { query: string; defaultSort: PhotoSort; showReasons?: boolean; header?: React.ReactNode }) {
  const route = useRoute();
  const toast = useToast();
  const filters = useMemo(() => decodeFilters(route.query.get('f')), [route.query]);
  const sort = (route.query.get('sort') as PhotoSort) || defaultSort;
  const [mode, setMode] = useState<ViewMode>(() => (localStorage.getItem('tdpa.view') as ViewMode) || 'grid');
  const [showFilters, setShowFilters] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [lastClicked, setLastClicked] = useState<number | null>(null);
  const [bulk, setBulk] = useState(false);
  const pages = usePhotoPages(query, filters, sort);
  const summary = useFilterSummary(filters);
  const deleted = filters.archive_status === 'deleted';

  const setFilters = (f: PhotoFilters) => { setSelected(new Set()); setQuery(route, { f: encodeFilters(f) }); };
  const changeMode = (m: ViewMode) => { setMode(m); try { localStorage.setItem('tdpa.view', m); } catch { /* ignore */ } };

  const toggle = (id: string, range: boolean) => {
    const idx = pages.hits.findIndex((h) => h.photo.id === id);
    setSelected((s) => {
      const n = new Set(s);
      if (range && lastClicked !== null) {
        const [a, b] = [Math.min(lastClicked, idx), Math.max(lastClicked, idx)];
        pages.hits.slice(a, b + 1).forEach((h) => n.add(h.photo.id));
      } else if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
    setLastClicked(idx);
  };

  const ids = [...selected];
  const act = async (label: string, fn: () => Promise<void>) => {
    try { await fn(); toast(`${label} — ${ids.length} photo${ids.length === 1 ? '' : 's'}.`); setSelected(new Set()); pages.reload(); }
    catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <div className="flex gap-6">
      <aside className={cx('w-64 shrink-0', showFilters ? 'fixed inset-0 z-40 w-full overflow-y-auto bg-bg p-4 lg:static lg:z-auto lg:w-64 lg:bg-transparent lg:p-0' : 'hidden lg:block')}>
        <div className="lg:sticky lg:top-4">
          <FilterPanel filters={filters} onChange={setFilters} />
          <Button className="mt-4 w-full lg:hidden" variant="primary" onClick={() => setShowFilters(false)}>Show {pages.total.toLocaleString()} results</Button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {header}
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button className="lg:hidden" icon="filter" onClick={() => setShowFilters(true)}>Filters{activeFilterCount(filters) ? ` (${activeFilterCount(filters)})` : ''}</Button>
          <span className="text-sm text-muted">{pages.loading && !pages.hits.length ? 'Searching…' : `${pages.total.toLocaleString()} photograph${pages.total === 1 ? '' : 's'}`}</span>
          <div className="ml-auto flex items-center gap-2">
            <Select className="!w-auto" value={sort} onChange={(e) => setQuery(route, { sort: e.target.value })} aria-label="Sort">
              {query && <option value="relevance">Best match</option>}
              <option value="capture_desc">Newest capture first</option>
              <option value="capture_asc">Oldest capture first (chronological)</option>
              <option value="imported_desc">Recently imported</option>
              <option value="filename">Filename</option>
            </Select>
            <ViewModeToggle mode={mode} onChange={changeMode} />
          </div>
        </div>

        {summary.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-1 text-xs text-muted">
            Matching filters: {summary.map((s) => <Badge key={s}>{s}</Badge>)}
          </div>
        )}

        {selected.size > 0 && (
          <div className="sticky top-14 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-gold/40 bg-card px-3 py-2 lg:top-2">
            <span className="text-sm text-gold">{selected.size} selected</span>
            <Button variant="ghost" onClick={() => setSelected(new Set(pages.hits.map((h) => h.photo.id)))}>Select all loaded</Button>
            <Button variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
            <span className="flex-1" />
            {deleted ? (
              <Button icon="refresh" onClick={() => act('Restored', () => backend.setArchiveStatus(ids, 'active'))}>Restore</Button>
            ) : (
              <>
                <Button icon="edit" onClick={() => setBulk(true)}>Assign…</Button>
                <Button icon="heart" onClick={() => act('Added to favorites', () => backend.bulkUpdatePhotos(ids, { is_favorite: true }))}>Favorite</Button>
                <Button variant="danger" icon="trash" onClick={() => confirm(`Move ${ids.length} photographs to Deleted? They can be restored later.`) && act('Moved to Deleted', () => backend.setArchiveStatus(ids, 'deleted'))}>Delete</Button>
              </>
            )}
          </div>
        )}

        <Gallery pages={pages} mode={mode} selected={selected} onToggleSelect={toggle} showReasons={showReasons}
          onOpen={(h, i) => { rememberNav(pages.hits.map((x) => x.photo.id), i); navigate(`/photo/${h.photo.id}`); }}
          emptyText={query ? 'Try fewer or different words, or clear some filters.' : 'Adjust the filters, or import photographs.'} />

        {bulk && <BulkAssign ids={ids} onClose={() => setBulk(false)} onDone={() => { setBulk(false); setSelected(new Set()); pages.reload(); }} />}
      </div>
    </div>
  );
}

function BulkAssign({ ids, onClose, onDone }: { ids: string[]; onClose(): void; onDone(): void }) {
  const { events, spaces } = useAppData();
  const toast = useToast();
  const [eventId, setEventId] = useState('');
  const [spaceId, setSpaceId] = useState('');
  const [phase, setPhase] = useState('');
  const [depts, setDepts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const apply = async () => {
    setBusy(true);
    try {
      const patch: Partial<Photo> = {};
      if (eventId) {
        const ev = events.find((e) => e.id === eventId);
        patch.event_id = eventId;
        patch.venue_id = ev?.venue_id ?? null;
        patch.event_space_id = spaceId || null;
      }
      if (phase) patch.production_phase = phase as Photo['production_phase'];
      if (Object.keys(patch).length) await backend.bulkUpdatePhotos(ids, patch);
      if (depts.length) await backend.addPhotoDepartments(ids, depts, 'user');
      toast(`Updated ${ids.length} photographs.`);
      onDone();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open wide title={`Assign ${ids.length} photographs`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || (!eventId && !phase && !depts.length)} onClick={apply}>Apply</Button></>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Event"><Select value={eventId} onChange={(e) => { setEventId(e.target.value); setSpaceId(''); }}>
          <option value="">Leave unchanged</option>{events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </Select></Field>
        <Field label="Production space"><Select value={spaceId} disabled={!eventId} onChange={(e) => setSpaceId(e.target.value)}>
          <option value="">None</option>{spaces.filter((s) => s.event_id === eventId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select></Field>
        <Field label="Production phase"><Select value={phase} onChange={(e) => setPhase(e.target.value)}>
          <option value="">Leave unchanged</option>{PRODUCTION_PHASES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select></Field>
      </div>
      <div className="mt-4">
        <div className="mb-2 text-xs font-medium uppercase tracking-wider text-muted">Add departments (existing ones are kept)</div>
        <DepartmentPicker value={depts} onChange={setDepts} />
      </div>
    </Modal>
  );
}
