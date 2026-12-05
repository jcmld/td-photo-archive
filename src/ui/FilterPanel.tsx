import { useMemo } from 'react';
import type { Confidentiality, PhotoFilters, VerificationStatus } from '../lib/types';
import { CONFIDENTIALITY_LEVELS, PRODUCTION_PHASES } from '../lib/types';
import { useAppData } from '../state/AppData';
import { Button, Field, Input, Select } from './components';
import { Icon } from './Icons';

export function encodeFilters(f: PhotoFilters): string | null {
  const clean = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && !v.length)));
  return Object.keys(clean).length ? JSON.stringify(clean) : null;
}
export function decodeFilters(s: string | null): PhotoFilters {
  if (!s) return {};
  try { return JSON.parse(s) as PhotoFilters; } catch { return {}; }
}

export function activeFilterCount(f: PhotoFilters) {
  return Object.entries(f).filter(([k, v]) => k !== 'archive_status' && v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && !v.length)).length;
}

export function FilterPanel({ filters, onChange }: { filters: PhotoFilters; onChange(f: PhotoFilters): void }) {
  const { events, families, venues, rooms, spaces, topDepartments, subDepartments, departments, equipment, manufacturers } = useAppData();
  const set = (patch: Partial<PhotoFilters>) => onChange({ ...filters, ...patch });
  const eventId = filters.event_ids?.[0] ?? '';
  const clients = useMemo(() => [...new Set(events.map((e) => e.client).filter(Boolean) as string[])].sort(), [events]);
  const mfrName = useMemo(() => new Map(manufacturers.map((m) => [m.id, m.name])), [manufacturers]);
  // Department + subcategory are two dropdowns over one filter value.
  const chosen = filters.department_no_sub ?? filters.department_ids?.[0];
  const chosenDept = departments.find((d) => d.id === chosen);
  const deptTop = chosenDept ? (chosenDept.parent_id ? topDepartments.find((t) => t.id === chosenDept.parent_id) : chosenDept) : undefined;
  const deptValue = filters.unclassified ? '__none' : deptTop?.id ?? '';
  const subValue = filters.department_no_sub ? '__none' : chosenDept?.parent_id ? chosenDept.id : '';

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-gold"><Icon name="filter" size={14} /> Filters</span>
        {activeFilterCount(filters) > 0 && <Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => onChange({ archive_status: filters.archive_status })}>Clear all</Button>}
      </div>

      <Field label="Event">
        <Select value={eventId} onChange={(e) => set({ event_ids: e.target.value ? [e.target.value] : undefined, event_space_id: undefined })}>
          <option value="">All events</option>
          {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </Select>
      </Field>
      {eventId && spaces.some((s) => s.event_id === eventId) && (
        <Field label="Production space">
          <Select value={filters.event_space_id ?? ''} onChange={(e) => set({ event_space_id: e.target.value || undefined })}>
            <option value="">All spaces</option>
            {spaces.filter((s) => s.event_id === eventId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
      )}
      {families.length > 0 && (
        <Field label="Event family">
          <Select value={filters.event_family_id ?? ''} onChange={(e) => set({ event_family_id: e.target.value || undefined })}>
            <option value="">All families</option>
            {families.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </Select>
        </Field>
      )}
      {clients.length > 0 && (
        <Field label="Client">
          <Select value={filters.client ?? ''} onChange={(e) => set({ client: e.target.value || undefined })}>
            <option value="">All clients</option>
            {clients.map((c) => <option key={c}>{c}</option>)}
          </Select>
        </Field>
      )}
      <Field label="Venue">
        <Select value={filters.venue_id ?? ''} onChange={(e) => set({ venue_id: e.target.value || undefined, room_id: undefined })}>
          <option value="">All venues</option>
          {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </Select>
      </Field>
      {filters.venue_id && rooms.some((r) => r.venue_id === filters.venue_id) && (
        <Field label="Room">
          <Select value={filters.room_id ?? ''} onChange={(e) => set({ room_id: e.target.value || undefined })}>
            <option value="">All rooms</option>
            {rooms.filter((r) => r.venue_id === filters.venue_id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </Select>
        </Field>
      )}
      <Field label="Department">
        <Select value={deptValue} onChange={(e) => {
          const v = e.target.value;
          if (v === '__none') set({ department_ids: undefined, department_no_sub: undefined, unclassified: true });
          else set({ department_ids: v ? [v] : undefined, department_no_sub: undefined, unclassified: undefined });
        }}>
          <option value="">All departments</option>
          <option value="__none">None (no department yet)</option>
          {topDepartments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
      </Field>
      <Field label="Subcategory">
        <Select value={subValue} disabled={!deptTop || !subDepartments(deptTop.id).length} onChange={(e) => {
          const v = e.target.value;
          if (!deptTop) return;
          if (v === '__none') set({ department_ids: undefined, department_no_sub: deptTop.id, unclassified: undefined });
          else set({ department_ids: [v || deptTop.id], department_no_sub: undefined, unclassified: undefined });
        }}>
          <option value="">{deptTop ? `All ${deptTop.name} subcategories` : 'Choose a department first'}</option>
          {deptTop && subDepartments(deptTop.id).length > 0 && <option value="__none">None (no subcategory yet)</option>}
          {deptTop && subDepartments(deptTop.id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
      </Field>
      {equipment.length > 0 && (
        <Field label="Equipment record">
          <Select value={filters.equipment_id ?? ''} onChange={(e) => set({ equipment_id: e.target.value || undefined })}>
            <option value="">Any equipment</option>
            {equipment.map((q) => <option key={q.id} value={q.id}>{[mfrName.get(q.manufacturer_id ?? ''), q.model].filter(Boolean).join(' ')}</option>)}
          </Select>
        </Field>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Manufacturer"><Input value={filters.manufacturer ?? ''} onChange={(e) => set({ manufacturer: e.target.value || undefined })} placeholder="e.g. ROE" /></Field>
        <Field label="Model"><Input value={filters.model ?? ''} onChange={(e) => set({ model: e.target.value || undefined })} placeholder="e.g. E2" /></Field>
      </div>
      <Field label="Production phase">
        <Select value={filters.phases?.[0] ?? ''} onChange={(e) => set({ phases: e.target.value ? [e.target.value] : undefined })}>
          <option value="">Any phase</option>
          {PRODUCTION_PHASES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="From"><Input type="date" value={filters.date_from ?? ''} onChange={(e) => set({ date_from: e.target.value || undefined })} /></Field>
        <Field label="To"><Input type="date" value={filters.date_to ?? ''} onChange={(e) => set({ date_to: e.target.value || undefined })} /></Field>
      </div>
      <Field label="Lightroom rating">
        <Select value={filters.rating_min ?? ''} onChange={(e) => set({ rating_min: e.target.value ? Number(e.target.value) : undefined })}>
          <option value="">Any rating</option>
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{'★'.repeat(n)} and up</option>)}
        </Select>
      </Field>
      <Field label="Verification">
        <Select value={filters.verification?.[0] ?? ''} onChange={(e) => set({ verification: e.target.value ? [e.target.value as VerificationStatus] : undefined })}>
          <option value="">Any status</option>
          <option value="verified">Verified</option>
          <option value="unverified">Unverified</option>
          <option value="needs_review">Needs review</option>
          <option value="ai_suggested">AI suggested</option>
        </Select>
      </Field>
      <Field label="Confidentiality">
        <Select value={filters.confidentiality?.[0] ?? ''} onChange={(e) => set({ confidentiality: e.target.value ? [e.target.value as Confidentiality] : undefined })}>
          <option value="">Any level</option>
          {CONFIDENTIALITY_LEVELS.filter(([k]) => k !== 'local_only').map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-[#D4AF37]" checked={!!filters.favorites} onChange={(e) => set({ favorites: e.target.checked || undefined })} /> Favorites only</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-[#D4AF37]" checked={!!filters.unclassified} onChange={(e) => set({ unclassified: e.target.checked || undefined, department_ids: undefined, department_no_sub: undefined })} /> No department yet</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-[#D4AF37]" checked={filters.archive_status === 'deleted'} onChange={(e) => set({ archive_status: e.target.checked ? 'deleted' : undefined })} /> Show deleted (recoverable)</label>
      <p className="pt-1 text-xs text-muted">Reference-board filter arrives with Reference Boards (Phase 3).</p>
    </div>
  );
}

/** One-line summary of active filters, so results explain *why* they're shown. */
export function useFilterSummary(f: PhotoFilters): string[] {
  const { events, families, venues, rooms, spaces, deptName, equipment } = useAppData();
  const out: string[] = [];
  const name = <T extends { id: string; name: string }>(arr: T[], id?: string) => arr.find((x) => x.id === id)?.name;
  if (f.event_ids?.length) out.push(`Event: ${name(events, f.event_ids[0])}`);
  if (f.event_space_id) out.push(`Space: ${name(spaces, f.event_space_id)}`);
  if (f.event_family_id) out.push(`Family: ${name(families, f.event_family_id)}`);
  if (f.client) out.push(`Client: ${f.client}`);
  if (f.venue_id) out.push(`Venue: ${name(venues, f.venue_id)}`);
  if (f.room_id) out.push(`Room: ${name(rooms, f.room_id)}`);
  if (f.department_ids?.length) out.push(`Department: ${deptName(f.department_ids[0])}`);
  if (f.department_no_sub) out.push(`Department: ${deptName(f.department_no_sub)}, no subcategory yet`);
  if (f.equipment_id) out.push(`Equipment: ${equipment.find((e) => e.id === f.equipment_id)?.model}`);
  if (f.manufacturer) out.push(`Manufacturer contains “${f.manufacturer}”`);
  if (f.model) out.push(`Model contains “${f.model}”`);
  if (f.phases?.length) out.push(`Phase: ${PRODUCTION_PHASES.find(([k]) => k === f.phases![0])?.[1]}`);
  if (f.date_from || f.date_to) out.push(`Captured ${f.date_from ?? '…'} → ${f.date_to ?? '…'}`);
  if (f.rating_min) out.push(`Rating ≥ ${f.rating_min}★`);
  if (f.verification?.length) out.push(`Status: ${f.verification[0].replace('_', ' ')}`);
  if (f.confidentiality?.length) out.push(`Confidentiality: ${f.confidentiality[0]}`);
  if (f.favorites) out.push('Favorites');
  if (f.unclassified) out.push('No department');
  if (f.archive_status === 'deleted') out.push('Deleted (recoverable)');
  return out;
}
