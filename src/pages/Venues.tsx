import { useMemo, useState } from 'react';
import { backend } from '../lib/backend';
import type { Room, Venue } from '../lib/types';
import { useAppData } from '../state/AppData';
import { Link, navigate } from '../router';
import { Button, Card, Empty, Field, formatDateRange, Input, Modal, PageHeader, Select, TextArea, useToast } from '../ui/components';
import { Gallery, rememberNav, usePhotoPages } from '../ui/photos';

const VENUE_TYPES = [['convention_center', 'Convention center'], ['hotel', 'Hotel'], ['arena', 'Arena'], ['theater', 'Theater'], ['campus', 'Corporate campus'], ['outdoor', 'Outdoor'], ['other', 'Other']];
const ROOM_TYPES = [['ballroom', 'Ballroom'], ['meeting_room', 'Meeting room'], ['exhibition_hall', 'Exhibition hall'], ['theater', 'Theater'], ['arena', 'Arena'], ['exterior', 'Exterior'], ['back_of_house', 'Back of house'], ['other', 'Other']];

export function VenuesPage() {
  const { venues, rooms, events } = useAppData();
  const [editing, setEditing] = useState<Partial<Venue> | null>(null);
  return (
    <div>
      <PageHeader title="Venues" subtitle="Reusable venue profiles with rooms. Engineering data is only what you have verified — never inferred from photos."
        actions={<Button variant="primary" icon="plus" onClick={() => setEditing({ venue_type: 'convention_center' })}>New venue</Button>} />
      {venues.length === 0 ? (
        <Empty title="No venues yet" action={<Button variant="primary" icon="plus" onClick={() => setEditing({ venue_type: 'convention_center' })}>Add a venue</Button>} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {venues.map((v) => (
            <Link key={v.id} to={`/venues/${v.id}`}>
              <Card className="h-full p-4 transition hover:border-gold/50">
                <div className="font-medium">{v.name}</div>
                <div className="text-xs text-muted">{[v.city, v.state, v.country].filter(Boolean).join(', ')}</div>
                <div className="mt-2 text-xs text-muted">{rooms.filter((r) => r.venue_id === v.id).length} rooms · {events.filter((e) => e.venue_id === v.id).length} events</div>
              </Card>
            </Link>
          ))}
        </div>
      )}
      {editing && <VenueForm initial={editing} onClose={() => setEditing(null)} onSaved={(v) => navigate(`/venues/${v.id}`)} />}
    </div>
  );
}

function VenueForm({ initial, onClose, onSaved }: { initial: Partial<Venue>; onClose(): void; onSaved?(v: Venue): void }) {
  const { refresh } = useAppData();
  const toast = useToast();
  const [v, setV] = useState(initial);
  const t = (k: keyof Venue) => ({ value: (v[k] as string) ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value || null }) });
  const save = async () => {
    if (!v.name?.trim()) { toast('Venue name is required.', 'error'); return; }
    try { const s = await backend.saveVenue({ ...v, name: v.name.trim() }); await refresh(); onSaved?.(s); onClose(); }
    catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <Modal open wide title={v.id ? 'Edit venue' : 'New venue'} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Venue name *"><Input autoFocus {...t('name')} placeholder="e.g. The Venetian Expo" /></Field>
        <Field label="Type"><Select value={v.venue_type} onChange={(e) => setV({ ...v, venue_type: e.target.value })}>{VENUE_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label="Address" className="sm:col-span-2"><Input {...t('address')} /></Field>
        <Field label="City"><Input {...t('city')} /></Field>
        <div className="grid grid-cols-2 gap-2"><Field label="State"><Input {...t('state')} /></Field><Field label="Country"><Input {...t('country')} /></Field></div>
        <Field label="Loading docks"><TextArea {...t('loading_docks')} /></Field>
        <Field label="Rigging infrastructure"><TextArea {...t('rigging_infrastructure')} /></Field>
        <Field label="Power locations"><TextArea {...t('power_locations')} /></Field>
        <Field label="FOH locations"><TextArea {...t('foh_locations')} /></Field>
        <Field label="Ceiling conditions"><TextArea {...t('ceiling_conditions')} /></Field>
        <Field label="Access restrictions"><TextArea {...t('access_restrictions')} /></Field>
        <Field label="Technical notes" className="sm:col-span-2"><TextArea {...t('technical_notes')} /></Field>
      </div>
    </Modal>
  );
}

