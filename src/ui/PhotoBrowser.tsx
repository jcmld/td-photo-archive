/** Shared browser used by Photo Library and Search: filters + gallery + selection + bulk actions. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { backend } from '../lib/backend';
import type { Department, Photo, PhotoFilters, PhotoSort } from '../lib/types';
import { PRODUCTION_PHASES } from '../lib/types';
import { useAppData } from '../state/AppData';
import { navigate, setQuery, useRoute } from '../router';
import { Badge, Button, cx, Field, Modal, Select, Spinner, useToast } from './components';
import { activeFilterCount, decodeFilters, encodeFilters, FilterPanel, useFilterSummary } from './FilterPanel';
import { Gallery, rememberNav, usePhotoPages, ViewModeToggle, type ViewMode } from './photos';
import { Icon } from './Icons';

const SELECT_ALL_MAX = 10000;

export function PhotoBrowser({ query, defaultSort, showReasons, header }: { query: string; defaultSort: PhotoSort; showReasons?: boolean; header?: React.ReactNode }) {
  const route = useRoute();
  const toast = useToast();
  const filters = useMemo(() => decodeFilters(route.query.get('f')), [route.query]);
  const sort = (route.query.get('sort') as PhotoSort) || defaultSort;
  const [mode, setMode] = useState<ViewMode>(() => { try { return (localStorage.getItem('tdpa.view') as ViewMode) || 'grid'; } catch { return 'grid'; } });
  const [showFilters, setShowFilters] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [lastClicked, setLastClicked] = useState<number | null>(null);
  const [bulk, setBulk] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const [deptLinks, setDeptLinks] = useState<Record<string, string[]>>({});
  const pages = usePhotoPages(query, filters, sort);
  const summary = useFilterSummary(filters);
  const deleted = filters.archive_status === 'deleted';

  // Department icons for the photos on screen.
  const loadedIds = useMemo(() => pages.hits.map((h) => h.photo.id), [pages.hits]);
  const refreshLinks = useCallback(async (ids: string[]) => {
    if (!ids.length) return;
    try {
      const links = await backend.departmentLinksFor(ids);
      setDeptLinks((cur) => { const n = { ...cur }; ids.forEach((id) => { n[id] = links[id] ?? []; }); return n; });
    } catch { /* icons are a convenience; ignore */ }
  }, []);
  useEffect(() => {
    const missing = loadedIds.filter((id) => !(id in deptLinks));
    if (missing.length) void refreshLinks(missing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedIds, refreshLinks]);

  const clearSelection = () => { setSelected(new Set()); setLastClicked(null); };
  const exitSelect = () => { clearSelection(); setSelectMode(false); };
  const setFilters = (f: PhotoFilters) => { clearSelection(); setQuery(route, { f: encodeFilters(f) }); };
  const changeMode = (m: ViewMode) => { setMode(m); try { localStorage.setItem('tdpa.view', m); } catch { /* ignore */ } };

  const toggle = (id: string, range: boolean) => {
    const idx = pages.hits.findIndex((h) => h.photo.id === id);
    setSelected((s) => {
      const n = new Set(s);
      if (range && lastClicked !== null && idx >= 0) {
        const [a, b] = [Math.min(lastClicked, idx), Math.max(lastClicked, idx)];
        pages.hits.slice(a, b + 1).forEach((h) => n.add(h.photo.id));
      } else if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
    setLastClicked(idx);
  };

  // Keyboard: Esc leaves select mode, Cmd/Ctrl+A selects everything loaded.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select,[role=dialog]')) return;
      if (e.key === 'Escape' && (selectMode || selected.size)) exitSelect();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && pages.hits.length) {
        e.preventDefault();
        setSelectMode(true);
        setSelected(new Set(loadedIds));
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const selectAllMatching = async () => {
    setSelectingAll(true);
    try {
      const ids = await backend.listPhotoIds(query, filters, SELECT_ALL_MAX);
      setSelected(new Set(ids));
      if (ids.length >= SELECT_ALL_MAX) toast(`Selected the first ${SELECT_ALL_MAX.toLocaleString()} photos. Narrow the filters to select the rest.`, 'info');
    } catch (e) { toast((e as Error).message, 'error'); }
    finally { setSelectingAll(false); }
  };

  const ids = [...selected];
  const afterChange = async (msg: string) => {
    toast(msg);
    if (filters.unclassified || filters.department_no_sub) clearSelection();   // sorted photos leave these views
    setDeptLinks({});
    pages.reload();
  };
  const act = async (label: string, fn: () => Promise<void>, keepSelection = false) => {
    try {
      await fn();
      if (!keepSelection) clearSelection();
      await afterChange(`${label} — ${ids.length} photo${ids.length === 1 ? '' : 's'}.`);
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  const inSelect = selectMode || selected.size > 0;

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
          <Button variant={inSelect ? 'primary' : 'secondary'} icon="check" aria-pressed={inSelect}
            onClick={() => (inSelect ? exitSelect() : setSelectMode(true))}>
            {inSelect ? 'Done selecting' : 'Select'}
          </Button>
          <button type="button" onClick={() => setFilters({ ...filters, unclassified: filters.unclassified ? undefined : true, department_ids: undefined, department_no_sub: undefined })}
            className={cx('rounded-full border px-3 py-1.5 text-xs', filters.unclassified ? 'border-gold bg-gold/15 text-gold' : 'border-line text-muted hover:text-text')}>
            No department yet
          </button>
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

        {inSelect && (
          <div className="sticky top-14 z-20 mb-3 rounded-lg border border-gold/50 bg-card shadow-lg lg:top-2">
            <div className="flex flex-wrap items-center gap-2 px-3 py-2">
              <span className="text-sm font-semibold text-gold">{selected.size.toLocaleString()} selected</span>
              {selected.size === 0 && <span className="text-xs text-muted">Tap or click photos to select them. Shift-click selects a range.</span>}
              <Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => setSelected(new Set(loadedIds))}>Select all on screen</Button>
              {pages.total > loadedIds.length && (
                <Button variant="ghost" className="!px-2 !py-1 text-xs" disabled={selectingAll} onClick={() => void selectAllMatching()}>
                  {selectingAll ? 'Selecting…' : `Select all ${pages.total.toLocaleString()}`}
                </Button>
              )}
              {selected.size > 0 && <Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={clearSelection}>Clear</Button>}
              <span className="flex-1" />
              {selected.size > 0 && (deleted ? (
                <Button icon="refresh" onClick={() => act('Restored', () => backend.setArchiveStatus(ids, 'active'))}>Restore</Button>
              ) : (
                <>
                  <Button icon="edit" onClick={() => setBulk(true)}>Event / venue / phase…</Button>
                  <Button icon="heart" onClick={() => act('Added to favorites', () => backend.bulkUpdatePhotos(ids, { is_favorite: true }), true)}>Favorite</Button>
                  <Button variant="danger" icon="trash" onClick={() => confirm(`Move ${ids.length} photographs to Deleted? They can be restored later.`) && act('Moved to Deleted', () => backend.setArchiveStatus(ids, 'deleted'))}>Delete</Button>
                </>
              ))}
            </div>
            {!deleted && (
              <DepartmentQuickBar selectedIds={ids} focusDepartmentId={filters.department_ids?.[0] ?? filters.department_no_sub}
                onApply={async (deptIds, remove, label) => {
                  try {
                    if (remove) await backend.removePhotoDepartments(ids, deptIds);
                    else await backend.addPhotoDepartments(ids, deptIds, 'user');
                    await afterChange(`${remove ? 'Removed' : 'Added'} ${label} ${remove ? 'from' : 'to'} ${ids.length} photo${ids.length === 1 ? '' : 's'}.`);
                  } catch (e) { toast((e as Error).message, 'error'); }
                }} />
            )}
          </div>
        )}

        <Gallery pages={pages} mode={mode} selected={selected} onToggleSelect={toggle} showReasons={showReasons}
          selectMode={inSelect} deptLinks={deptLinks}
          onOpen={(h, i) => { rememberNav(pages.hits.map((x) => x.photo.id), i); navigate(`/photo/${h.photo.id}`); }}
          emptyText={filters.unclassified ? 'Every photo here has a department.' : filters.department_no_sub ? 'Every photo in this department has a subcategory.' : query ? 'Try fewer or different words, or clear some filters.' : 'Adjust the filters, or import photographs.'} />

        {bulk && <BulkAssign ids={ids} onClose={() => setBulk(false)} onDone={() => { setBulk(false); void afterChange(`Updated ${ids.length} photographs.`); }} />}
      </div>
    </div>
  );
}

/**
 * One-click department assignment for the current selection.
 * Click a department to add it to every selected photo; open its arrow for subcategories.
 * Switch to "Remove" to take a department off. Counts show how many selected photos already have it.
 */
function DepartmentQuickBar({ selectedIds, onApply, focusDepartmentId }: {
  selectedIds: string[]; onApply(deptIds: string[], remove: boolean, label: string): Promise<void>; focusDepartmentId?: string;
}) {
  const { topDepartments, subDepartments, departments } = useAppData();
  const [remove, setRemove] = useState(false);
  // When the library is filtered to a department (or one of its subcategories), offer its subcategories first.
  const focusTop = useMemo(() => {
    const d = departments.find((x) => x.id === focusDepartmentId);
    if (!d) return undefined;
    return d.parent_id ? topDepartments.find((t) => t.id === d.parent_id) : topDepartments.find((t) => t.id === d.id);
  }, [focusDepartmentId, departments, topDepartments]);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => setShowAll(false), [focusTop?.id]);
  const focused = !!focusTop && !showAll && subDepartments(focusTop.id).length > 0;
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const key = selectedIds.length <= 2000 ? selectedIds.join(',') : `${selectedIds.length}`;

  // How many selected photos already carry each department (and subcategory).
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    if (!selectedIds.length) { setCounts({}); return; }
    const t = setTimeout(async () => {
      try {
        const links = await backend.departmentLinksFor(selectedIds);
        if (!alive) return;
        const c: Record<string, number> = {};
        for (const list of Object.values(links)) {
          const seen = new Set<string>();
          for (const d of list) { seen.add(d); }
          for (const d of seen) c[d] = (c[d] ?? 0) + 1;
          // a photo with any subcategory also counts toward its department
          for (const top of topDepartments) {
            if (!seen.has(top.id) && subDepartments(top.id).some((s) => seen.has(s.id))) c[`top:${top.id}`] = (c[`top:${top.id}`] ?? 0) + 1;
          }
        }
        setCounts(c);
      } catch { /* counts are informational */ }
    }, 250);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);

  const apply = async (d: Department, label: string) => {
    if (!selectedIds.length || busy) return;
    setBusy(d.id);
    await onApply([d.id], remove, label);
    setBusy(null);
    setTick((x) => x + 1);
  };

  const n = selectedIds.length;
  const countFor = (d: Department) => (counts[d.id] ?? 0) + (d.parent_id ? 0 : counts[`top:${d.id}`] ?? 0);
  const openDept = topDepartments.find((d) => d.id === open);

  return (
    <div className="border-t border-line px-3 py-2">
      <div className="mb-2 flex items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-gold">Departments</span>
        <div className="flex overflow-hidden rounded-md border border-line text-xs" role="group" aria-label="Add or remove">
          <button type="button" onClick={() => setRemove(false)} aria-pressed={!remove} className={cx('px-2.5 py-1', !remove ? 'bg-gold text-bg font-semibold' : 'text-muted hover:text-text')}>Add</button>
          <button type="button" onClick={() => setRemove(true)} aria-pressed={remove} className={cx('px-2.5 py-1', remove ? 'bg-red-900/70 text-red-100 font-semibold' : 'text-muted hover:text-text')}>Remove</button>
        </div>
        <span className="hidden text-xs text-muted sm:inline">
          {n ? `One click ${remove ? 'removes' : 'adds'} ${focused ? 'a subcategory' : 'a department'} ${remove ? 'from' : 'to'} all ${n} selected${focused ? '' : ' · ▾ for subcategories'}` : 'Select photos first'}
        </span>
      </div>
      {focused && focusTop ? (
        <div>
          <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
            <span className="flex items-center gap-1.5 text-text"><span className="text-gold"><Icon name={focusTop.icon ?? 'departments'} size={15} /></span>{focusTop.name} subcategories</span>
            <button type="button" className="underline hover:text-text" onClick={() => setShowAll(true)}>Show all departments</button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {subDepartments(focusTop.id).map((s) => {
              const c = counts[s.id] ?? 0;
              const all = n > 0 && c >= n;
              return (
                <button key={s.id} type="button" disabled={!n || !!busy} onClick={() => void apply(s, `${focusTop.name} › ${s.name}`)}
                  title={`${remove ? 'Remove' : 'Add'} ${focusTop.name} › ${s.name} ${remove ? 'from' : 'to'} ${n} selected`}
                  className={cx('flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm disabled:opacity-40',
                    all ? 'border-gold bg-gold/15 text-gold' : 'border-line text-text', remove ? 'hover:bg-red-950/60' : 'hover:border-gold/60 hover:bg-gold/10')}>
                  {busy === s.id && <Spinner />}{s.name}
                  {n > 0 && c > 0 && <span className={cx('rounded px-1 text-[10px]', all ? 'bg-gold text-bg' : 'bg-white/10 text-muted')}>{all ? 'all' : `${c}/${n}`}</span>}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
      <div className="flex flex-wrap gap-1.5">
        {focusTop && showAll && (
          <button type="button" className="mr-1 self-center text-xs text-muted underline hover:text-text" onClick={() => setShowAll(false)}>← {focusTop.name} subcategories</button>
        )}
        {topDepartments.map((d) => {
          const c = countFor(d);
          const all = n > 0 && c >= n;
          return (
            <span key={d.id} className={cx('flex items-stretch overflow-hidden rounded-md border text-sm transition',
              open === d.id ? 'border-gold' : all ? 'border-gold/70' : 'border-line',
              all && 'bg-gold/10')}>
              <button type="button" disabled={!n || !!busy} onClick={() => void apply(d, d.name)}
                title={`${remove ? 'Remove' : 'Add'} ${d.name} ${remove ? 'from' : 'to'} ${n} selected`}
                className={cx('flex items-center gap-1.5 px-2.5 py-1.5 disabled:opacity-40', remove ? 'hover:bg-red-950/60' : 'hover:bg-gold/15')}>
                {busy === d.id ? <Spinner /> : <span className="text-gold"><Icon name={d.icon ?? 'departments'} size={16} /></span>}
                <span>{d.name}</span>
                {n > 0 && c > 0 && <span className={cx('rounded px-1 text-[10px]', all ? 'bg-gold text-bg' : 'bg-white/10 text-muted')}>{all ? 'all' : `${c}/${n}`}</span>}
              </button>
              {subDepartments(d.id).length > 0 && (
                <button type="button" aria-label={`${d.name} subcategories`} aria-expanded={open === d.id}
                  onClick={() => setOpen(open === d.id ? null : d.id)}
                  className={cx('border-l border-line px-1.5 text-xs', open === d.id ? 'bg-gold/15 text-gold' : 'text-muted hover:text-text')}>▾</button>
              )}
            </span>
          );
        })}
      </div>
      )}
      {!focused && openDept && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-md bg-bg2 p-2">
          <span className="mr-1 text-xs text-muted">{openDept.name} ›</span>
          {subDepartments(openDept.id).map((s) => {
            const c = counts[s.id] ?? 0;
            const all = n > 0 && c >= n;
            return (
              <button key={s.id} type="button" disabled={!n || !!busy} onClick={() => void apply(s, `${openDept.name} › ${s.name}`)}
                className={cx('flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs disabled:opacity-40',
                  all ? 'border-gold bg-gold/15 text-gold' : 'border-line text-text', remove ? 'hover:bg-red-950/60' : 'hover:border-gold/60')}>
                {busy === s.id && <Spinner />}{s.name}
                {n > 0 && c > 0 && <span className="text-[10px] text-muted">{all ? '✓' : `${c}/${n}`}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function BulkAssign({ ids, onClose, onDone }: { ids: string[]; onClose(): void; onDone(): void }) {
  const { events, spaces, venues, rooms } = useAppData();
  const toast = useToast();
  const [eventId, setEventId] = useState('');
  const [spaceId, setSpaceId] = useState('');
  const [venueId, setVenueId] = useState('');
  const [roomId, setRoomId] = useState('');
  const [phase, setPhase] = useState('');
  const [busy, setBusy] = useState(false);
  const ev = events.find((e) => e.id === eventId);
  const effectiveVenue = venueId || ev?.venue_id || '';

  const apply = async () => {
    setBusy(true);
    try {
      const patch: Partial<Photo> = {};
      if (eventId) {
        patch.event_id = eventId === '__none' ? null : eventId;
        patch.event_space_id = spaceId || null;
        if (!venueId && ev) patch.venue_id = ev.venue_id ?? null;
        const sp = spaces.find((s) => s.id === spaceId);
        if (!roomId && sp?.room_id) patch.room_id = sp.room_id;
      }
      if (venueId) patch.venue_id = venueId === '__none' ? null : venueId;
      if (roomId) patch.room_id = roomId === '__none' ? null : roomId;
      if (phase) patch.production_phase = (phase === '__none' ? null : phase) as Photo['production_phase'];
      if (!Object.keys(patch).length) { onClose(); return; }
      await backend.bulkUpdatePhotos(ids, patch);
      onDone();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open wide title={`Set event, venue or phase for ${ids.length} photographs`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || (!eventId && !venueId && !roomId && !phase)} onClick={apply}>Apply</Button></>}>
      <p className="mb-3 text-sm text-muted">Only the fields you change are applied. Departments, notes and favorites are not affected.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Event"><Select value={eventId} onChange={(e) => { setEventId(e.target.value); setSpaceId(''); }}>
          <option value="">Leave unchanged</option><option value="__none">— No event —</option>
          {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </Select></Field>
        <Field label="Production space"><Select value={spaceId} disabled={!eventId || eventId === '__none'} onChange={(e) => setSpaceId(e.target.value)}>
          <option value="">None</option>{spaces.filter((s) => s.event_id === eventId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select></Field>
        <Field label="Venue" hint={eventId && !venueId && ev?.venue_id ? `Will use the event's venue: ${venues.find((v) => v.id === ev.venue_id)?.name}` : undefined}>
          <Select value={venueId} onChange={(e) => { setVenueId(e.target.value); setRoomId(''); }}>
            <option value="">{eventId ? "Use the event's venue" : 'Leave unchanged'}</option><option value="__none">— No venue —</option>
            {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
        </Field>
        <Field label="Room"><Select value={roomId} disabled={!effectiveVenue || effectiveVenue === '__none'} onChange={(e) => setRoomId(e.target.value)}>
          <option value="">Leave unchanged</option><option value="__none">— No room —</option>
          {rooms.filter((r) => r.venue_id === effectiveVenue).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </Select></Field>
        <Field label="Production phase"><Select value={phase} onChange={(e) => setPhase(e.target.value)}>
          <option value="">Leave unchanged</option><option value="__none">— Not set —</option>
          {PRODUCTION_PHASES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select></Field>
      </div>
    </Modal>
  );
}
