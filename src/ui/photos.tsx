/**
 * Photo gallery building blocks: signed-URL loading, paged gallery with
 * grid / list / contact-sheet modes, selection, and the "why it matched" chips.
 * Galleries load pages of 120 on demand — the whole archive is never in memory.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { backend } from '../lib/backend';
import type { Photo, PhotoFilters, PhotoSort, SearchHit } from '../lib/types';
import { phaseLabel } from '../lib/types';
import { useAppData } from '../state/AppData';
import { Badge, captureIso, cx, Empty, formatCapture, IconButton, Spinner, Stars } from './components';
import { Icon } from './Icons';
import { Link } from '../router';

const PAGE = 120;

// ---------------------------------------------------------------- signed URLs
const urlListeners = new Set<() => void>();
const urlStore = new Map<string, string>();
let pending = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

function requestUrls(paths: string[]) {
  let added = false;
  for (const p of paths) if (p && !urlStore.has(p) && !pending.has(p)) { pending.add(p); added = true; }
  if (!added || timer) return;
  timer = setTimeout(async () => {
    const batch = [...pending];
    pending = new Set();
    timer = null;
    try {
      const res = await backend.imageUrls(batch);
      Object.entries(res).forEach(([k, v]) => urlStore.set(k, v));
    } catch { /* show placeholders; a later request retries */ }
    urlListeners.forEach((l) => l());
  }, 30);
}

export function invalidateImageUrl(path?: string | null) { if (path) urlStore.delete(path); }

export function useImageUrl(path?: string | null): string | undefined {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    urlListeners.add(l);
    if (path) requestUrls([path]);
    return () => { urlListeners.delete(l); };
  }, [path]);
  return path ? urlStore.get(path) : undefined;
}