export function VenueDetailPage({ id }: { id: string }) {
  const { venues, rooms, events, refresh } = useAppData();
  const toast = useToast();
  const v = venues.find((x) => x.id === id);
  const [editing, setEditing] = useState(false);
  const [room, setRoom] = useState<Partial<Room> | null>(null);
  const [roomFilter, setRoomFilter] = useState('');
  const filters = useMemo(() => ({ venue_id: id, ...(roomFilter ? { room_id: roomFilter } : {}) }), [id, roomFilter]);
  const pages = usePhotoPages('', filters, 'capture_desc');
  if (!v) return <Empty title="Venue not found" action={<Link to="/venues"><Button>Back</Button></Link>} />;
  const myRooms = rooms.filter((r) => r.venue_id === id);
  const myEvents = events.filter((e) => e.venue_id === id);

  const saveRoom = async () => {
    if (!room?.name?.trim()) return;
    try { await backend.saveRoom({ room_type: 'other', ...room, venue_id: id, name: room.name.trim() }); await refresh(); setRoom(null); }
    catch (e) { toast((e as Error).message, 'error'); }
  };

  const info: [string, string | null | undefined][] = [
    ['Address', v.address], ['Loading docks', v.loading_docks], ['Rigging infrastructure', v.rigging_infrastructure], ['Power locations', v.power_locations],
    ['FOH locations', v.foh_locations], ['Ceiling conditions', v.ceiling_conditions], ['Access restrictions', v.access_restrictions], ['Technical notes', v.technical_notes],
  ];

  return (
    <div className="space-y-5">
      <div className="text-xs text-muted"><Link to="/venues" className="hover:text-text">Venues</Link> › {v.name}</div>
      <PageHeader title={v.name} subtitle={[v.city, v.state, v.country].filter(Boolean).join(', ')} actions={<Button icon="edit" onClick={() => setEditing(true)}>Edit</Button>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4 text-sm lg:col-span-2">
          <dl className="grid gap-3 sm:grid-cols-2">
            {info.filter(([, val]) => val).map(([k, val]) => <div key={k}><dt className="text-[11px] uppercase tracking-wider text-muted">{k}</dt><dd className="whitespace-pre-wrap">{val}</dd></div>)}
          </dl>
          {!info.some(([, val]) => val) && <p className="text-muted">No technical details recorded yet.</p>}
        </Card>
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between"><h3 className="text-xs font-semibold uppercase tracking-wider text-gold">Rooms</h3><Button variant="ghost" className="!px-2 !py-1 text-xs" onClick={() => setRoom({ room_type: 'ballroom' })}>Add</Button></div>
          {myRooms.length ? myRooms.map((r) => (
            <div key={r.id} className="flex items-center justify-between border-t border-line py-1.5 text-sm first:border-0">
              <button className="text-left hover:text-gold" onClick={() => setRoomFilter(roomFilter === r.id ? '' : r.id)}>{r.name}{roomFilter === r.id && ' ●'}</button>
              <button className="text-xs text-muted hover:text-text" onClick={() => setRoom(r)}>edit</button>
            </div>
          )) : <p className="text-sm text-muted">No rooms yet.</p>}
          <h3 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wider text-gold">Events here</h3>
          {myEvents.length ? myEvents.map((e) => <div key={e.id} className="text-sm"><Link to={`/events/${e.id}`} className="hover:text-gold">{e.name}</Link> <span className="text-xs text-muted">{formatDateRange(e.start_date, e.end_date)}</span></div>) : <p className="text-sm text-muted">None yet.</p>}
        </Card>
      </div>
      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gold">Photographs at this venue{roomFilter && ` — ${myRooms.find((r) => r.id === roomFilter)?.name}`} · {pages.total}</h2>
        <Gallery pages={pages} mode="grid" onOpen={(h, i) => { rememberNav(pages.hits.map((x) => x.photo.id), i); navigate(`/photo/${h.photo.id}`); }}
          emptyText="Photos are linked to a venue through their event (set the event's venue), and to a room through the event's production space." />
      </section>
      {editing && <VenueForm initial={v} onClose={() => setEditing(false)} />}
      {room && (
        <Modal open title={room.id ? 'Edit room' : 'Add room'} onClose={() => setRoom(null)}
          footer={<>{room.id && <Button variant="danger" onClick={async () => { if (confirm('Remove this room?')) { await backend.deleteRoom(room.id!); await refresh(); setRoom(null); } }}>Remove</Button>}
            <Button variant="ghost" onClick={() => setRoom(null)}>Cancel</Button><Button variant="primary" onClick={saveRoom}>Save</Button></>}>
          <div className="space-y-3">
            <Field label="Room name"><Input autoFocus value={room.name ?? ''} onChange={(e) => setRoom({ ...room, name: e.target.value })} placeholder="e.g. Venetian Ballroom" /></Field>
            <Field label="Type"><Select value={room.room_type} onChange={(e) => setRoom({ ...room, room_type: e.target.value })}>{ROOM_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
            <Field label="Verified dimensions" hint="Only values you have verified (venue spec sheet, CAD, survey)."><Input value={room.verified_dimensions ?? ''} onChange={(e) => setRoom({ ...room, verified_dimensions: e.target.value || null })} /></Field>
            <Field label="Technical notes"><TextArea value={room.technical_notes ?? ''} onChange={(e) => setRoom({ ...room, technical_notes: e.target.value || null })} /></Field>
          </div>
        </Modal>
      )}
    </div>
  );
}
