import { useEffect, useMemo, useState } from 'react';
import { backend } from '../lib/backend';
import type { EventRecord, EventSpace } from '../lib/types';
import { CONFIDENTIALITY_LEVELS, SPACE_TYPES } from '../lib/types';
import { useAppData } from '../state/AppData';
import { Link, navigate, useRoute, setQuery } from '../router';
import { Badge, Button, Card, cx, Empty, Field, formatDateRange, Input, Modal, PageHeader, Select, TextArea, useToast } from '../ui/components';
import { Gallery, rememberNav, usePhotoPages, ViewModeToggle, type ViewMode } from '../ui/photos';
import { encodeFilters } from '../ui/FilterPanel';
import { useImageUrl } from '../ui/photos';

// ---------------------------------------------------------------- list
export function EventsPage() {
  const { events, families, venues } = useAppData();
  const [q, setQ] = useState('');
  const [family, setFamily] = useState('');
  const [editing, setEditing] = useState<Partial<EventRecord> | null>(null);
  const venueName = new Map(venues.map((v) => [v.id, v.name]));

  const shown = events.filter((e) =>
    (!family || e.event_family_id === family) &&
    (!q || [e.name, e.client, e.show_number, e.city, venueName.get(e.venue_id ?? '')].join(' ').toLowerCase().includes(q.toLowerCase())));

  return (
    <div>
      <PageHeader title="Events" subtitle={`${events.length} production records`} actions={<Button variant="primary" icon="plus" onClick={() => setEditing({})}>New event</Button>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <Input className="max-w-xs" placeholder="Filter by name, client, show #, city…" value={q} onChange={(e) => setQ(e.target.value)} />
        {families.length > 0 && (
          <Select className="max-w-xs" value={family} onChange={(e) => setFamily(e.target.value)}>
            <option value="">All event families</option>
            {families.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </Select>
        )}
      </div>
      {events.length === 0 ? (
        <Empty title="No events yet" action={<Button variant="primary" icon="plus" onClick={() => setEditing({})}>Create the first event</Button>}>
          Each event is a permanent production record. Recurring shows (e.g. an annual conference) can share an event family so editions can be compared.
        </Empty>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((e) => <EventCard key={e.id} event={e} venue={venueName.get(e.venue_id ?? '')} family={families.find((f) => f.id === e.event_family_id)?.name} />)}
        </div>
      )}
      {editing && <EventForm initial={editing} onClose={() => setEditing(null)} onSaved={(e) => navigate(`/events/${e.id}`)} />}
    </div>
  );
}

function EventCard({ event: e, venue, family }: { event: EventRecord; venue?: string; family?: string }) {
  return (
    <Link to={`/events/${e.id}`}>
      <Card className="flex h-full gap-3 overflow-hidden p-0 transition hover:border-gold/50">
        <Cover photoId={e.cover_photo_id} className="w-28 shrink-0" />
        <div className="min-w-0 flex-1 py-3 pr-3">
          <div className="truncate font-medium">{e.name}</div>
          <div className="truncate text-xs text-muted">{[e.client, venue].filter(Boolean).join(' · ') || '—'}</div>
          <div className="mt-1 text-xs text-muted">{formatDateRange(e.start_date, e.end_date)}</div>
          <div className="mt-2 flex flex-wrap gap-1">
            {family && <Badge tone="gold">{family}</Badge>}
            {e.show_number && <Badge>#{e.show_number}</Badge>}
            {e.confidentiality !== 'standard' && <Badge tone="warn">{CONFIDENTIALITY_LEVELS.find(([k]) => k === e.confidentiality)?.[1]}</Badge>}
          </div>
        </div>
      </Card>
    </Link>
  );
}

function Cover({ photoId, className }: { photoId?: string | null; className?: string }) {
  const [path, setPath] = useState<string | null>(null);
  useEffect(() => {
    if (!photoId) return;
    void backend.getPhotoDetail(photoId).then((d) => setPath(d?.photo.thumbnail_path ?? null)).catch(() => undefined);
  }, [photoId]);
  const url = useImageUrl(path);
  return (
    <div className={cx('bg-bg2', className)}>
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-[10px] tracking-widest text-muted/40">NO COVER</div>}
    </div>
  );
}

// ---------------------------------------------------------------- form
export function EventForm({ initial, onClose, onSaved }: { initial: Partial<EventRecord>; onClose(): void; onSaved?(e: EventRecord): void }) {
  const { venues, families, refresh } = useAppData();
  const toast = useToast();
  const [e, setE] = useState<Partial<EventRecord>>({ confidentiality: 'standard', ...initial });
  const [newFamily, setNewFamily] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<EventRecord>) => setE((x) => ({ ...x, ...p }));
  const txt = (k: keyof EventRecord) => ({ value: (e[k] as string) ?? '', onChange: (ev: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set({ [k]: ev.target.value || null } as Partial<EventRecord>) });

  const save = async () => {
    if (!e.name?.trim()) { toast('Event name is required.', 'error'); return; }
    setBusy(true);
    try {
      let familyId = e.event_family_id ?? null;
      if (familyId === '__new') {
        familyId = newFamily.trim() ? (await backend.saveEventFamily({ name: newFamily.trim(), client: e.client ?? null })).id : null;
      }
      const year = e.edition_year ?? (e.start_date ? Number(e.start_date.slice(0, 4)) : null);
      const saved = await backend.saveEvent({ ...e, name: e.name.trim(), event_family_id: familyId, edition_year: year });
      await refresh();
      toast('Event saved.');
      onSaved?.(saved);
      onClose();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open wide title={e.id ? 'Edit event' : 'New event'} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={busy}>Save event</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Event name *" className="sm:col-span-2"><Input {...txt('name')} placeholder="e.g. Google Next 2026" autoFocus /></Field>
        <Field label="Event family" hint="Groups recurring editions for comparison and combined search.">
          <Select value={e.event_family_id ?? ''} onChange={(ev) => set({ event_family_id: ev.target.value || null })}>
            <option value="">None</option>
            {families.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            <option value="__new">+ New family…</option>
          </Select>
        </Field>
        {e.event_family_id === '__new'
          ? <Field label="New family name"><Input value={newFamily} onChange={(ev) => setNewFamily(ev.target.value)} placeholder="e.g. Google Next" /></Field>
          : <Field label="Edition year"><Input type="number" value={e.edition_year ?? ''} onChange={(ev) => set({ edition_year: ev.target.value ? Number(ev.target.value) : null })} placeholder="from start date" /></Field>}
        <Field label="Client"><Input {...txt('client')} /></Field>
        <Field label="Production company"><Input {...txt('production_company')} placeholder="e.g. Encore" /></Field>
        <Field label="Show number"><Input {...txt('show_number')} /></Field>
        <Field label="Event ID (your reference)"><Input {...txt('event_code')} /></Field>
        <Field label="Event type"><Input {...txt('event_type')} placeholder="Conference, sales kickoff, gala…" /></Field>
        <Field label="Venue">
          <Select value={e.venue_id ?? ''} onChange={(ev) => {
            const v = venues.find((x) => x.id === ev.target.value);
            set({ venue_id: ev.target.value || null, city: e.city ?? v?.city ?? null, state: e.state ?? v?.state ?? null, country: e.country ?? v?.country ?? null });
          }}>
            <option value="">— choose (add venues on the Venues page) —</option>
            {venues.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-3 gap-2 sm:col-span-2">
          <Field label="City"><Input {...txt('city')} /></Field>
          <Field label="State"><Input {...txt('state')} /></Field>
          <Field label="Country"><Input {...txt('country')} /></Field>
        </div>
        <Field label="Start date"><Input type="date" {...txt('start_date')} /></Field>
        <Field label="End date"><Input type="date" {...txt('end_date')} /></Field>
        <Field label="Technical Director"><Input {...txt('technical_director')} /></Field>
        <Field label="Production Manager"><Input {...txt('production_manager')} /></Field>
        <Field label="Confidentiality" className="sm:col-span-2" hint={CONFIDENTIALITY_LEVELS.find(([k]) => k === e.confidentiality)?.[2]}>
          <Select value={e.confidentiality} onChange={(ev) => set({ confidentiality: ev.target.value as EventRecord['confidentiality'] })}>
            {CONFIDENTIALITY_LEVELS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
        <Field label="Description" className="sm:col-span-2"><TextArea {...txt('description')} /></Field>
        <Field label="Production notes" className="sm:col-span-2"><TextArea {...txt('production_notes')} /></Field>
        <Field label="Lessons learned" className="sm:col-span-2"><TextArea {...txt('lessons_learned')} /></Field>
        <Field label="Related documents" className="sm:col-span-2" hint="One per line: Label | https://link">
          <TextArea value={(e.related_documents ?? []).map((d) => `${d.label} | ${d.url}`).join('\n')}
            onChange={(ev) => set({ related_documents: ev.target.value.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter(([a]) => a).map(([label, url]) => ({ label, url: url ?? '' })) })} />
        </Field>
        <Field label="Related TD app project IDs" className="sm:col-span-2" hint="Comma-separated IDs from TD LED, Projection, Audio, Lighting or Planner.">
          <Input value={(e.related_td_project_ids ?? []).join(', ')} onChange={(ev) => set({ related_td_project_ids: ev.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
        </Field>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- detail
export function EventDetailPage({ id }: { id: string }) {
  const route = useRoute();
  const { events, families, venues, spaces, rooms, refresh } = useAppData();
  const toast = useToast();
  const event = events.find((e) => e.id === id);
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<ViewMode>('grid');
  const [spaceEdit, setSpaceEdit] = useState<Partial<EventSpace> | null>(null);
  const spaceId = route.query.get('space') ?? '';
  const filters = useMemo(() => ({ event_ids: [id], ...(spaceId ? { event_space_id: spaceId } : {}) }), [id, spaceId]);
  const pages = usePhotoPages('', filters, 'capture_asc');

  if (!event) return <Empty title="Event not found" action={<Link to="/events"><Button>Back to events</Button></Link>} />;
  const mySpaces = spaces.filter((s) => s.event_id === id);
  const family = families.find((f) => f.id === event.event_family_id);
  const siblings = family ? events.filter((e) => e.event_family_id === family.id && e.id !== id).sort((a, b) => (a.edition_year ?? 0) - (b.edition_year ?? 0)) : [];
  const venue = venues.find((v) => v.id === event.venue_id);

  const setCover = async (photoId: string) => {
    await backend.saveEvent({ id, cover_photo_id: photoId });
    await refresh();
    toast('Cover photograph set.');
  };

  return (
    <div className="space-y-6">
      <div className="text-xs text-muted"><Link to="/events" className="hover:text-text">Events</Link> › {event.name}</div>
      <PageHeader
        title={event.name}
        subtitle={[event.client, venue?.name, [event.city, event.state].filter(Boolean).join(', '), formatDateRange(event.start_date, event.end_date)].filter(Boolean).join(' · ')}
        actions={<>
          <Button icon="edit" onClick={() => setEditing(true)}>Edit</Button>
          <Link to={`/import?event=${id}`}><Button variant="primary" icon="import">Import into this event</Button></Link>
        </>}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4 text-sm lg:col-span-2">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
            {([
              ['Show number', event.show_number], ['Event ID', event.event_code], ['Event type', event.event_type],
              ['Production company', event.production_company], ['Technical Director', event.technical_director],
              ['Production Manager', event.production_manager],
              ['Confidentiality', CONFIDENTIALITY_LEVELS.find(([k]) => k === event.confidentiality)?.[1]],
              ['Family', family?.name], ['Edition', event.edition_year],
            ] as [string, unknown][]).map(([k, v]) => (
              <div key={k}><dt className="text-[11px] uppercase tracking-wider text-muted">{k}</dt><dd>{(v as string) || '—'}</dd></div>
            ))}
          </dl>
          {event.description && <p className="mt-4 whitespace-pre-wrap text-muted">{event.description}</p>}
          {event.production_notes && <><h3 className="mt-4 text-xs font-semibold uppercase tracking-wider text-gold">Production notes</h3><p className="mt-1 whitespace-pre-wrap">{event.production_notes}</p></>}
          {event.lessons_learned && <><h3 className="mt-4 text-xs font-semibold uppercase tracking-wider text-gold">Lessons learned</h3><p className="mt-1 whitespace-pre-wrap">{event.lessons_learned}</p></>}
          {!!event.related_documents?.length && (
            <><h3 className="mt-4 text-xs font-semibold uppercase tracking-wider text-gold">Related documents</h3>
              <ul className="mt-1 list-inside list-disc">{event.related_documents.map((d) => <li key={d.label}>{d.url ? <a className="text-gold underline" href={d.url} target="_blank" rel="noreferrer">{d.label}</a> : d.label}</li>)}</ul></>
          )}
          {!!event.related_td_project_ids?.length && <p className="mt-3 text-xs text-muted">TD app projects: {event.related_td_project_ids.join(', ')}</p>}
        </Card>

        <Card className="p-4">
          {family ? (
            <>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-gold">{family.name} — other editions</h3>
              {siblings.length ? (
                <ul className="mt-2 space-y-1 text-sm">
                  {siblings.map((s) => <li key={s.id}><Link to={`/events/${s.id}`} className="hover:text-gold">{s.name}</Link></li>)}
                </ul>
              ) : <p className="mt-2 text-sm text-muted">No other editions yet.</p>}
              <Link to={`/library?f=${encodeURIComponent(encodeFilters({ event_family_id: family.id }) ?? '')}`}>
                <Button className="mt-3 w-full" icon="search">Search all {family.name} photos</Button>
              </Link>
            </>
          ) : <p className="text-sm text-muted">Not part of an event family. Edit the event to group it with other editions.</p>}
        </Card>
      </div>

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-gold">Production spaces</h2>
          <Button icon="plus" onClick={() => setSpaceEdit({ event_id: id, space_type: 'general_session', name: 'General Session' })}>Add space</Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setQuery(route, { space: null })} className={cx('rounded-full border px-3 py-1 text-sm', !spaceId ? 'border-gold text-gold' : 'border-line text-muted hover:text-text')}>All spaces</button>
          {mySpaces.map((s) => (
            <span key={s.id} className={cx('flex items-center rounded-full border text-sm', spaceId === s.id ? 'border-gold text-gold' : 'border-line text-muted')}>
              <button className="py-1 pl-3 pr-1 hover:text-text" onClick={() => setQuery(route, { space: s.id })}>{s.name}</button>
              <button className="px-2 py-1 text-xs hover:text-text" aria-label={`Edit ${s.name}`} onClick={() => setSpaceEdit(s)}>✎</button>
            </span>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-gold">Photographs · {pages.total.toLocaleString()} <span className="font-normal normal-case text-muted">(chronological)</span></h2>
          <ViewModeToggle mode={mode} onChange={setMode} />
        </div>
        <Gallery pages={pages} mode={mode}
          onOpen={(h, i) => { rememberNav(pages.hits.map((x) => x.photo.id), i); navigate(`/photo/${h.photo.id}`); }}
          emptyText={<>No photographs in this {spaceId ? 'space' : 'event'} yet. <Link to={`/import?event=${id}`} className="text-gold underline">Import some</Link>.</>} />
        {pages.hits.length > 0 && !event.cover_photo_id && (
          <p className="mt-2 text-xs text-muted">Tip: open a photo and choose “Set as event cover”.
            <button className="ml-2 underline" onClick={() => setCover(pages.hits[0].photo.id)}>Use the first photo</button></p>
        )}
      </section>

      {editing && <EventForm initial={event} onClose={() => setEditing(false)} />}
      {spaceEdit && <SpaceForm initial={spaceEdit} rooms={rooms.filter((r) => r.venue_id === event.venue_id)} onClose={() => setSpaceEdit(null)} />}
    </div>
  );
}

function SpaceForm({ initial, rooms, onClose }: { initial: Partial<EventSpace>; rooms: ReturnType<typeof useAppData>['rooms']; onClose(): void }) {
  const { refresh } = useAppData();
  const toast = useToast();
  const [s, setS] = useState(initial);
  const save = async () => {
    if (!s.name?.trim()) return;
    try {
      await backend.saveEventSpace({ ...s, name: s.name.trim() });
      await refresh();
      onClose();
    } catch (e) { toast((e as Error).message, 'error'); }
  };
  const remove = async () => {
    if (!s.id || !confirm(`Remove the space “${s.name}”? Photos stay in the event, just without a space.`)) return;
    await backend.deleteEventSpace(s.id);
    await refresh();
    onClose();
  };
  return (
    <Modal open title={s.id ? 'Edit production space' : 'Add production space'} onClose={onClose}
      footer={<>{s.id && <Button variant="danger" onClick={remove}>Remove</Button>}<Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Type">
          <Select value={s.space_type} onChange={(e) => {
            const label = SPACE_TYPES.find(([k]) => k === e.target.value)?.[1];
            setS({ ...s, space_type: e.target.value, name: !s.id && e.target.value !== 'custom' ? label : s.name });
          }}>
            {SPACE_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
        <Field label="Name"><Input value={s.name ?? ''} onChange={(e) => setS({ ...s, name: e.target.value })} placeholder="e.g. Breakout 3 — Lando 4301" /></Field>
        {rooms.length > 0 && (
          <Field label="Venue room">
            <Select value={s.room_id ?? ''} onChange={(e) => setS({ ...s, room_id: e.target.value || null })}>
              <option value="">Not linked</option>
              {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
        )}
      </div>
    </Modal>
  );
}