export function Thumb({ photo, className, fit = 'cover', large }: { photo: Photo; className?: string; fit?: 'cover' | 'contain'; large?: boolean }) {
  const url = useImageUrl(large ? photo.storage_path : photo.thumbnail_path ?? photo.storage_path);
  return (
    <div className={cx('relative overflow-hidden bg-bg2', className)}>
      {url ? (
        <img src={url} alt={photo.lr_title || photo.original_filename} loading="lazy" draggable={false}
          className={cx('h-full w-full', fit === 'cover' ? 'object-cover' : 'object-contain')} />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-muted/40"><Icon name="library" size={28} /></div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- paging hook
export function usePhotoPages(query: string, filters: PhotoFilters, sort: PhotoSort) {
  const key = JSON.stringify([query, filters, sort]);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gen = useRef(0);

  const load = useCallback(async (offset: number, reset: boolean) => {
    const my = ++gen.current;
    setLoading(true);
    try {
      const page = await backend.searchPhotos(query, filters, sort, PAGE, offset);
      if (my !== gen.current) return;
      setHits((h) => (reset ? page.hits : [...h, ...page.hits]));
      setTotal(page.total);
      setError(null);
    } catch (e) {
      if (my === gen.current) setError((e as Error).message);
    } finally {
      if (my === gen.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => { setHits([]); void load(0, true); }, [load]);

  return {
    hits, total, loading, error,
    hasMore: hits.length < total,
    loadMore: () => { if (!loading && hits.length < total) void load(hits.length, false); },
    reload: () => void load(0, true),
    patchLocal: (id: string, patch: Partial<Photo>) => setHits((h) => h.map((x) => (x.photo.id === id ? { ...x, photo: { ...x.photo, ...patch } } : x))),
  };
}

// ---------------------------------------------------------------- gallery
export type ViewMode = 'grid' | 'list' | 'contact';

export function ViewModeToggle({ mode, onChange }: { mode: ViewMode; onChange(m: ViewMode): void }) {
  return (
    <div className="flex rounded-md border border-line">
      <IconButton icon="grid" label="Grid view" active={mode === 'grid'} onClick={() => onChange('grid')} />
      <IconButton icon="list" label="List view" active={mode === 'list'} onClick={() => onChange('list')} />
      <IconButton icon="contact" label="Contact sheet" active={mode === 'contact'} onClick={() => onChange('contact')} />
    </div>
  );
}

export function Gallery({
  pages, mode, selected, onToggleSelect, onOpen, showReasons, emptyText, selectMode, deptLinks,
}: {
  pages: ReturnType<typeof usePhotoPages>;
  mode: ViewMode;
  selected?: Set<string>;
  onToggleSelect?: (id: string, range: boolean) => void;
  onOpen: (hit: SearchHit, index: number) => void;
  showReasons?: boolean;
  emptyText?: React.ReactNode;
  /** when true, clicking/tapping a photo selects it instead of opening it */
  selectMode?: boolean;
  /** photo id -> department ids, shown as small icons on thumbnails */
  deptLinks?: Record<string, string[]>;
}) {
  const sentinel = useRef<HTMLDivElement>(null);
  const { events, spaces, departments } = useAppData();
  const deptTop = useMemo(() => {
    const byId = new Map(departments.map((d) => [d.id, d]));
    return (id: string) => { const d = byId.get(id); return d?.parent_id ? byId.get(d.parent_id) : d; };
  }, [departments]);
  const eventName = useMemo(() => new Map(events.map((e) => [e.id, e.name])), [events]);
  const spaceName = useMemo(() => new Map(spaces.map((s) => [s.id, s.name])), [spaces]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && pages.loadMore(), { rootMargin: '800px' });
    io.observe(el);
    return () => io.disconnect();
  }, [pages]);

  if (pages.error) return <p className="text-sm text-red-300">Could not load photos: {pages.error}</p>;
  if (!pages.loading && pages.hits.length === 0) return <Empty title="No photographs found">{emptyText}</Empty>;

  const sel = (h: SearchHit, e: React.MouseEvent) => {
    e.stopPropagation();
    onToggleSelect?.(h.photo.id, e.shiftKey);
  };
  // Select mode, or Cmd/Ctrl/Shift-click anywhere on a photo, selects; otherwise it opens.
  const activate = (h: SearchHit, i: number, e: React.MouseEvent) => {
    if (onToggleSelect && (selectMode || e.metaKey || e.ctrlKey || e.shiftKey)) { sel(h, e); return; }
    onOpen(h, i);
  };
  const deptIcons = (id: string) => {
    const tops = new Map<string, { name: string; icon: string }>();
    for (const d of deptLinks?.[id] ?? []) { const t = deptTop(d); if (t) tops.set(t.id, { name: t.name, icon: t.icon ?? 'departments' }); }
    return [...tops.values()].sort((a, b) => a.name.localeCompare(b.name));
  };

  return (
    <div>
      {mode === 'list' ? (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-bg2 text-left text-xs uppercase tracking-wider text-muted">
              <tr>
                {onToggleSelect && <th className="w-8 p-2" />}
                <th className="w-20 p-2" /><th className="p-2">File</th><th className="p-2">Captured</th><th className="p-2">Event / space</th>
                <th className="p-2">Phase</th><th className="p-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {pages.hits.map((h, i) => (
                <tr key={h.photo.id} onClick={(e) => activate(h, i, e)} className={cx('cursor-pointer border-t border-line hover:bg-white/[0.03]', selected?.has(h.photo.id) && 'bg-gold/10')}>
                  {onToggleSelect && (
                    <td className="p-2" onClick={(e) => sel(h, e)}>
                      <input type="checkbox" readOnly checked={selected?.has(h.photo.id) ?? false} className="accent-[#D4AF37]" aria-label="Select" />
                    </td>
                  )}
                  <td className="p-2"><Thumb photo={h.photo} className="h-12 w-16 rounded" /></td>
                  <td className="p-2">
                    <div className="font-medium">{h.photo.lr_title || h.photo.original_filename}</div>
                    <div className="text-xs text-muted">{h.photo.original_filename} {h.photo.is_favorite && <span className="text-gold">♥</span>} <Stars value={h.photo.lr_rating} /></div>
                    {showReasons && <Reasons reasons={h.match_reasons} />}
                  </td>
                  <td className="whitespace-nowrap p-2 text-muted">{formatCapture(captureIso(h.photo))}</td>
                  <td className="p-2 text-muted">{eventName.get(h.photo.event_id ?? '') ?? '—'}{h.photo.event_space_id && <> · {spaceName.get(h.photo.event_space_id)}</>}</td>
                  <td className="p-2 text-muted">{phaseLabel(h.photo.production_phase) || '—'}</td>
                  <td className="p-2"><VerificationBadge status={h.photo.verification_status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={cx('grid gap-2', mode === 'grid' ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6' : 'grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10')}>
          {pages.hits.map((h, i) => (
            <div key={h.photo.id} onClick={(e) => activate(h, i, e)} role="button" tabIndex={0}
              aria-pressed={selectMode ? selected?.has(h.photo.id) : undefined}
              aria-label={`${h.photo.lr_title || h.photo.original_filename}${selected?.has(h.photo.id) ? ' (selected)' : ''}`}
              onKeyDown={(e) => { if (e.key === 'Enter' || (e.key === ' ' && selectMode)) { e.preventDefault(); if (selectMode) onToggleSelect?.(h.photo.id, e.shiftKey); else onOpen(h, i); } }}
              className={cx('group relative cursor-pointer select-none overflow-hidden rounded-md border-2 bg-bg2 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold',
                selected?.has(h.photo.id) ? 'border-gold' : 'border-transparent hover:border-line')}>
              <div className="relative">
                <Thumb photo={h.photo} className={cx(mode === 'grid' ? 'aspect-[4/3]' : 'aspect-square', selected?.has(h.photo.id) && 'opacity-80')} />
                {selected?.has(h.photo.id) && <div className="pointer-events-none absolute inset-0 bg-gold/15" />}
                {deptLinks && (
                  <div className="pointer-events-none absolute bottom-1 left-1 flex gap-0.5">
                    {deptIcons(h.photo.id).slice(0, mode === 'grid' ? 5 : 3).map((d) => (
                      <span key={d.name} title={d.name} className="rounded bg-black/70 p-0.5 text-gold"><Icon name={d.icon} size={mode === 'grid' ? 14 : 11} /></span>
                    ))}
                  </div>
                )}
              </div>
              {onToggleSelect && (
                <button type="button" aria-label={selected?.has(h.photo.id) ? 'Deselect photo' : 'Select photo'} onClick={(e) => sel(h, e)}
                  className={cx('absolute left-0 top-0 flex h-10 w-10 items-start justify-start p-1.5',
                    selectMode || selected?.has(h.photo.id) ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100')}>
                  <span className={cx('flex h-6 w-6 items-center justify-center rounded-full border-2 text-bg shadow transition',
                    selected?.has(h.photo.id) ? 'border-gold bg-gold' : 'border-white bg-black/50 hover:border-gold')}>
                    {selected?.has(h.photo.id) && <Icon name="check" size={15} strokeWidth={3} />}
                  </span>
                </button>
              )}
              {h.photo.is_favorite && <span className="absolute right-1.5 top-1 text-sm text-gold drop-shadow">♥</span>}
              {mode === 'grid' && (
                <div className="px-2 py-1.5">
                  <div className="truncate text-xs text-text">{h.photo.lr_title || h.photo.original_filename}</div>
                  <div className="flex items-center justify-between gap-1 text-[11px] text-muted">
                    <span className="truncate">{formatCapture(captureIso(h.photo), { time: false })}</span>
                    <Stars value={h.photo.lr_rating} />
                  </div>
                  {showReasons && <Reasons reasons={h.match_reasons} compact />}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <div ref={sentinel} className="h-10" />
      {pages.loading && <div className="flex justify-center py-4"><Spinner label="Loading photographs…" /></div>}
    </div>
  );
}

export function Reasons({ reasons, compact }: { reasons: string[]; compact?: boolean }) {
  if (!reasons?.length) return null;
  const shown = compact ? reasons.slice(0, 2) : reasons;
  return (
    <div className="mt-1 flex flex-wrap gap-1" title={reasons.join('\n')}>
      {shown.map((r) => <span key={r} className="max-w-full truncate"><Badge tone="gold">{r}</Badge></span>)}
      {compact && reasons.length > 2 && <Badge>+{reasons.length - 2}</Badge>}
    </div>
  );
}

export function VerificationBadge({ status }: { status: Photo['verification_status'] }) {
  const map = {
    verified: ['Verified', 'ok'], unverified: ['Unverified', 'neutral'], ai_suggested: ['AI suggested', 'warn'],
    needs_review: ['Needs review', 'warn'], rejected: ['Rejected', 'danger'],
  } as const;
  const [label, tone] = map[status] ?? map.unverified;
  return <Badge tone={tone}>{label}</Badge>;
}

export function PhotoLink({ photo, children }: { photo: Photo; children: React.ReactNode }) {
  return <Link to={`/photo/${photo.id}`}>{children}</Link>;
}

// Lets the photo page step to previous/next within the gallery it was opened from.
export function rememberNav(ids: string[], index: number) {
  try { sessionStorage.setItem('tdpa.nav', JSON.stringify({ ids, index })); } catch { /* ignore */ }
}
export function readNav(): { ids: string[]; index: number } | null {
  try { return JSON.parse(sessionStorage.getItem('tdpa.nav') ?? 'null'); } catch { return null; }
}
